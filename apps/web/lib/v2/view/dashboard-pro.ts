/**
 * The Pro dashboard (d1/research/v2-dashboard-pro.html, owner-approved): paid Pro, a Pro trial and
 * a Pro account with a payment due. Built apart from the Free dashboard (dashboard.ts, D1's), from
 * the shared read-only helpers, so the two never edit one file.
 */
import { instant, type Change, type Check, type Site } from '@crawlmouse/types/v2';
import { PRO_DASHBOARD_COPY as COPY } from '../copy/dashboard-pro';
import { dayDate, hourMinute, nextWeekly } from '../format';
import {
  primarySites,
  resultChecks,
  viewAt,
  type AccountDataset,
  type AccountView,
  type Viewer,
} from './account';
import { action } from './account-actions';
import { siteWindow } from './account-shell';
import { auditHrefs } from './audit-hrefs';
import { aiOf, seoOf, zoneOf, type GradeCell } from './checks';
import { proofHref, standingProof } from './fix-proof-link';
import type { NextChecks } from './site';

/** An invitation link works for this long (the design's seat frame: "works for 7 days"). */
const INVITE_DAYS = 7;
const DAY_MS = 86_400_000;

export interface PlanUseRow {
  key: 'sites' | 'seats' | 'rechecks' | 'renders';
  label: string;
  value: string;
  note: string | null;
}

export interface ProSiteRow {
  key: string;
  host: string;
  schedule: string;
  seo: GradeCell | null;
  ai: GradeCell | null;
  next: string | null;
  /** The "This week" cell: what the site's latest check found, in the design's words. */
  week: string;
}

export interface Link {
  label: string;
  href: string;
}

export interface ProChangeRow {
  key: string;
  title: string;
  line: string;
  link: Link;
}

export interface ProChangesView {
  /** "The 4 largest · all 6 in Changes", or "Largest effect first" when every one is listed. */
  note: string;
  rows: ProChangeRow[];
}

export interface ProDashboardView {
  planUse: PlanUseRow[];
  sites: { line: string | null; rows: ProSiteRow[] };
  /** Null on a week with no change; the quiet card is drawn from `lastChange`. */
  changes: ProChangesView | null;
}

/** The changes card lists this many, largest effect first (the design's "The 4 largest"). */
const CHANGES_SHOWN = 4;
const GRADE_NAMES = { technical_seo: 'Technical SEO', ai_readability: 'AI readability' } as const;

/** The seats that count against the limit: joined, or invited with a link that still works. */
function seatsInUse(v: AccountView): number {
  const now = instant(v.now);
  return v.d.seats.filter(
    (s) =>
      s.account_id === v.account.id &&
      (s.accepted_at !== null || instant(s.invited_at) + INVITE_DAYS * DAY_MS > now),
  ).length;
}

function planUse(v: AccountView): PlanUseRow[] {
  const slots = primarySites(v).length;
  const limit = v.account.limits.sites;
  return [
    {
      key: 'sites',
      label: COPY.plan.sites,
      value: COPY.plan.of(slots, limit),
      note: slots >= limit ? COPY.plan.allInUse : COPY.plan.stagingFree,
    },
    {
      key: 'seats',
      label: COPY.plan.seats,
      value: COPY.plan.of(seatsInUse(v), v.account.limits.seats),
      note: COPY.plan.invitedCounts,
    },
    {
      key: 'rechecks',
      label: COPY.plan.rechecks,
      value: COPY.plan.recheckRate(v.gates.manualChecksPerSiteDay),
      note: COPY.plan.recheckNote,
    },
    {
      key: 'renders',
      label: COPY.plan.renders,
      value: COPY.plan.rendersRate(v.account.limits.full_renders_per_month),
      note: null,
    },
  ];
}

function scheduleLine(s: Site): string {
  if (s.paused) return COPY.sites.paused;
  const sch = s.schedule;
  if (!sch) return COPY.sites.notScheduled;
  if (sch.cadence === 'on_deploy') return COPY.sites.onDeploy;
  return sch.cadence === 'monthly'
    ? COPY.sites.monthly(sch.iso_weekday!, sch.hour_local!)
    : COPY.sites.weekly(sch.iso_weekday!, sch.hour_local!);
}

/** When the site's next check runs: the scheduler's column on a live page, else its saved schedule. */
function nextAt(v: AccountView, s: Site, next: NextChecks | undefined): string | null {
  if (s.paused) return null;
  if (next !== undefined) return next.get(s.id) ?? null;
  const sch = s.schedule;
  if (!sch || sch.cadence !== 'weekly') return null;
  return nextWeekly(
    { iso_weekday: sch.iso_weekday!, hour_local: sch.hour_local! },
    v.now,
    zoneOf(v),
  );
}

function nextCell(v: AccountView, s: Site, next: NextChecks | undefined): string | null {
  if (s.schedule?.cadence === 'on_deploy' && !s.paused) return COPY.sites.nextDeploy;
  const at = nextAt(v, s, next);
  return at ? COPY.sites.nextAt(dayDate(at, zoneOf(v)), hourMinute(at, zoneOf(v))) : null;
}

/** "Checked Fri 30 Oct · next Fri 6 Nov", or "Next checks Fri 30 Oct" before the first weekly run. */
function sitesLine(v: AccountView, next: NextChecks | undefined): string | null {
  const zone = zoneOf(v);
  const timed = primarySites(v).filter((s) => !s.paused);
  const nexts = timed
    .map((s) => nextAt(v, s, next))
    .filter((x): x is string => x !== null)
    .sort((a, b) => instant(a) - instant(b));
  const weekly = timed
    .flatMap((s) => resultChecks(v, s.id).filter((c) => c.trigger === 'scheduled'))
    .map((c) => c.finished_at!)
    .sort((a, b) => instant(b) - instant(a));
  if (!nexts[0]) return weekly[0] ? `Checked ${dayDate(weekly[0], zone)}` : null;
  const nextDay = dayDate(nexts[0], zone);
  return weekly[0]
    ? COPY.sites.checkedNext(dayDate(weekly[0], zone), nextDay)
    : COPY.sites.nextChecks(nextDay);
}

const fixName = (n: number) => `Fix ${String(n).padStart(2, '0')}`;

/** The check a change was found by, and the one before it. */
function checksOf(v: AccountView, c: Change): { now: Check; before: Check | null } {
  const now = v.d.checks.find((x) => x.id === c.check_id)!;
  return { now, before: v.d.checks.find((x) => x.id === c.previous_check_id) ?? null };
}

/** The crawler a crawler-access change names, as the check measured it. */
const crawlerOf = (now: Check, c: Change) => now.crawlers?.find((r) => r.ua === c.ua) ?? null;

/** A crawler-access change about a crawler the AI grade does not score. */
const unscored = (now: Check, c: Change) =>
  c.subject === 'crawler_access' && crawlerOf(now, c)?.scored === false;

/**
 * How a change ranks in "largest effect first": one that moved a score, by how far; then one on
 * what is graded that moved none; then a crawler the grade does not score; then a new baseline.
 */
function effect(v: AccountView, c: Change): [number, number] {
  const { now, before } = checksOf(v, c);
  if (c.kind === 'baseline') return [3, 0];
  if (unscored(now, c)) return [2, 0];
  const moved = before
    ? scoreMoves(now, before, c).reduce((n, m) => n + Math.abs(m.to - m.from), 0)
    : 0;
  return moved > 0 ? [0, -moved] : [1, 0];
}

interface ScoreMove {
  grade: keyof typeof GRADE_NAMES;
  from: number;
  to: number;
  fromLetter: string;
  toLetter: string;
}

/**
 * The score a change moved: the grade its record names, else, for a scored crawler newly blocked,
 * AI readability across the check.
 */
function scoreMoves(now: Check, before: Check, c: Change): ScoreMove[] {
  const cell = (k: keyof typeof GRADE_NAMES, x: Check) =>
    k === 'technical_seo' ? seoOf(x) : aiOf(x);
  const grades: (keyof typeof GRADE_NAMES)[] = c.grade_deltas.length
    ? c.grade_deltas.map((g) => g.grade)
    : c.subject === 'crawler_access' && c.kind === 'opened' && !unscored(now, c)
      ? ['ai_readability']
      : [];
  return grades.flatMap((g) => {
    const a = cell(g, before);
    const b = cell(g, now);
    return a && b && a.score !== b.score
      ? [{ grade: g, from: a.score, to: b.score, fromLetter: a.letter, toLetter: b.letter }]
      : [];
  });
}

function changeRow(v: AccountView, window: readonly Change[], c: Change): ProChangeRow {
  const zone = zoneOf(v);
  const { now, before } = checksOf(v, c);
  const found = `${dayDate(c.detected_at, zone)} ${hourMinute(c.detected_at, zone)}`;
  const moves = before ? scoreMoves(now, before, c) : [];
  const crawled = now.coverage?.pages_crawled ?? null;
  const pages =
    crawled !== null && c.pages_affected >= crawled
      ? COPY.changes.allPages(c.pages_affected)
      : COPY.changes.pages(c.pages_affected);
  // A crawler the grade does not score shares its cause with a scored one when one rule blocked both.
  const sibling =
    c.cause?.changed_at && unscored(now, c)
      ? window.find(
          (x) => x.id !== c.id && x.fix_id !== null && x.cause?.changed_at === c.cause!.changed_at,
        )
      : undefined;
  const line =
    c.kind === 'resolved'
      ? [
          ...moves.map((m) =>
            COPY.changes.letterMove(GRADE_NAMES[m.grade], m.fromLetter, m.from, m.toLetter, m.to),
          ),
          COPY.changes.proven(found),
        ]
      : unscored(now, c)
        ? [
            crawlerOf(now, c)?.group === 'ai_training'
              ? COPY.changes.notScoredTraining(c.ua!)
              : COPY.changes.notScored,
            sibling ? COPY.changes.sameRule(c.where) : c.where,
          ]
        : c.subject === 'crawler_access'
          ? [
              c.where,
              pages,
              ...moves.map((m) => COPY.changes.move(GRADE_NAMES[m.grade], m.from, m.to)),
              COPY.changes.found(found),
            ]
          : c.kind === 'baseline'
            ? []
            : [
                moves.length
                  ? moves
                      .map((m) => COPY.changes.move(GRADE_NAMES[m.grade], m.from, m.to))
                      .join(' · ')
                  : COPY.changes.noGradeMoved,
              ];
  const fixId = c.fix_id ?? sibling?.fix_id ?? null;
  const fix = fixId ? v.d.fixes.find((f) => f.id === fixId) : undefined;
  const proof = c.kind === 'resolved' && fix ? standingProof(v.d, fix.id, v.now) : null;
  const link: Link = proof
    ? { label: COPY.changes.openProof, href: proofHref(proof) }
    : fix && fix.status !== 'verified_resolved'
      ? { label: COPY.changes.openFix(fixName(fix.number)), href: auditHrefs(now.id).fix(fix.id) }
      : {
          label: COPY.changes.openChange,
          href: action(
            'changeLog',
            COPY.changes.openChange,
            {},
            { query: `?site=${c.site_id}&change=${c.id}` },
          ).href,
        };
  // Every title names its site, as the design's do; a summary that does not gets it appended.
  const host = v.d.sites.find((x) => x.id === c.site_id)!.host;
  const title = c.summary.includes(host) ? c.summary : COPY.changes.onHost(c.summary, host);
  return { key: c.id, title, line: line.join(' · '), link };
}

/**
 * Each site's latest window, the grade notes folded into the change that moved the grade (the
 * design prints "AI readability 41 → 22" on the crawler's row, not as a row of its own).
 */
function changesView(v: AccountView): ProChangesView | null {
  const all = v.d.sites.flatMap((s) =>
    siteWindow(v, s).map((c) => ({ c, window: siteWindow(v, s) })),
  );
  if (all.length === 0) return null;
  const rows = all
    .filter(({ c }) => !(c.kind === 'changed' && c.subject === 'grade'))
    .map((x) => ({ ...x, e: effect(v, x.c) }))
    .sort(
      (a, b) =>
        a.e[0] - b.e[0] || a.e[1] - b.e[1] || instant(a.c.detected_at) - instant(b.c.detected_at),
    )
    .slice(0, CHANGES_SHOWN)
    .map(({ c, window }) => changeRow(v, window, c));
  return {
    note:
      all.length > rows.length
        ? COPY.changes.largest(rows.length, all.length)
        : COPY.changes.largestFirst,
    rows,
  };
}

/** The "This week" cell: a newly blocked scored crawler, a fix proven, or no change. */
function weekCell(v: AccountView, s: Site): string {
  const window = siteWindow(v, s);
  const latest = resultChecks(v, s.id).at(-1);
  const blocked = latest
    ? window.find(
        (c) => c.kind === 'opened' && c.subject === 'crawler_access' && !unscored(latest, c),
      )
    : undefined;
  if (blocked) return COPY.sites.blocked(blocked.ua!);
  const proven = window
    .filter((c) => c.kind === 'resolved' && c.fix_id)
    .map((c) => v.d.fixes.find((f) => f.id === c.fix_id))
    .find((f) => f && standingProof(v.d, f.id, v.now));
  if (proven) return COPY.sites.proven(fixName(proven.number));
  return COPY.sites.noChange;
}

export function proDashboardView(
  d: AccountDataset,
  viewer: Viewer,
  next?: NextChecks,
): ProDashboardView {
  const v = viewAt(d, viewer);
  const sites = [...v.d.sites].sort(
    (a, b) => instant(a.created_at) - instant(b.created_at) || a.id.localeCompare(b.id),
  );
  return {
    planUse: planUse(v),
    sites: {
      line: sitesLine(v, next),
      rows: sites.map((s) => {
        const c = resultChecks(v, s.id).at(-1) ?? null;
        return {
          key: s.id,
          host: s.host,
          schedule: scheduleLine(s),
          seo: c ? seoOf(c) : null,
          ai: c ? aiOf(c) : null,
          next: nextCell(v, s, next),
          week: weekCell(v, s),
        };
      }),
    },
    changes: changesView(v),
  };
}
