import { randomUUID } from 'node:crypto';
import { checksPublicEnabled, pipelineEnabled } from '@/lib/auth/flags';
import { isCrawlPaused } from '@/lib/crawl-pause';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { checkAhead } from '@/lib/v2/account/check-ahead';
import { captureFor, checkStarted } from '@/lib/v2/account/events';
import {
  fullRenderDayRoom,
  fullRenderReadiness,
  nextUtcMidnight,
  siteCheckInProgress,
} from '@/lib/v2/account/full-render';
import {
  isId,
  noticeTo,
  notFound,
  readBody,
  refuse,
  refuseTo,
  tooSoonTo,
} from '@/lib/v2/account/route';
import { readSite } from '@/lib/v2/account/sites';
import { supabaseRequestRecheck } from '@/lib/v2/account/sites-store';
import { readEntitlement } from '@/lib/v2/account/viewer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Re-check a site now (CC-26b D4, ARCH-2 §4.3 "Manual re-check"). A 404 with V2_CHECKS_PUBLIC unset;
 * 503 while crawls are paused or the pipeline is off. Any member whose seat covers the site may ask
 * (questions.md Q12); a site of another account, a malformed id and a removed site are the same 404.
 * The cap is the site's own account's (`manualChecksPerSiteDay`), and it is enforced in the statement
 * that records the request (`request_capped_check`), so two concurrent posts cannot both pass it; a
 * capped request is 429 with Retry-After. A request over the day's `global:audits:day` ceiling,
 * counted in the same statement, is 503 `capacity`. A repeat inside the 2-minute bucket finds the
 * queued check and is answered with it, `created: false`.
 *
 * The button's form is answered on the page it goes back to, in one sentence: `check_asked` for a new
 * check; `check_running` or `check_queued`, with nothing asked for and nothing counted, while one is
 * ahead of it (`checkAhead`). A JSON request is not held to that: it may queue behind a running check
 * (CC-28 D11).
 *
 * Row 17: with `full_render` (the only field accepted), a full render (CTO notes 064, 065): 402 for a
 * plan without full renders; 503 `full_render_unavailable` when they cannot run here; 409
 * `check_running` while a check of the site is queued or running; 503 `render_day_full`, with
 * Retry-After until 00:00 UTC, when today's render time cannot hold one; 409 `full_renders_used` when
 * the month's are taken. Otherwise it takes one of the month's (`take_full_render`) under a new check
 * id and queues that check; a request the re-check refuses gives the use back.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!checksPublicEnabled()) return notFound();
  const { id } = await params;
  // The site's page, or the dashboard for an id that names none (it is a 404 once signed in).
  const back = isId(id) ? `/sites/${id}` : '/dashboard';
  if (isCrawlPaused()) return refuseTo(req, back, 503, 'paused');
  if (!pipelineEnabled()) return refuseTo(req, back, 503, 'unavailable');

  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return refuse(401, 'auth_required');

  if (!isId(id)) return notFound();
  const { data: member, error: memberError } = await sb.rpc('is_member_for_site', { p_site: id });
  if (memberError) throw new Error(`is_member_for_site failed: ${memberError.message}`);
  if (member !== true) return notFound();
  const site = await readSite(sb, id);
  if (site === null || site.removed_at !== null) return notFound();
  if (site.paused_reason !== null) {
    return refuseTo(req, back, 409, 'site_paused', { pausedReason: site.paused_reason });
  }
  const entitlement = await readEntitlement(sb, site.account_id, new Date());
  if (entitlement === null) return notFound();

  // A button posts an empty form; a script may post `{}`. Neither carries a field. The full-render
  // button posts `full_render=1`; a script may post `{"full_render": true}`. Nothing else is accepted.
  const body = await readBody(req);
  const fields = body === null ? [] : Object.entries(body.fields);
  const full =
    fields.length === 1 &&
    fields[0]![0] === 'full_render' &&
    (fields[0]![1] === '1' || fields[0]![1] === true);
  if (fields.length > 0 && !full) return refuseTo(req, back, 400, 'invalid');

  const admin = supabaseAdmin();
  let fullRender: { checkId: string } | undefined;
  if (full) {
    const limit = entitlement.gates.fullRendersPerMonth;
    if (limit <= 0)
      return refuseTo(req, back, 402, 'upgrade_required', { gate: 'fullRendersPerMonth' });
    const { ready, perDayMs } = fullRenderReadiness(process.env);
    if (!ready) return refuseTo(req, back, 503, 'full_render_unavailable');
    if (await siteCheckInProgress(admin, id)) return refuseTo(req, back, 409, 'check_running');
    const now = Date.now();
    if (!(await fullRenderDayRoom(admin, perDayMs, now))) {
      const at = nextUtcMidnight(now);
      const seconds = Math.max(1, Math.ceil((Date.parse(at) - now) / 1000));
      return refuseTo(
        req,
        back,
        503,
        'render_day_full',
        { nextAllowedAt: at },
        { 'retry-after': String(seconds) },
      );
    }
    const checkId = randomUUID();
    const { data: taken, error: takeError } = await admin.rpc('take_full_render', {
      p_account: site.account_id,
      p_check: checkId,
      p_limit: limit,
    });
    if (takeError) throw new Error(`take_full_render failed: ${takeError.message}`);
    if (taken !== true) return refuseTo(req, back, 409, 'full_renders_used');
    fullRender = { checkId };
  }

  if (!full && body?.kind === 'form') {
    const ahead = await checkAhead(admin, id, Date.now());
    if (ahead !== null)
      return noticeTo(back, ahead === 'running' ? 'check_running' : 'check_queued');
  }

  const outcome = await supabaseRequestRecheck(admin)({
    siteId: id,
    trigger: 'manual',
    cap: entitlement.gates.manualChecksPerSiteDay,
    requestedByUserId: user.id,
    ...(fullRender === undefined ? {} : { fullRender }),
  });
  if (!outcome.queued && fullRender !== undefined) {
    // The re-check refused the request: the month's use goes back.
    const { error } = await admin.rpc('give_back_full_render', {
      p_account: site.account_id,
      p_check: fullRender.checkId,
    });
    if (error) throw new Error(`give_back_full_render failed: ${error.message}`);
  }
  if (outcome.queued) {
    if (outcome.created) {
      await captureFor(req)(
        'check_started',
        { accountId: site.account_id, userId: user.id },
        checkStarted('manual', outcome.checkId),
      );
    }
    return body?.kind === 'form'
      ? noticeTo(back, outcome.created ? 'check_asked' : 'check_queued')
      : Response.json({ checkId: outcome.checkId, created: outcome.created }, { status: 202 });
  }
  switch (outcome.reason) {
    case 'capped':
      return tooSoonTo(req, back, 'capped', outcome.nextAllowedAt);
    case 'check_running':
      return refuseTo(req, back, 409, 'check_running', { checkId: outcome.checkId });
    case 'recently_checked':
      return tooSoonTo(req, back, 'recently_checked', outcome.nextAllowedAt);
    case 'capacity':
      return refuseTo(req, back, 503, 'capacity');
    case 'removed':
      return notFound();
    case 'paused':
      return refuseTo(req, back, 409, 'site_paused');
  }
}
