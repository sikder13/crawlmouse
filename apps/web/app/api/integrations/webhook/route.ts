import type { SupabaseClient } from '@supabase/supabase-js';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { checkRateLimit } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { notFound, readBody, refuse } from '@/lib/v2/account/route';
import { readSite } from '@/lib/v2/account/sites';
import { loadViewer } from '@/lib/v2/account/viewer';
import {
  SaveSchema,
  saveWebhook,
  TargetSchema,
  URL_REFUSAL_LINES,
  viewOf,
  type WebhookTarget,
} from '@/lib/v2/account/webhook-settings';
import { planTest } from '@/lib/v2/monitor/delivery-rules';
import { deliverWebhook, destinationFor, type WebhookDeps } from '@/lib/v2/monitor/webhook';
import { hostResolver } from '@/lib/v2/monitor/webhook-post';
import type { WebhookDestination } from '@/lib/v2/monitor/webhook-store';
import { WebhookVaultRefused, WebhookVaultUnavailable } from '@/lib/v2/monitor/webhook-vault';
import { webhookDeps } from '@/lib/v2/monitor/webhook-wiring';
import { onForUser, webhooksAndDeployHooks } from '@/lib/v2/sprint-flags';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Test messages an account may send in a day, over all its destinations. */
const TESTS_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

interface Caller {
  sb: SupabaseClient;
  accountId: string;
  /** The caller's seat covers only some of the account's sites. */
  scoped: boolean;
}

/**
 * The caller, or the answer that refuses them. In order: 404 with the switch off, or in preview for
 * anyone it does not list; 401 with no session; 403 `role_refused` for a role `seat_may` does not let
 * edit the account's alerts; 402 on Free, unless `free` lets it through. The account is the one the
 * caller acts in, from their session: no field of the request names one.
 */
async function authorise(free: 'refused' | 'allowed' = 'refused'): Promise<Response | Caller> {
  const state = webhooksAndDeployHooks();
  if (state === 'off') return notFound();
  const sb: SupabaseClient = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return state === 'on' ? refuse(401, 'auth_required') : notFound();
  if (!onForUser(state, user.id)) return notFound();

  const viewer = await loadViewer();
  if (viewer.kind === 'signed_out') return refuse(401, 'auth_required');
  if (viewer.kind === 'no_account') return refuse(409, 'no_account');
  if (viewer.kind === 'ambiguous') return refuse(409, 'account_ambiguous');
  const { account, seat, tier } = viewer.viewer;
  const { data: allowed, error } = await sb.rpc('seat_may', {
    p_account: account.id,
    p_action: 'edit_account_alerts',
  });
  if (error) throw new Error(`seat_may failed: ${error.message}`);
  if (allowed !== true) return refuse(403, 'role_refused');
  if (tier === 'free' && free === 'refused') return upgradeRequired();

  const scope = await sb.from('seats').select('client_scope_all').eq('id', seat.id).maybeSingle();
  if (scope.error) throw new Error(`seats read failed: ${scope.error.message}`);
  const all = (scope.data as { client_scope_all?: unknown } | null)?.client_scope_all === true;
  return { sb, accountId: account.id, scoped: !all };
}

interface Named {
  deps: WebhookDeps;
  siteId: string | null;
  destination: WebhookDestination | null;
}

/** Whether the caller's seat covers the site, and the account they act in keeps it. */
async function covers({ sb, accountId }: Caller, siteId: string): Promise<boolean> {
  const { data: member, error } = await sb.rpc('is_member_for_site', { p_site: siteId });
  if (error) throw new Error(`is_member_for_site failed: ${error.message}`);
  if (member !== true) return false;
  const site = await readSite(sb, siteId);
  return site !== null && site.account_id === accountId && site.removed_at === null;
}

/**
 * What the request names. A site or destination that is another account's, outside the caller's scope,
 * or not there is one 404. The account-wide destination carries every client's messages, so a seat
 * that covers only some of them is refused it.
 */
async function named(caller: Caller, target: WebhookTarget): Promise<Response | Named> {
  if (target.siteId !== undefined && !(await covers(caller, target.siteId))) return notFound();
  if (caller.scoped && target.siteId === undefined && target.destinationId === undefined) {
    return refuse(403, 'scoped_seat');
  }
  const deps = webhookDeps(process.env, supabaseAdmin());
  const all = await deps.store.destinations(caller.accountId);
  if (target.destinationId === undefined) {
    const siteId = target.siteId ?? null;
    return { deps, siteId, destination: all.find((d) => d.site_id === siteId) ?? null };
  }
  const destination = all.find((d) => d.id === target.destinationId);
  if (!destination) return notFound();
  const siteId = destination.site_id;
  const covered = siteId === null ? !caller.scoped : await covers(caller, siteId);
  return covered ? { deps, siteId, destination } : notFound();
}

/** A JSON body, or null. An empty one is `{}`: the account-wide destination. */
async function jsonOf(req: Request): Promise<Readonly<Record<string, unknown>> | null> {
  const body = await readBody(req);
  return body?.kind === 'json' ? body.fields : null;
}

const answer = (body: unknown, status = 200): Response =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

const upgradeRequired = () => refuse(402, 'upgrade_required', { gate: 'webhook' });

/** A write or a send that needs Vault, with the database's refusal of it answered plainly. */
async function withVault(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof WebhookVaultRefused) {
      if (e.why === 'not_found') return notFound();
      return e.why === 'invalid' ? refuse(400, 'invalid') : upgradeRequired();
    }
    if (!(e instanceof WebhookVaultUnavailable)) throw e;
    return refuse(503, 'webhook_storage_unavailable', {
      message: 'Webhooks cannot be saved or sent right now. Try again later.',
    });
  }
}

/**
 * The account's outgoing webhooks (issue #659), behind V2_WEBHOOKS_AND_DEPLOY_HOOKS: `account` is the
 * account-wide one, left out for a seat that covers only some sites, and `sites` holds each covered
 * site's own by site id. With `?siteId=`, `webhook` is that site's own.
 */
export async function GET(req: Request) {
  if (!checksPublicEnabled()) return notFound();
  const caller = await authorise();
  if (caller instanceof Response) return caller;
  const query = [...new URL(req.url).searchParams];
  const fields = Object.fromEntries(query);
  const target = TargetSchema.safeParse(fields);
  if (!target.success || query.length !== Object.keys(fields).length) {
    return refuse(400, 'invalid');
  }
  if (query.length > 0) {
    const found = await named(caller, target.data);
    if (found instanceof Response) return found;
    return answer({ webhook: found.destination && viewOf(found.destination) });
  }

  const { data, error } = await caller.sb
    .from('sites')
    .select('id')
    .eq('account_id', caller.accountId)
    .is('removed_at', null);
  if (error) throw new Error(`sites read failed: ${error.message}`);
  const covered = new Set((data as { id: string }[]).map((s) => s.id));
  const all = await webhookDeps(process.env, supabaseAdmin()).store.destinations(caller.accountId);
  const own = all.find((d) => d.site_id === null);
  return answer({
    ...(caller.scoped ? {} : { account: own ? viewOf(own) : null }),
    sites: Object.fromEntries(
      all.flatMap((d) =>
        d.site_id !== null && covered.has(d.site_id) ? [[d.site_id, viewOf(d)]] : [],
      ),
    ),
  });
}

/**
 * Creates or changes a webhook: `url`, `label`, `enabled`, `minLevel`, `includeRecovery`, and
 * `rotateSecret: true` for a new signing secret. A scope has one webhook, so saving where there is one
 * changes it: 200, where a new one is 201. `signing_secret` is in the answer that put it in place, by
 * creation or rotation, and in no other. Of two first saves at the same moment, the one whose secret
 * was kept has it.
 */
export async function PUT(req: Request) {
  if (!checksPublicEnabled()) return notFound();
  const caller = await authorise();
  if (caller instanceof Response) return caller;
  const input = SaveSchema.safeParse(await jsonOf(req));
  if (!input.success) return refuse(400, 'invalid');
  const found = await named(caller, input.data);
  if (found instanceof Response) return found;
  const { deps, siteId, destination } = found;

  return withVault(async () => {
    const scope = { accountId: caller.accountId, siteId };
    const saved = await saveWebhook(
      { ...deps, resolveHost: hostResolver() },
      scope,
      destination,
      input.data,
    );
    if (!saved.ok) {
      if (saved.why === 'url_refused') {
        const { reason } = saved;
        return refuse(400, 'webhook_url_refused', { reason, message: URL_REFUSAL_LINES[reason] });
      }
      return refuse(400, 'invalid', { field: 'url' });
    }
    return answer(
      {
        webhook: saved.webhook,
        ...(saved.signingSecret === null ? {} : { signing_secret: saved.signingSecret }),
      },
      saved.created ? 201 : 200,
    );
  });
}

/**
 * Removes a webhook. The database deletes its URL and signing secret with the row. Open on Free too, so
 * a webhook kept after a downgrade can still be removed.
 */
export async function DELETE(req: Request) {
  if (!checksPublicEnabled()) return notFound();
  const caller = await authorise('allowed');
  if (caller instanceof Response) return caller;
  const target = TargetSchema.safeParse(await jsonOf(req));
  if (!target.success) return refuse(400, 'invalid');
  const found = await named(caller, target.data);
  if (found instanceof Response) return found;
  const { deps, destination } = found;
  if (destination === null) return notFound();
  if (!(await deps.store.remove(caller.accountId, destination.id))) return notFound();
  return answer({ webhook: null });
}

/**
 * Sends a test message, at most ten a day per account, failing closed. The account-wide webhook's test
 * is stored under the account's oldest live site, since each delivery names one.
 */
export async function POST(req: Request) {
  if (!checksPublicEnabled()) return notFound();
  const caller = await authorise();
  if (caller instanceof Response) return caller;
  const target = TargetSchema.safeParse(await jsonOf(req));
  if (!target.success) return refuse(400, 'invalid');
  const found = await named(caller, target.data);
  if (found instanceof Response) return found;
  const { deps, destination } = found;
  if (destination === null) return notFound();
  if (!destination.enabled) return refuse(409, 'webhook_off');
  const siteId = found.siteId ?? (await oldestSite(caller));
  if (siteId === null) return refuse(409, 'no_site');

  const { accountId } = caller;
  const limit = await checkRateLimit(`webhook-test:account:${accountId}`, TESTS_PER_DAY, DAY_MS, {
    failClosed: true,
  });
  if (!limit.allowed) return refuse(429, 'rate_limited');

  return withVault(async () => {
    const planned = planTest(
      { siteId, accountId },
      destinationFor(deps, destination),
      deps.now().toISOString(),
    );
    const result = await deliverWebhook(deps, planned, { kind: 'test' });
    const webhook = viewOf(destination);
    switch (result.outcome) {
      case 'sent':
        return answer({ webhook: { ...webhook, status: 'on' }, test: 'sent' });
      case 'failed':
        return refuse(502, 'webhook_failed', {
          reason: result.reason,
          retrying: result.retryAt !== null,
        });
      case 'not_sent':
        return refuse(409, 'webhook_not_sent', { reason: result.reason });
      case 'off':
        return notFound();
      default:
        return answer({ webhook, test: 'waiting' }, 202);
    }
  });
}

async function oldestSite({ sb, accountId }: Caller): Promise<string | null> {
  const { data, error } = await sb
    .from('sites')
    .select('id')
    .eq('account_id', accountId)
    .is('removed_at', null)
    .is('staging_of_site_id', null)
    .order('created_at', { ascending: true })
    .limit(1);
  if (error) throw new Error(`sites read failed: ${error.message}`);
  return (data as { id: string }[])[0]?.id ?? null;
}
