import * as Sentry from '@sentry/nextjs';
import { checksPublicEnabled, pipelineEnabled } from '@/lib/auth/flags';
import { getClientIp } from '@/lib/client-ip';
import { isCrawlPaused } from '@/lib/crawl-pause';
import { supabaseDeletionState } from '@/lib/billing/clock';
import { checkRateLimit } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { deployHookSecret, parseDeployHook, verifyDeployHook } from '@/lib/v2/account/deploy-hook';
import { notFound, refuse } from '@/lib/v2/account/route';
import { supabaseRequestRecheck } from '@/lib/v2/account/sites-store';
import { readEntitlement } from '@/lib/v2/account/viewer';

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
 */
export async function POST(req: Request, { params }: { params: Promise<{ hook: string }> }) {
  if (!checksPublicEnabled()) return notFound();
  const secret = deployHookSecret();
  if (secret === null) return refuse(503, 'not_configured');
  const parsed = parseDeployHook((await params).hook);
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
    const failed = await checkRateLimit(
      `deploy-hook:fail:ip:${getClientIp(req)}`,
      FAILED_PER_IP_HOUR,
      HOUR_MS,
    );
    return failed.allowed ? notFound() : refuse(429, 'rate_limited');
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
