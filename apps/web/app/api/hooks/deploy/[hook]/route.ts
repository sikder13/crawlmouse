import * as Sentry from '@sentry/nextjs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { checksPublicEnabled, pipelineEnabled } from '@/lib/auth/flags';
import { getClientIp } from '@/lib/client-ip';
import { isCrawlPaused } from '@/lib/crawl-pause';
import { supabaseDeletionState } from '@/lib/billing/clock';
import { checkRateLimit } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { deployHookSecret, parseDeployHook, verifyDeployHook } from '@/lib/v2/account/deploy-hook';
import { notFound, refuse } from '@/lib/v2/account/route';
import {
  deployAnnounced,
  hookOfToken,
  LOOK_DELAY_MS,
  parseSiteHook,
  readDeployRef,
} from '@/lib/v2/account/site-deploy-hook';
import { supabaseRequestRecheck } from '@/lib/v2/account/sites-store';
import { readEntitlement } from '@/lib/v2/account/viewer';
import { monitoringEngine, webhooksAndDeployHooks } from '@/lib/v2/sprint-flags';
import { onForAccount } from '@/lib/v2/sprint-preview';
import { inngest } from '../../../../../../../inngest/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Signed calls one staging site may take in an hour (well above a project's deploys), and failed
 * calls one address may make. A deploy provider sends every customer's deploys from its own few
 * addresses, so a signed call is counted against its site alone: one busy customer cannot spend
 * another's hour (note 030).
 */
const PER_SITE_HOUR = 60;
const FAILED_PER_IP_HOUR = 60;
const HOUR_MS = 60 * 60 * 1000;

/** A call no hook answers to: the one 404, counted against the calling address, then 429. */
async function failedCall(req: Request): Promise<Response> {
  const failed = await checkRateLimit(
    `deploy-hook:fail:ip:${getClientIp(req)}`,
    FAILED_PER_IP_HOUR,
    HOUR_MS,
  );
  return failed.allowed ? notFound() : refuse(429, 'rate_limited');
}

/**
 * A kept site's deploy hook (issue #763), while V2_WEBHOOKS_AND_DEPLOY_HOOKS is on for the site's
 * account: a deploy posts here, and one look at the site is asked for, two minutes later
 * (`crawlmouse.look.deploy`). No check is made.
 *
 * The site and its account are read from the stored hook the token opens. The address's site id must be
 * that hook's; the body gives a `deploy_ref` and nothing else is read from it. A deleted or rotated
 * hook, an unknown token and another site's id are one failed call. After that the order is the staging
 * hook's: the site's hour, then 404 for a removed site or an account being deleted, then 402.
 *
 * It answers 503 `unavailable` while the monitoring engine is off for the account, since the look would
 * not be made, and 409 `site_paused` for a paused site, which no look reads.
 *
 * A repeat for the same deploy (`deployAnnounced`) is answered as the first call was, and its event has
 * the first one's id, so it also asks again for a look whose first asking failed.
 */
async function keptSiteCall(
  req: Request,
  named: { siteId: string; token: string },
  admin: SupabaseClient,
): Promise<Response> {
  if (isCrawlPaused()) return refuse(503, 'paused');
  if (!pipelineEnabled()) return refuse(503, 'unavailable');
  const hook = await hookOfToken(admin, named.token);
  if (hook === null || hook.site_id !== named.siteId) return failedCall(req);
  const siteId = hook.site_id;

  const limit = await checkRateLimit(`deploy-hook:site:${siteId}`, PER_SITE_HOUR, HOUR_MS);
  if (!limit.allowed) {
    const seconds = Math.max(1, Math.ceil((limit.resetAt.getTime() - Date.now()) / 1000));
    return refuse(429, 'rate_limited', {}, { 'retry-after': String(seconds) });
  }
  const { data: site, error } = await admin
    .from('sites')
    .select('account_id, staging_of_site_id, removed_at, paused')
    .eq('id', siteId)
    .maybeSingle();
  if (error) throw new Error(`deploy hook: sites read failed: ${error.code}`);
  if (site === null || site.account_id === null) return notFound();
  if (site.removed_at !== null || site.staging_of_site_id !== null) return notFound();

  const accountId = site.account_id as string;
  if (!(await onForAccount(webhooksAndDeployHooks(), process.env, admin, accountId))) {
    return notFound();
  }
  if ((await supabaseDeletionState(admin)(accountId)) !== 'live') return notFound();
  const entitlement = await readEntitlement(admin, accountId, new Date());
  if (entitlement === null) return notFound();
  if (!entitlement.gates.stagingAndDeployHooks) return refuse(402, 'upgrade_required');
  if (site.paused === true) return refuse(409, 'site_paused');
  if (!(await onForAccount(monitoringEngine(), process.env, admin, accountId))) {
    return refuse(503, 'unavailable');
  }

  const ref = await readDeployRef(req);
  const announced = await deployAnnounced(admin, named.token, hook, ref, new Date());
  if (announced === null) return failedCall(req);
  const at = new Date(announced.getTime() + LOOK_DELAY_MS).toISOString();
  try {
    await inngest.send({
      id: `look-deploy:${hook.id}:${at}`,
      name: 'look.deploy.requested',
      data: { siteId, deployRef: ref, at },
    });
  } catch (cause) {
    Sentry.captureException(cause);
    return refuse(503, 'unavailable');
  }
  return Response.json({ lookAt: at }, { status: 202 });
}

/**
 * A staging site's deploy hook (Goal 1 row 20, F-097): a deploy posts here, and a check of the
 * staging site is queued with trigger `deploy`.
 *
 * It answers, in order:
 * - 404 with V2_CHECKS_PUBLIC unset;
 * - 503 `not_configured` with no `DEPLOY_HOOK_SECRET`;
 * - 404 for an address that is not a hook's shape;
 * - 503 while crawls are paused or the pipeline is off;
 * - for no such site or a signature that is not the site's (compared in constant time): a 404,
 *   counted against the calling address, and 429 once that address is over its failed calls;
 * - the same 404 for a site that is not a live staging site, or a site nobody keeps (which the
 *   `sites_staging_kept` constraint already forbids for a staging site; the check narrows the type),
 *   so the answer says nothing about which;
 * - 429 over the site's hour of signed calls, counted only once the signature is the site's, so a
 *   forged call naming a site cannot spend that site's hour;
 * - the same 404 when the account's deletion is confirmed (its owner can still restore it): the
 *   service role reads past row security, whose `is_member` refuses the signed-in paths, and the
 *   schedule tick's claim leaves such an account out;
 * - 402 when the account's plan has no deploy hooks.
 *
 * The check goes through `request_capped_check`, under the plan's `checksPerSiteDay` counted over
 * deploy checks alone; a repeat inside the deploy bucket finds the check it queued and answers 202
 * with it, `created: false`, whether it is queued, running, deferred or ended (row 20: deploys in one
 * window share one check, and a deploy's caller reads a 4xx as a failed step). There is no
 * Turnstile, because a deploy cannot solve one: the signature is the credential.
 *
 * While V2_WEBHOOKS_AND_DEPLOY_HOOKS is not off, an address that is not a staging hook's shape is a kept
 * site's (`keptSiteCall`), and one that is neither's is a failed call.
 */
export async function POST(req: Request, { params }: { params: Promise<{ hook: string }> }) {
  if (!checksPublicEnabled()) return notFound();
  const { hook } = await params;
  const parsed = parseDeployHook(hook);
  if (parsed === null && webhooksAndDeployHooks() !== 'off') {
    const kept = parseSiteHook(hook);
    return kept === null ? failedCall(req) : keptSiteCall(req, kept, supabaseAdmin());
  }
  const secret = deployHookSecret();
  if (secret === null) return refuse(503, 'not_configured');
  if (parsed === null) return notFound();
  if (isCrawlPaused()) return refuse(503, 'paused');
  if (!pipelineEnabled()) return refuse(503, 'unavailable');

  const admin = supabaseAdmin();
  const { data: site, error } = await admin
    .from('sites')
    .select('id, account_id, created_at, staging_of_site_id, removed_at')
    .eq('id', parsed.siteId)
    .maybeSingle();
  if (error) throw new Error(`deploy hook: sites read failed: ${error.message}`);
  if (
    site === null ||
    !verifyDeployHook(parsed.signature, site.id as string, site.created_at as string, secret)
  ) {
    return failedCall(req);
  }
  const limit = await checkRateLimit(`deploy-hook:site:${site.id}`, PER_SITE_HOUR, HOUR_MS);
  if (!limit.allowed) return refuse(429, 'rate_limited');
  if (site.staging_of_site_id === null || site.removed_at !== null || site.account_id === null) {
    return notFound();
  }

  const accountId = site.account_id as string;
  if ((await supabaseDeletionState(admin)(accountId)) !== 'live') return notFound();
  const entitlement = await readEntitlement(admin, accountId, new Date());
  if (entitlement === null) return notFound();
  if (!entitlement.gates.stagingAndDeployHooks) return refuse(402, 'upgrade_required');

  let outcome;
  try {
    outcome = await supabaseRequestRecheck(admin)({
      siteId: parsed.siteId,
      trigger: 'deploy',
      cap: entitlement.gates.checksPerSiteDay,
    });
  } catch (cause) {
    // Before migration 20261124000001 is applied, the database refuses a deploy check.
    Sentry.captureException(cause);
    return refuse(503, 'unavailable');
  }
  if (outcome.queued) {
    return Response.json({ checkId: outcome.checkId, created: outcome.created }, { status: 202 });
  }
  switch (outcome.reason) {
    case 'capped':
    case 'recently_checked': {
      const seconds = Math.max(
        1,
        Math.ceil((Date.parse(outcome.nextAllowedAt) - Date.now()) / 1000),
      );
      return refuse(
        429,
        outcome.reason,
        { nextAllowedAt: outcome.nextAllowedAt },
        { 'retry-after': String(seconds) },
      );
    }
    case 'check_running':
      return refuse(409, 'check_running', { checkId: outcome.checkId });
    case 'capacity':
      return refuse(503, 'capacity');
    case 'removed':
      return notFound();
    case 'paused':
      return refuse(409, 'site_paused');
  }
}
