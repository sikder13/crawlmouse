import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { checkRateLimit } from '@/lib/rate-limit';
import { siteUrl } from '@/lib/site-url';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { notFound, noticeTo, paywall, readBody, refuse, refuseTo } from '@/lib/v2/account/route';
import { readSite } from '@/lib/v2/account/sites';
import { readEntitlement } from '@/lib/v2/account/viewer';
import { agencyCaptureFor } from '@/lib/v2/agency/events';
import { supabaseCheckReader } from '@/lib/v2/pipeline/load';
import {
  earlierFirst,
  formatOf,
  parseReportRequest,
  readResultChecks,
} from '@/lib/v2/reports/generate-request';
import {
  createProofReport,
  generateReport,
  supabaseReportBucket,
  supabaseReportStore,
} from '@/lib/v2/reports/generate-run';
import { proofDoc } from '@/lib/v2/reports/proof-doc';
import { openProofReport } from '@/lib/v2/reports/report-page';
import { REPORTS_PAGE } from '@/lib/v2/reports/share';
import { proofReportsOn } from '@/lib/v2/screen-flags';
import { proofFromRecord } from '@/lib/v2/view/proof-from-record';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// A report is made inside the request (docs/specs/v2/31-agency.md §9 has the measured times).
export const maxDuration = 60;

/**
 * Reports an account may ask for in an hour and in a day, both failing closed. Each report is a file
 * kept in the bucket (nothing expires one: docs/specs/v2/31-agency.md §13), so the day's bound is
 * what holds how fast an account's files grow; a seat of any role spends the account's bounds.
 */
const PER_ACCOUNT_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;
const PER_ACCOUNT_DAY = 100;
const DAY_MS = 24 * HOUR_MS;
/** The same report asked for again within this window is the one already made or being made. */
const REPEAT_WINDOW_MS = 60 * 1000;
/** How often, and how long apart, a second press looks for the row the first is about to write. */
const REPEAT_WAITS = 10;
const REPEAT_WAIT_MS = 300;
/**
 * A report still pending this long after it was asked for was left by a request that has ended
 * (`maxDuration` above is a minute): the account's next request marks it failed.
 */
const ABANDONED_AFTER_MS = 15 * 60 * 1000;

/**
 * Makes a report from a site's checks (CC-31 D6): an audit as a PDF, a comparison or a baseline as
 * a proof page's document, or a raw export; or a site's month as its proof report's PDF.
 *
 * In order: 404 with V2_CHECKS_PUBLIC unset; 401 signed out; 400 `invalid` for a body that is not
 * one of the requests; 404 for a site the caller's seat does not cover or a removed one, and for a
 * check (or the fix) that is not a result of that site as the caller's own session reads it; 400
 * `invalid` for a comparison with no earlier check to compare with (the one named is the later
 * check itself, or the fix's check was compared with none); 403 `role_refused` for a role
 * `seat_may` refuses `export_report`; 402 `exports` when the site's account's tier has no exports;
 * 429 `rate_limited` past the account's hourly bound or its daily one, each failing closed. Only
 * then is the service-role client made: 409 `fix_not_verified` for a fix the named check did not
 * verify (404 for a fix of another site); then the row is written (`create_report`, which checks
 * the checks against the site again), the file made and stored, and `report_generated` sent. The
 * answer is 201 `{reportId}` to JSON and a 303 to `/reports?site=<id>&notice=report_made` to a form; when the
 * file could not be made the row is left failed, JSON gets 500 `report_failed` with the row's id, and
 * a form a 303 to `/reports?notice=report_failed`.
 *
 * A `proof_report` request (issue #647) is 400 `invalid` with V2_PROOF_REPORTS_V1 off, and names a month
 * in place of a check: after the role and the plan, 404 unless the caller opens that month's proof report
 * in the account they act in (`openProofReport`, the page's own read), and 400 `invalid` for a month with
 * no full audit. Its PDF holds what that read says. Its form goes back to the report's page.
 *
 * The same report asked for again within REPEAT_WINDOW_MS makes no second one and counts against no
 * bound: it is answered with the first, 200 once its file is stored and 202 before.
 *
 * The Reports screen's forms post here. A form refused with either 400, the 402, the 403, the 409
 * or the 429 is sent back to `/reports`, with the request's site chosen, and the refusal's notice (`NOTICE_LINES`; for the 429,
 * `reports_capped`); a 401 and a 404 are JSON for a form too (`refuseTo`).
 */
export async function POST(req: Request) {
  if (!checksPublicEnabled()) return notFound();
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return refuse(401, 'auth_required');

  const body = await readBody(req);
  const request = body === null ? null : parseReportRequest(body.fields);
  if (body === null || request === null || (request.kind === 'proof_report' && !proofReportsOn())) {
    return refuseTo(req, REPORTS_PAGE, 400, 'invalid');
  }

  const { siteId } = request;
  const proofId = request.kind === 'proof_report' ? `${siteId}-${request.month}` : null;
  /** Where a form goes back to. */
  const back = proofId === null ? `${REPORTS_PAGE}?site=${siteId}` : `${REPORTS_PAGE}/${proofId}`;
  const { data: member, error: memberError } = await sb.rpc('is_member_for_site', {
    p_site: siteId,
  });
  if (memberError) throw new Error(`is_member_for_site failed: ${memberError.message}`);
  if (member !== true) return notFound();
  const site = await readSite(sb, siteId);
  if (site === null || site.removed_at !== null) return notFound();

  const fixId = request.kind === 'compare' ? request.fixId : undefined;
  if (fixId !== undefined) {
    const { data: ofFix, error: fixError } = await sb.rpc('is_member_for_fix', { p_fix: fixId });
    if (fixError) throw new Error(`is_member_for_fix failed: ${fixError.message}`);
    if (ofFix !== true) return notFound();
  }
  /** The checks a report is made of, the earlier first; a proof report's are its month's, read below. */
  let covers: string[] = [];
  if (request.kind !== 'proof_report') {
    const later = await readResultChecks(sb, siteId, [request.checkId]);
    if (later === null) return notFound();
    // The earlier check: the one the request names, or for a fix the check the later one was
    // compared with when it verified the fix.
    const earlierId =
      request.kind !== 'compare'
        ? undefined
        : fixId !== undefined
          ? (later[0]!.previous_check_id ?? null)
          : request.previousCheckId;
    if (earlierId === null || earlierId === request.checkId) {
      return refuseTo(body.kind, back, 400, 'invalid');
    }
    const earlier = earlierId === undefined ? [] : await readResultChecks(sb, siteId, [earlierId]);
    if (earlier === null) return notFound();
    covers = earlierFirst([...earlier, ...later]).map((c) => c.id);
  }

  const { data: allowed, error: guardError } = await sb.rpc('seat_may', {
    p_account: site.account_id,
    p_action: 'export_report',
  });
  if (guardError) throw new Error(`seat_may failed: ${guardError.message}`);
  if (allowed !== true) return refuseTo(body.kind, back, 403, 'role_refused');
  const entitlement = await readEntitlement(sb, site.account_id, new Date());
  if (entitlement === null) return notFound();
  if (!entitlement.gates.exports) {
    return body.kind === 'form' ? noticeTo(back, 'upgrade_required') : paywall('exports');
  }

  const proof = proofId === null ? null : (await openProofReport(proofId)).report;
  if (proofId !== null) {
    if (proof === null) return notFound();
    covers = proof.month.checks.map((c) => c.id);
    if (covers.length === 0) return refuseTo(body.kind, back, 400, 'invalid');
  }

  // A second press is answered with the report the first one made, or is making. Of two that arrive
  // together only one takes the window's slot, in one statement; the other waits for its row.
  const format = formatOf(request);
  const like = { siteId, kind: request.kind, format, covers, fixId: fixId ?? null };
  const same = createHash('sha256')
    .update(JSON.stringify(Object.values(like)))
    .digest('hex');
  const first = await checkRateLimit(`report-same:${same}`, 1, REPEAT_WINDOW_MS);
  const admin = supabaseAdmin();
  const earlier = await madeLately(admin, like, first.allowed ? 0 : REPEAT_WAITS);
  if (earlier !== null) {
    const stored = earlier.fileState === 'stored';
    if (body.kind !== 'form') {
      return Response.json({ reportId: earlier.id }, { status: stored ? 200 : 202 });
    }
    return noticeTo(
      back,
      !stored ? 'report_making' : format === 'html' ? 'report_made_page' : 'report_made',
    );
  }

  // Each bound is its own call, with its window written out: lib/rate-limit-callers.test.ts reads
  // the window of each checkRateLimit call from the source.
  const hour = await checkRateLimit(
    `reports:account:${site.account_id}`,
    PER_ACCOUNT_HOUR,
    HOUR_MS,
    { failClosed: true },
  );
  const limit = hour.allowed
    ? await checkRateLimit(`reports:account-day:${site.account_id}`, PER_ACCOUNT_DAY, DAY_MS, {
        failClosed: true,
      })
    : hour;
  if (!limit.allowed) {
    // A form's line says reports and when the bound that refused it ends; `rate_limited`'s line
    // is the fix mail's.
    if (body.kind === 'form') {
      return noticeTo(back, 'reports_capped', limit.resetAt.toISOString());
    }
    const seconds = Math.max(1, Math.ceil((limit.resetAt.getTime() - Date.now()) / 1000));
    return refuse(429, 'rate_limited', {}, { 'retry-after': String(seconds) });
  }

  if (request.kind === 'compare' && fixId !== undefined) {
    // A fix's proof is of a fix of this site that the later check verified; the document could
    // not be built for another, so none is asked for: no row is written. A fix and its events are
    // granted to no client role, so these are the service role's reads, of a fix the caller's own
    // session answered for (`is_member_for_fix`, above).
    const { data: fix, error: fixReadError } = await admin
      .from('site_fixes')
      .select('site_id')
      .eq('id', fixId)
      .maybeSingle();
    if (fixReadError) throw new Error(`site_fixes read failed: ${fixReadError.message}`);
    if ((fix as { site_id: string } | null)?.site_id !== siteId) return notFound();
    const { data: verified, error: verifiedError } = await admin
      .from('fix_events')
      .select('id')
      .eq('fix_id', fixId)
      .eq('check_id', request.checkId)
      .eq('kind', 'verified')
      .limit(1);
    if (verifiedError) throw new Error(`fix_events read failed: ${verifiedError.message}`);
    if ((verified ?? []).length === 0) {
      return refuseTo(body.kind, back, 409, 'fix_not_verified');
    }
  }
  const store = supabaseReportStore(admin);
  await store.failAbandoned(site.account_id, new Date(Date.now() - ABANDONED_AFTER_MS));
  const reportId =
    request.kind === 'proof_report'
      ? await createProofReport(admin, {
          accountId: site.account_id,
          siteId,
          checkIds: covers,
          period: proof!.record.period,
        })
      : await store.create({
          account_id: site.account_id,
          site_id: siteId,
          kind: request.kind,
          format,
          covers_check_ids: covers,
          ...(fixId === undefined ? {} : { subject_fix_id: fixId }),
        });
  if (reportId === null) return notFound();

  const home = siteUrl('/');
  const made = await generateReport(
    {
      store,
      bucket: supabaseReportBucket(admin),
      read: supabaseCheckReader(admin),
      home,
      ...(proof === null ? {} : { proof: proofDoc(proofFromRecord(proof.record), { home }) }),
    },
    reportId,
  );
  if (made.outcome === 'stored') {
    await agencyCaptureFor(req)(
      'report_generated',
      { accountId: site.account_id, userId: user.id },
      {
        kind: request.kind,
        format,
      },
    );
  }
  // A form says what happened and where the report is (F-125): a page is opened from its row,
  // as lib/v2/view/reports.ts offers Open for an html report, and a file is downloaded from it.
  if (body.kind === 'form') {
    if (made.outcome !== 'stored') return noticeTo(back, 'report_failed');
    return noticeTo(back, format === 'html' ? 'report_made_page' : 'report_made');
  }
  return made.outcome === 'stored'
    ? Response.json({ reportId }, { status: 201 })
    : refuse(500, 'report_failed', { reportId });
}

/**
 * The newest report like this one asked for within REPEAT_WINDOW_MS: made, or being made. Read with
 * the service role (a report's fix is granted to no client role), for a site, checks and a fix the
 * caller's own session has answered for. Null when the newest failed, which another request may make again, and when
 * there is none after `waits` more looks for it.
 */
async function madeLately(
  admin: SupabaseClient,
  like: {
    siteId: string;
    kind: string;
    format: string;
    covers: readonly string[];
    fixId: string | null;
  },
  waits: number,
): Promise<{ id: string; fileState: 'pending' | 'stored' } | null> {
  const { data, error } = await admin
    .from('reports')
    .select('id, covers_check_ids, subject_fix_id, file_state, created_at')
    .eq('site_id', like.siteId)
    .eq('kind', like.kind)
    .eq('format', like.format)
    .gte('created_at', new Date(Date.now() - REPEAT_WINDOW_MS).toISOString())
    .order('created_at', { ascending: false });
  if (error) throw new Error(`reports read failed: ${error.message}`);
  const row = (
    (data ?? []) as {
      id: string;
      covers_check_ids: string[];
      subject_fix_id: string | null;
      file_state: string | null;
    }[]
  ).find(
    (r) => r.covers_check_ids.join() === like.covers.join() && r.subject_fix_id === like.fixId,
  );
  if (row?.file_state === 'pending' || row?.file_state === 'stored') {
    return { id: row.id, fileState: row.file_state };
  }
  if (row !== undefined || waits === 0) return null;
  await new Promise((resolve) => setTimeout(resolve, REPEAT_WAIT_MS));
  return madeLately(admin, like, waits - 1);
}
