import { after } from 'next/server';
import { checksPublicEnabled, pipelineEnabled } from '@/lib/auth/flags';
import { scheduleFor } from '@/lib/auth/schedule';
import { isCrawlPaused } from '@/lib/crawl-pause';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { captureFor, checkStarted } from '@/lib/v2/account/events';
import { notFound, readBody, refuse, type NoticeCode } from '@/lib/v2/account/route';
import { admittedHost } from '@/lib/v2/account/sites';
import { supabaseAddSite, type AddSiteOutcome } from '@/lib/v2/account/sites-store';
import { loadViewer } from '@/lib/v2/account/viewer';
import { agencyCaptureFor } from '@/lib/v2/agency/events';
import { agencyGateMessage } from '@/lib/v2/agency/gates';
import {
  IMPORT_MAX,
  IMPORT_TEXT_MAX,
  planImport,
  type ImportAnswer,
  type ImportOutcome,
  type ImportResult,
} from '@/lib/v2/agency/import-list';
import { MATRIX_COPY } from '@/lib/v2/copy/agency';
import { noticeLine } from '@/lib/v2/copy/notices';
import { accountPageCap } from '@/lib/v2/pipeline/page-cap';
import { strandedResend } from '../../sites/_lib/stranded';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Up to 25 adds, one after the other: each is a transaction and the send of its first check.
export const maxDuration = 60;

const COPY = MATRIX_COPY.import;

/** The result an add's refusal is; the words are the add-site form's own for the same refusal. */
const REFUSED: Record<Exclude<AddSiteOutcome['outcome'], 'created'>, ImportOutcome & NoticeCode> = {
  exists: 'site_exists',
  full: 'upgrade_required',
  adds_capped: 'adds_capped',
  domain_capped: 'domain_capped',
  capacity: 'capacity',
};

/**
 * Import up to `IMPORT_MAX` client sites into the account the caller acts in (issue #542): JSON
 * `{domains}`, the text of a list or a CSV (`planImport`). The refusals before the body are those of
 * `POST /api/sites`, then 402 below the Agency tier; each says why in `message`. A list over the limit
 * is refused whole, before any lookup or write. Otherwise each address is admitted by the engine's
 * guard and added by `add_site`, which holds the plan's sites, the day's first audits and the daily
 * ceiling for each, in the list's order. The answer names each entry with what became of it, so one
 * that is refused neither stops the others nor goes unsaid.
 */
export async function POST(req: Request) {
  if (!checksPublicEnabled()) return notFound();
  const no = (status: number, code: NoticeCode) =>
    refuse(status, code, { message: noticeLine({ notice: code }, 'UTC')!.text });
  if (isCrawlPaused()) return no(503, 'paused');
  if (!pipelineEnabled()) return no(503, 'unavailable');

  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return refuse(401, 'auth_required');

  const loaded = await loadViewer();
  if (loaded.kind === 'signed_out') return refuse(401, 'auth_required');
  if (loaded.kind === 'no_account') return no(409, 'no_account');
  if (loaded.kind === 'ambiguous') return no(409, 'account_ambiguous');
  const { account, seat, tier, limits } = loaded.viewer;

  const { data: allowed, error: guardError } = await sb.rpc('seat_may', {
    p_account: account.id,
    p_action: 'add_site',
  });
  if (guardError) throw new Error(`seat_may failed: ${guardError.message}`);
  if (allowed !== true) return no(403, 'role_refused');
  const scope = await sb.from('seats').select('client_scope_all').eq('id', seat.id).maybeSingle();
  if (scope.error) throw new Error(`seats read failed: ${scope.error.message}`);
  if ((scope.data as { client_scope_all?: unknown } | null)?.client_scope_all !== true) {
    return no(403, 'scoped_seat');
  }
  if (tier !== 'agency') {
    return refuse(402, 'upgrade_required', {
      gate: 'agencyBranding',
      message: agencyGateMessage(),
    });
  }

  const body = await readBody(req);
  const text = body?.kind === 'json' ? body.fields.domains : undefined;
  if (typeof text !== 'string') return no(400, 'invalid');
  if (text.length > IMPORT_TEXT_MAX) return refuse(413, 'too_long', { message: COPY.tooLong });
  const plan = planImport(text);
  if (!plan.ok) {
    return plan.code === 'empty_list'
      ? refuse(400, plan.code, { message: COPY.empty })
      : refuse(400, plan.code, {
          limit: IMPORT_MAX,
          count: plan.count,
          message: COPY.tooMany(plan.count, IMPORT_MAX, plan.over),
        });
  }

  const admitted = await Promise.all(
    plan.entries.map((e) => (e.host === null || e.repeat ? null : admittedHost(e.host))),
  );
  const admin = supabaseAdmin();
  const add = supabaseAddSite(admin);
  const now = new Date();
  const key = { accountId: account.id, userId: user.id };
  /** What is done once the answer is sent: the events, and the re-sends. */
  const later: (() => Promise<void>)[] = [];

  /** One entry's outcome, and when a capped one may be added. */
  async function importOne(i: number): Promise<{ outcome: ImportOutcome; next?: string }> {
    if (plan.ok && plan.entries[i]!.repeat) return { outcome: 'repeated' };
    const a = admitted[i];
    if (!a) return { outcome: 'invalid_host' };
    if (!a.ok) return { outcome: a.code };
    const r = await add({
      accountId: account.id,
      ownerSeatId: seat.id,
      host: a.host,
      schedule: scheduleFor(tier, false, now, account.timezone),
      limit: limits.sites,
      // As the add-site route: v1's per-domain hourly bucket is the Free tier's.
      perDomain: false,
      requestedByUserId: user!.id,
    });
    if (r.outcome === 'created') {
      later.push(async () => {
        await captureFor(req)('site_added', key, { n: r.n });
        if (r.n === 1 && account.kind === 'agency') {
          await agencyCaptureFor(req)('first_client_added', key, {});
        }
        await captureFor(req)('check_started', key, checkStarted('first_audit', r.checkId));
      });
      return { outcome: 'added' };
    }
    if (r.outcome === 'exists') {
      try {
        const site = { siteId: r.siteId, accountId: account.id, host: a.host };
        const resend = await strandedResend(
          sb,
          req,
          { ...site, requestedByUserId: user!.id },
          (id) => accountPageCap(admin, id),
        );
        if (resend) later.push(resend);
      } catch {
        // The answer is still that the site is there. A fixed sentence, as for the send.
        console.error('[api/agency/import] a listed site could not re-send its check (read)');
      }
    }
    return {
      outcome: REFUSED[r.outcome],
      ...('nextAllowedAt' in r ? { next: r.nextAllowedAt } : {}),
    };
  }

  const results: ImportResult[] = [];
  for (const [i, { input }] of plan.entries.entries()) {
    const r = await importOne(i).catch((): { outcome: ImportOutcome; next?: string } => {
      // The site may be written and its check not sent; importing it again re-sends the check.
      console.error('[api/agency/import] an address could not be added');
      return { outcome: 'failed' };
    });
    const message =
      r.outcome === 'added' || r.outcome === 'repeated' || r.outcome === 'failed'
        ? COPY.lines[r.outcome]
        : noticeLine({ notice: r.outcome, next: r.next }, account.timezone, tier)!.text;
    results.push({ input, outcome: r.outcome, message });
  }
  if (later.length > 0) {
    after(async () => {
      for (const work of later) await work();
    });
  }
  const answer: ImportAnswer = {
    added: results.filter((r) => r.outcome === 'added').length,
    results,
  };
  return Response.json(answer);
}
