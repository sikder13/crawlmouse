/**
 * The proof reports of an account, from its stored rows (issue #647). A proof report is one site over
 * one calendar month of the account's zone, worked out each time it is opened: nothing of it is stored,
 * and its id names the site and the month. Pure: `page.d` holds the sites, checks, fixes, fix events and
 * reports the caller's own seat reads, and `proof-evidence.ts` reads the rest for one site.
 *
 * - grades: the month's finished and partial checks, each grade as the dashboard shows it (`seoOf`), and
 *   the AI grade a check gave, never an estimate (`aiGivenOf`, as the grade history draws it). They are
 *   compared with the last such check before the month, when the plan's history holds one;
 * - fixes: the fixes a check of the month verified and none reopened after in it, from `fix_events`, with
 *   the pages each affected;
 * - days watched: the days a look read the site (`looks`) or a full audit finished;
 * - incidents: `incidents`, open in the month.
 *
 * `fix_originals` and `fix_rechecks` are not read: nothing writes them yet.
 */
import type { Change, Check, Fix, FixEvent, Site } from '@crawlmouse/types/v2';
import { PROOF_REPORT_COPY as COPY } from '../copy/proof-reports';
import { calendarDays, dayOfMonth, monthKey, monthStart } from '../format';
import { historyStart } from '../record/read-events';
import { resultChecks, type AccountView } from '../view/account';
import { auditHref } from '../view/audit-hrefs';
import { aiGivenOf, seoOf } from '../view/checks';
import { FIX_PROOF_CARD_COPY } from '../view/fix-proof-card';
import { readable } from '../view/listed-changes';
import type { ProofRecord, RecordEvent } from '../view/proof-from-record';
import type { ListedReport } from '../view/proof-reports';
import type { ProofEvidence, StoredIncident, StoredLook } from './proof-evidence';

const PROOF_ID =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-(\d{4}-(?:0[1-9]|1[0-2]))$/;

/** One site's month: what a proof report is about. */
export interface ProofMonth {
  /** `<site id>-<YYYY-MM>`: the report's id in `/reports/[id]`. */
  id: string;
  site: Pick<Site, 'id' | 'host'>;
  /** "2026-12", in the account's zone. */
  month: string;
  /** Both ends included; the current month ends now. */
  period: { from: string; to: string };
  current: boolean;
  checks: Check[];
  /** The last check before the period in the plan's history, which its grades are compared with. */
  before: Check | null;
}

/** Whether `id` is written as a proof report's. It says nothing of whether the caller may read it. */
export const isProofId = (id: string): boolean => PROOF_ID.test(id);

/**
 * The month of `site`, or null when it is not one the account reads: a month still to come, one before
 * the site was kept, or one that began before the plan's history does (`historyStart`: 90 days on Pro,
 * 12 months on Agency), whose report would leave out its first days.
 */
function monthOf(
  v: AccountView,
  site: Site,
  month: string,
  results: readonly Check[],
): ProofMonth | null {
  const zone = v.account.timezone;
  const now = monthKey(v.now, zone);
  const begins = monthStart(month, zone);
  const since = historyStart(v.tier, new Date(v.now));
  if (since === null || month > now) return null;
  if (month !== now && Date.parse(begins) <= since.getTime()) return null;
  const checks = results.filter((c) => monthKey(c.finished_at!, zone) === month);
  if (checks.length === 0 && month < monthKey(site.created_at, zone)) return null;
  // A site kept during the month is reported from then, or from its first check if that came before.
  const kept = Math.min(
    ...[site.created_at, ...checks.map((c) => c.finished_at!)].map((at) => Date.parse(at)),
  );
  const from = Math.max(Date.parse(begins), kept);
  const before = results.filter((c) => {
    const at = Date.parse(c.finished_at!);
    return at >= since.getTime() && at < from;
  });
  return {
    id: `${site.id}-${month}`,
    site: { id: site.id, host: site.host },
    month,
    period: {
      from: new Date(from).toISOString(),
      to:
        month === now ? v.now : new Date(Date.parse(monthStart(month, zone, 1)) - 1).toISOString(),
    },
    current: month === now,
    checks,
    before: before.at(-1) ?? null,
  };
}

/** The month a report's id names, or null for any id the view does not hold: the page's 404. */
export function proofMonth(v: AccountView, id: string): ProofMonth | null {
  const [, siteId, month] = PROOF_ID.exec(id) ?? [];
  const site = v.d.sites.find((s) => s.id === siteId);
  return site && month ? monthOf(v, site, month, resultChecks(v, site.id)) : null;
}

/** Every month with a check, of each site the view holds: the latest first, then the last checked. */
export function proofMonths(v: AccountView): ProofMonth[] {
  const zone = v.account.timezone;
  const last = (m: ProofMonth) => Date.parse(m.checks.at(-1)!.finished_at!);
  return v.d.sites
    .flatMap((site) => {
      const results = resultChecks(v, site.id);
      const months = new Set(results.map((c) => monthKey(c.finished_at!, zone)));
      return [...months].flatMap((month) => monthOf(v, site, month, results) ?? []);
    })
    .sort((a, b) => b.month.localeCompare(a.month) || last(b) - last(a));
}

/** The pages a proven fix affected, as its proof card counts them; null where no row says. */
function affectedPages(v: AccountView, fix: Fix, verified: FixEvent & { check_id: string }) {
  // The fix's own count is of its last detection, so it is this proof's while no check reopened it since.
  const reopened = v.d.fix_events.some(
    (e) =>
      e.fix_id === fix.id && e.kind === 'reopened' && Date.parse(e.at) > Date.parse(verified.at),
  );
  if (!reopened) return fix.affected_pages;
  const row = v.d.changes.find(
    (c) =>
      c.fix_id === fix.id &&
      c.check_id === verified.check_id &&
      c.kind === 'resolved' &&
      c.subject !== 'crawler_access',
  );
  return row?.pages_affected ?? null;
}

function fixesOf(v: AccountView, m: ProofMonth): Pick<ProofRecord, 'originals' | 'rechecks'> {
  const [from, to] = [Date.parse(m.period.from), Date.parse(m.period.to)];
  const fixes = new Map(v.d.fixes.filter((f) => f.site_id === m.site.id).map((f) => [f.id, f]));
  const originals = new Map<string, ProofRecord['originals'][number]>();
  const rechecks: ProofRecord['rechecks'][number][] = [];
  const events = [...v.d.fix_events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  for (const e of events) {
    const fix = fixes.get(e.fix_id);
    if (!fix || Date.parse(e.at) < from || Date.parse(e.at) > to) continue;
    if (e.kind === 'reopened') {
      rechecks.push({ fix: fix.id, at: e.at, resolved: false, measured: COPY.found });
    }
    // `unable_to_verify` answers neither way, so what stood before it stands (`standingProof`).
    if (e.kind !== 'verified') continue;
    const pages = affectedPages(v, fix, e);
    rechecks.push({
      fix: fix.id,
      at: e.at,
      resolved: true,
      measured: pages ? FIX_PROOF_CARD_COPY.noneStill : COPY.notFound,
    });
    // One line per fix, with the count of its latest proof.
    originals.set(fix.id, {
      fix: fix.id,
      title: fix.title,
      at: v.d.checks.find((c) => c.id === fix.first_seen_check_id)?.finished_at ?? e.at,
      measured: pages ? FIX_PROOF_CARD_COPY.affected(pages) : COPY.found,
    });
  }
  return { originals: [...originals.values()], rechecks };
}

/** Whether a look read anything of the site. A robots.txt day counts its reads and its failed ones. */
const readTheSite = (l: StoredLook): boolean =>
  l.kind === 'hourly_robots_day'
    ? l.read_count > l.failed_count
    : l.outcome === 'unchanged' || l.outcome === 'changed';

/**
 * The days of the month a look or a full audit read the site. `hourly_robots_day` is one row per UTC
 * day, and is counted on the day of that date; every other look on the account's own day.
 */
function watchedOf(m: ProofMonth, looks: readonly StoredLook[], zone: string) {
  const day = (at: string) => (monthKey(at, zone) === m.month ? Number(dayOfMonth(at, zone)) : 0);
  const first = day(m.period.from);
  const all = calendarDays(m.period.from, m.period.to, zone) + 1;
  const today = first + all - 1;
  const inMonth = (d: number) => d >= first && d <= today;
  const pages = new Set(m.checks.map((c) => day(c.finished_at!)));
  const robots = new Set<number>();
  let recorded = false;
  for (const l of looks) {
    const hourly = l.kind === 'hourly_robots_day';
    const d = hourly
      ? l.day.startsWith(m.month)
        ? Number(l.day.split('T')[0]!.split('-')[2])
        : 0
      : day(l.started_at);
    if (!inMonth(d)) continue;
    recorded = true;
    if (readTheSite(l)) (hourly ? robots : pages).add(d);
  }
  const days = Array.from({ length: all }, (_, i) => first + i);
  const unread = days.filter((d) => !pages.has(d) && !robots.has(d));
  // Today's look may still be to come, so today is not a day without one.
  const waiting = m.current && unread.at(-1) === today;
  // Noon of the day, or the period's own end where it starts later or stops sooner.
  const noon = Date.parse(monthStart(m.month, zone)) + 12 * 3_600_000;
  const [from, to] = [Date.parse(m.period.from), Date.parse(m.period.to)];
  const instantIn = (d: number) =>
    new Date(Math.min(to, Math.max(from, noon + (d - 1) * 86_400_000))).toISOString();
  return {
    days: waiting ? all - 1 : all,
    missedLooks: recorded
      ? unread.filter((d) => !waiting || d !== today).map((d) => instantIn(d))
      : null,
    robotsOnlyDays: days.filter((d) => robots.has(d) && !pages.has(d)).length,
  };
}

const sentence = (s: string) => s.trim().replace(/\.+$/, '');

/**
 * An incident's opening and, once it closed, its end. It says its own `what_changed`, or, stored
 * without its five parts, the summary of the first change that names it. Its verdicts are those its
 * own checks measured.
 */
function eventsOfIncident(
  v: AccountView,
  i: StoredIncident,
  changes: readonly Change[],
): RecordEvent[] {
  const own = changes
    .filter((c) => c.incident_id === i.id && c.kind !== 'resolved')
    .sort((a, b) => Date.parse(a.detected_at) - Date.parse(b.detected_at));
  const said = i.five_part?.what_changed ?? (own[0] && readable(own[0]).summary);
  const verdicts = own.flatMap((c) => {
    if (c.ua === null) return [];
    const check = v.d.checks.find((x) => x.id === c.check_id);
    return check?.crawlers.find((x) => x.ua === c.ua)?.verdict ?? [];
  });
  return [
    {
      kind: 'incident',
      incident: i.id,
      at: i.opened_at,
      what: said ? `${sentence(said)}.` : COPY.incidentUnsaid,
      short: said ? sentence(said) : null,
      verdicts: [...new Set(verdicts)],
    },
    ...(i.closed_at === null
      ? []
      : [
          {
            kind: 'recovery' as const,
            incident: i.id,
            at: i.closed_at,
            how: i.close_reason ?? 'recovered',
          },
        ]),
  ];
}

/**
 * The report's record. It is made when it is read, so it is made now. `changes` are the account's as
 * they were read: `viewAt` leaves out a look's, which name no check, and an incident may rest on one.
 */
export function proofRecord(
  v: AccountView,
  m: ProofMonth,
  e: ProofEvidence,
  changes: readonly Change[],
): ProofRecord {
  const zone = v.account.timezone;
  const last = m.checks.at(-1);
  const { days, missedLooks, robotsOnlyDays } = watchedOf(m, e.looks, zone);
  const grade = (g: ReturnType<typeof seoOf>) => g && { letter: g.letter, score: g.score };
  return {
    id: m.id,
    host: m.site.host,
    zone,
    period: m.period,
    madeAt: v.now,
    audits: [...(m.before ? [m.before] : []), ...m.checks].map((c) => ({
      at: c.finished_at!,
      technicalSeo: grade(seoOf(c)),
      aiReadability: grade(aiGivenOf(c)),
      version: c.grade_version,
      partial: c.status === 'partial',
    })),
    missedLooks,
    stored: {
      days,
      robotsOnlyDays,
      lastRead: last?.coverage
        ? {
            at: last.finished_at!,
            read: last.coverage.pages_crawled,
            found: last.coverage.pages_discovered,
          }
        : null,
      watchList: e.watchList,
    },
    ...fixesOf(v, m),
    events: e.incidents.flatMap((i) => eventsOfIncident(v, i, changes)),
  };
}

/** The account's one-audit PDFs: the stored reports the list calls audit reports. */
export const auditReports = (v: AccountView) =>
  v.d.reports.filter(
    (r) => r.kind === 'audit_pdf' && (r.status === 'ready' || r.status === 'sent'),
  );

/**
 * The list's rows: a proof report for each month, and each audit report whose file is stored. An audit
 * report opens the audit it was made of, and its file is the row's PDF.
 */
export function listedReports(
  v: AccountView,
  months: readonly ProofMonth[],
  fileStates: ReadonlyMap<string, string>,
): ListedReport[] {
  return [
    ...months.map(
      (m): ListedReport => ({
        id: m.id,
        kind: 'proof',
        host: m.site.host,
        period: m.period,
        madeAt: v.now,
        newestAt: m.period.to,
        open: `/reports/${m.id}`,
      }),
    ),
    ...auditReports(v).flatMap((r): ListedReport[] => {
      const check = v.d.checks.find((c) => c.id === r.covers_check_ids[0]);
      const site = v.d.sites.find((s) => s.id === r.site_id);
      if (fileStates.get(r.id) !== 'stored' || !check?.finished_at || !site) return [];
      return [
        {
          id: r.id,
          kind: 'audit',
          host: site.host,
          auditedAt: check.finished_at,
          madeAt: r.created_at,
          open: auditHref(check.id),
          pdf: `/api/report-files/${r.id}/download`,
        },
      ];
    }),
  ];
}
