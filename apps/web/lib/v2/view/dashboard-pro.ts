/**
 * The Pro dashboard (d1/research/v2-dashboard-pro.html, owner-approved): paid Pro, a Pro trial and
 * a Pro account with a payment due. Built apart from the Free dashboard (dashboard.ts, D1's), from
 * the shared read-only helpers, so the two never edit one file.
 */
import {
  instant,
  type Change,
  type Check,
  type Fix,
  type SeatRole,
  type Site,
  type Verdict,
} from '@crawlmouse/types/v2';
import { TRIAL_DAYS } from '../copy/account';
import { SEATS_COPY } from '../copy/seats';
import { formatPlanPrice } from '../copy/plan-price';
import { fixesAsOf } from '../dataset-lookups';
import { isAllowed, isBlocked, isChallenged, keptOut } from '../sentences';
import { PRO_DASHBOARD_COPY as COPY } from '../copy/dashboard-pro';
import { scheduledKind, SITE_COPY } from '../copy/site';
import {
  calendarDays,
  dayDate,
  dayDateTime,
  hourMinute,
  hourMinuteZoned,
  nextWeekly,
  weekdayLong,
  zoneName,
} from '../format';
import {
  addsSites,
  PLAN_NAMES,
  primarySites,
  readerRole,
  resultChecks,
  viewAt,
  liveFixCount,
  type AccountDataset,
  type AccountView,
  type Viewer,
} from './account';
import { count } from '../words';
import { inHeadOrder } from './under-way';
import { regressedFixes } from '../monitor/alert-rules';
import { action, SITE_FIXES_ANCHOR, type ActionView } from './account-actions';
import { accountShellView, siteWindow, type ShellView } from './account-shell';
import { aiWithheldLine } from './ai-estimate';
import { auditHrefs } from './audit-hrefs';
import { changeHref } from './change-link';
import { aiGivenOf, aiOf, gradeText, seoOf, zoneOf, type GradeCell } from './checks';
import { proofHref, standingProof } from './fix-proof-link';
import type { NextChecks } from './site';

/** An invitation link works for this long (the design's seat frame: "works for 7 days"). */
const INVITE_DAYS = 7;
const DAY_MS = 86_400_000;
/** The trial headline takes over in the trial's last days (the design's "Trial ends in 3 days"). */
const TRIAL_LAST_DAYS = 3;
/** Pro stays on this long after a failed payment (the design's payfail frame: "for 7 days"). */
const GRACE_DAYS = 7;

export interface PlanUseRow {
  key: 'sites' | 'seats' | 'rechecks' | 'renders';
  label: string;
  value: string;
  note: string | null;
  /** The meter's fill, used over limit, for the rows the design draws one under (sites, seats). */
  meter: { used: number; limit: number } | null;
}

export interface ProSiteRow {
  key: string;
  host: string;
  href: string;
  schedule: string;
  seo: GradeCell | null;
  ai: GradeCell | null;
  next: string | null;
  /** The "This week" cell: what the site's latest check found, in the design's words. */
  week: string;
  /** The cell's pill tone, as the design draws it: a blocked crawler bad, a proven fix ok. */
  weekTone: WeekTone;
  /** What the reader can do with the site from its row; the audit's own pages only once it has one. */
  actions: ActionView[];
}

export type WeekTone = 'bad' | 'ok' | 'neutral';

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

export interface HeadlineAction extends Link {
  primary: boolean;
  /** A form post (the billing portal opens Stripe's page from a POST); a link otherwise. */
  post?: true;
  /** Read after the label by a screen reader only, where the same label recurs on the page. */
  context?: string;
}

/** Stripe's billing portal, opened by a POST (app/api/billing/portal). */
const PORTAL = '/api/billing/portal';

export interface EvidenceRow {
  label: string;
  value: string;
  note: string | null;
}

/** A step of a job in progress, as the design's "Where it is" list draws it. */
export interface EvidenceStep {
  label: string;
  /** The time it happened, "now" for the running step, or null for a step still to come. */
  at: string | null;
  state: 'done' | 'now' | 'later';
}

export interface HeadlineView {
  /** Which of the design's situations this is: the frame name in v2-dashboard-pro.html. */
  situation:
    | 'day1'
    | 'running'
    | 'done'
    | 'waiting'
    | 'deferred'
    | 'seat'
    | 'sitelimit'
    | 'change'
    | 'proven'
    | 'regressed'
    | 'partial'
    | 'aiwithheld'
    | 'quiet'
    | 'trial3'
    | 'payfail';
  meta: string;
  title: string;
  lead: string;
  actions: HeadlineAction[];
  evidence: { title: string; rows: EvidenceRow[]; steps?: EvidenceStep[] } | null;
}

export interface StartStep {
  key: 'site' | 'result' | 'fix' | 'alerts';
  title: string;
  line: string;
  done: boolean;
  action: { label: string; href: string } | null;
}

export interface GettingStartedView {
  title: string;
  note: string;
  steps: StartStep[];
}

export interface AddSiteView {
  title: string;
  meta: string;
  label: string;
  placeholder: string;
  hint: string;
  submit: string;
  /** The form's target, POST. */
  action: string;
}

export interface ProDashboardView {
  shell: ShellView;
  /** Getting started: while no site has had a second check (see `gettingStarted`). */
  gettingStarted: GettingStartedView | null;
  /** The add-site card, which `#add-site` links go to; null at the site limit or for a reader who cannot add. */
  addSite: AddSiteView | null;
  headline: HeadlineView;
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
      meter: { used: slots, limit },
    },
    {
      key: 'seats',
      label: COPY.plan.seats,
      value: COPY.plan.of(seatsInUse(v), v.account.limits.seats),
      note: COPY.plan.invitedCounts,
      meter: { used: seatsInUse(v), limit: v.account.limits.seats },
    },
    {
      key: 'rechecks',
      label: COPY.plan.rechecks,
      value: COPY.plan.recheckRate(v.gates.manualChecksPerSiteDay),
      note: COPY.plan.recheckNote,
      meter: null,
    },
    {
      key: 'renders',
      label: COPY.plan.renders,
      value: COPY.plan.rendersRate(v.account.limits.full_renders_per_month),
      note: null,
      meter: null,
    },
  ];
}

/** The schedule with its zone's name as it is at the next check, which the clocks may change by. */
function scheduleLine(v: AccountView, s: Site, next: NextChecks | undefined): string {
  if (s.paused) return COPY.sites.paused;
  const sch = s.schedule;
  if (!sch) return COPY.sites.notScheduled;
  if (sch.cadence === 'on_deploy') return COPY.sites.onDeploy;
  // The minute a site is checked at within its hour is the scheduler's (`schedule_offset_min`), so
  // the line has the next check's own time where there is one, and the chosen hour where not.
  const at = nextAt(v, s, next);
  const time = at
    ? hourMinuteZoned(at, zoneOf(v))
    : `${String(sch.hour_local).padStart(2, '0')}:00 ${zoneName(v.now, zoneOf(v))}`;
  return sch.cadence === 'monthly'
    ? COPY.sites.monthly(sch.iso_weekday!, time)
    : COPY.sites.weekly(sch.iso_weekday!, time);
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

/**
 * A scheduled check's time in words. The scheduler asks for it on its first ten-minute round at or
 * after that minute (inngest/schedule.ts), so it is "around", as on the site page.
 */
const around = (at: string, zone: string) =>
  `${dayDate(at, zone)} around ${hourMinuteZoned(at, zone)}`;

function nextCell(v: AccountView, s: Site, next: NextChecks | undefined): string | null {
  if (s.schedule?.cadence === 'on_deploy' && !s.paused) return COPY.sites.nextDeploy;
  const at = nextAt(v, s, next);
  return at ? around(at, zoneOf(v)) : null;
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

/** A fix by its name, as every page writes it. */
const fixName = (n: number) => `Fix ${n}`;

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
    k === 'technical_seo' ? seoOf(x) : aiGivenOf(x);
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
          href: changeHref(v.userId, c),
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

const verdictWord = (v: string | undefined) =>
  v === undefined
    ? COPY.verdict.unknown
    : isBlocked(v as Verdict)
      ? COPY.verdict.blocked
      : isChallenged(v as Verdict)
        ? COPY.verdict.challenged
        : COPY.verdict.allowed;

/**
 * "Fri 30 Oct 2026 · 06:02 EDT · weekly check": when the check ran, and what ran it.
 */
export function checkMeta(v: AccountView, c: Check): string {
  const zone = zoneOf(v);
  const kind =
    c.trigger === 'scheduled'
      ? COPY.headline.weekly
      : c.trigger === 'manual' || c.trigger === 'fix_recheck'
        ? COPY.headline.recheck
        : null;
  return [longDate(c.finished_at!, zone), hourMinuteZoned(c.finished_at!, zone), kind]
    .filter(Boolean)
    .join(' · ');
}

export const longDate = (ts: string, zone: string) =>
  `${dayDate(ts, zone)} ${new Date(ts).toLocaleString('en-GB', { year: 'numeric', timeZone: zone })}`;

/** The top open fix across the sites that hold a slot: the engine's rank on the first site that has one. */
function topOpenFix(v: AccountView): { fix: Fix; site: Site; check: Check } | null {
  for (const site of primarySites(v)) {
    const check = resultChecks(v, site.id).at(-1);
    if (!check) continue;
    const fix = fixesAsOf(v.d, check).find((f) => f.status !== 'verified_resolved');
    if (fix) return { fix, site, check };
  }
  return null;
}

function blockedHeadline(v: AccountView, window: readonly Change[], c: Change): HeadlineView {
  const zone = zoneOf(v);
  const { now, before } = checksOf(v, c);
  const crawled = now.coverage?.pages_crawled ?? null;
  const fix = c.fix_id ? v.d.fixes.find((f) => f.id === c.fix_id) : undefined;
  const ai = before
    ? scoreMoves(now, before, c).find((m) => m.grade === 'ai_readability')
    : undefined;
  const minutes = fix?.effort?.kind === 'minutes' ? fix.effort.minutes : null;
  const others = window.filter(
    (x) => x.id !== c.id && x.subject === 'crawler_access' && x.kind === 'opened',
  );
  const cellOf = (k: 'technical_seo' | 'ai_readability', x: Check) =>
    k === 'technical_seo' ? seoOf(x) : aiGivenOf(x);
  const gradeRow = (k: 'technical_seo' | 'ai_readability'): EvidenceRow[] => {
    const a = before ? cellOf(k, before) : null;
    const b = cellOf(k, now);
    return a && b
      ? [
          {
            label: GRADE_NAMES[k],
            value: COPY.headline.arrow(`${a.letter} ${a.score}`, `${b.letter} ${b.score}`),
            note: null,
          },
        ]
      : [];
  };
  const crawlerRow = (x: Change, note: string | null): EvidenceRow => ({
    label: x.ua!,
    value: COPY.headline.arrow(
      verdictWord(before ? crawlerOf(before, x)?.verdict : undefined),
      verdictWord(crawlerOf(now, x)?.verdict),
    ),
    note,
  });
  const added = c.cause?.diff?.added ?? [];
  return {
    situation: 'change',
    meta: checkMeta(v, now),
    title: `${c.summary}.`,
    lead: [
      COPY.headline.ruleBlocks(
        c.where,
        crawled !== null && c.pages_affected >= crawled ? null : c.pages_affected,
      ),
      ai ? COPY.headline.fell(GRADE_NAMES.ai_readability, ai.from, ai.to) : null,
      minutes !== null
        ? COPY.headline.takes(fix!.type === 'robots_txt_blocks_crawler', minutes)
        : null,
    ]
      .filter(Boolean)
      .join(' '),
    actions: [
      ...(fix
        ? [
            {
              label: COPY.changes.openFix(fixName(fix.number)),
              href: auditHrefs(now.id).fix(fix.id),
              primary: true,
            },
          ]
        : []),
      {
        label: COPY.changes.openChange,
        href: changeHref(v.userId, c),
        primary: !fix,
      },
    ],
    evidence: before
      ? {
          title: COPY.headline.arrow(
            dayDate(before.finished_at!, zone),
            dayDate(now.finished_at!, zone),
          ),
          rows: [
            crawlerRow(
              c,
              c.cause?.changed_at && added.length
                ? COPY.headline.addedTo(
                    c.where,
                    `${dayDate(c.cause.changed_at, zone)} ${hourMinute(c.cause.changed_at, zone)}`,
                    added,
                  )
                : null,
            ),
            ...gradeRow('ai_readability'),
            ...gradeRow('technical_seo'),
            ...others.map((x) =>
              crawlerRow(
                x,
                [
                  x.cause?.changed_at === c.cause?.changed_at ? COPY.headline.sameRule : null,
                  unscored(now, x) ? COPY.headline.notScored : null,
                ]
                  .filter(Boolean)
                  .join(' ') || null,
              ),
            ),
          ],
        }
      : null,
  };
}

/**
 * A fix you marked done that a check reopened, by the rule the "A fix you marked done regresses"
 * alert uses (`regressedFixes`): the grade it had when proven (or marked done), and now.
 */
function regressedHeadline(v: AccountView, c: Change, fix: Fix, site: Site): HeadlineView {
  const zone = zoneOf(v);
  const { now, before } = checksOf(v, c);
  const r = regressedFixes(now.id, v.d.fix_events).get(fix.id)!;
  const move = before ? scoreMoves(now, before, c)[0] : undefined;
  const cell = (x: Check) =>
    move ? (move.grade === 'technical_seo' ? seoOf(x) : aiGivenOf(x)) : null;
  const verified = v.d.fix_events.find(
    (e) => e.fix_id === fix.id && e.kind === 'verified' && e.at === r.verifiedAt,
  );
  const provenCheck =
    verified?.kind === 'verified' ? v.d.checks.find((x) => x.id === verified.check_id) : undefined;
  const thenAt = r.verifiedAt ?? r.markedDoneAt;
  const thenCell = provenCheck ? cell(provenCheck) : null;
  const nowCell = cell(now);
  const graded = (g: GradeCell | null) =>
    g && move ? `${GRADE_NAMES[move.grade]} ${g.letter} ${g.score}` : COPY.headline.openAgain;
  return {
    situation: 'regressed',
    meta: checkMeta(v, now),
    title: COPY.headline.regressed(site.host),
    lead: [
      `${c.summary}.`,
      move
        ? COPY.headline.fellBack(
            GRADE_NAMES[move.grade],
            `${move.fromLetter} ${move.from}`,
            `${move.toLetter} ${move.to}`,
          )
        : null,
    ]
      .filter(Boolean)
      .join(' '),
    actions: [
      {
        label: COPY.changes.openFix(fixName(fix.number)),
        href: auditHrefs(now.id).fix(fix.id),
        primary: true,
      },
      {
        label: COPY.changes.openChange,
        href: changeHref(v.userId, c),
        primary: false,
      },
    ],
    evidence: {
      title: `${fixName(fix.number)} · ${fix.title}`,
      rows: [
        ...(thenAt
          ? [
              {
                label: (r.verifiedAt ? COPY.headline.provenOn : COPY.headline.markedDoneOn)(
                  dayDate(thenAt, zone),
                ),
                value: thenCell ? graded(thenCell) : COPY.headline.fixed,
                note: null,
              },
            ]
          : []),
        {
          label: COPY.headline.nowOn(dayDate(now.finished_at!, zone)),
          value: graded(nowCell),
          note: COPY.headline.pagesAffected(fix.affected_pages),
        },
      ],
    },
  };
}

export function provenHeadline(v: AccountView, c: Change, fix: Fix): HeadlineView {
  const zone = zoneOf(v);
  const { now, before } = checksOf(v, c);
  const proof = standingProof(v.d, fix.id, v.now)!;
  const marked = v.d.fix_events
    .filter((e) => e.fix_id === fix.id && e.kind === 'marked_done')
    .at(-1);
  const move = before ? scoreMoves(now, before, c)[0] : undefined;
  return {
    situation: 'proven',
    meta: checkMeta(v, now),
    title: COPY.headline.proven(c.summary),
    lead: [
      marked ? COPY.headline.markedOn(fixName(fix.number), dayDate(marked.at, zone)) : null,
      move
        ? COPY.headline.rose(
            GRADE_NAMES[move.grade],
            `${move.fromLetter} ${move.from}`,
            `${move.toLetter} ${move.to}`,
          )
        : null,
    ]
      .filter(Boolean)
      .join(' '),
    actions: [{ label: COPY.changes.openProof, href: proofHref(proof), primary: true }],
    evidence:
      before && move
        ? {
            title: COPY.headline.beforeAfter,
            rows: [
              {
                label: COPY.headline.before(dayDate(before.finished_at!, zone)),
                value: `${GRADE_NAMES[move.grade]} ${move.fromLetter} ${move.from}`,
                note: null,
              },
              {
                label: COPY.headline.after(dayDate(now.finished_at!, zone)),
                value: `${GRADE_NAMES[move.grade]} ${move.toLetter} ${move.to}`,
                note: null,
              },
            ],
          }
        : null,
  };
}

function quietHeadline(v: AccountView): HeadlineView {
  const zone = zoneOf(v);
  const sites = primarySites(v);
  const latest = sites
    .map((s) => resultChecks(v, s.id).at(-1))
    .filter((c): c is Check => c !== undefined)
    .sort((a, b) => instant(b.finished_at!) - instant(a.finished_at!))[0];
  const top = topOpenFix(v);
  return {
    situation: 'quiet',
    meta: latest ? checkMeta(v, latest) : longDate(v.now, zone),
    title: COPY.headline.quiet(v.d.sites.length),
    lead: [
      latest ? COPY.headline.noChangeFound(weekdayLong(latest.finished_at!, zone)) : null,
      top ? COPY.headline.topFix(fixName(top.fix.number), top.site.host, top.fix.title) : null,
    ]
      .filter(Boolean)
      .join(' '),
    actions: top
      ? [
          {
            label: COPY.changes.openFix(fixName(top.fix.number)),
            href: auditHrefs(top.check.id).fix(top.fix.id),
            primary: true,
          },
        ]
      : [],
    evidence: {
      title: COPY.headline.bySite,
      rows: [...v.d.sites]
        .sort((a, b) => instant(a.created_at) - instant(b.created_at) || a.id.localeCompare(b.id))
        .map((s) => ({ label: s.host, value: weekCell(v, s), note: null })),
    },
  };
}

/**
 * The trial's day, read from the trial's end (`trial_ends_at`): the last day is day 14, so a trial
 * with N calendar days left in the account's zone is on day 14 − N + 1. Without an end date it is
 * counted from the day the trial began as day 1. (The design's frames disagree by one: "day 1" on
 * Sat 24 Oct, "day 11" on Wed 4 Nov; this follows the first.)
 */
export function trialDay(v: AccountView): number {
  const zone = zoneOf(v);
  const ends = v.account.trial_ends_at;
  const day = ends
    ? TRIAL_DAYS - calendarDays(v.now, ends, zone) + 1
    : calendarDays(
        [...v.account.state_history].reverse().find((h) => h.state === 'pro_trial')?.since ?? v.now,
        v.now,
        zone,
      ) + 1;
  return Math.min(TRIAL_DAYS, Math.max(1, day));
}

/** No site yet, on a trial or on Pro: the design's day-one card, with what the plan includes. */
function day1Headline(v: AccountView): HeadlineView {
  const zone = zoneOf(v);
  const L = v.account.limits;
  const trial = v.account.state === 'pro_trial' && v.account.trial_ends_at;
  return {
    situation: 'day1',
    meta: trial
      ? `${longDate(v.now, zone)} · ${COPY.headline.trialDay(trialDay(v), TRIAL_DAYS)}`
      : longDate(v.now, zone),
    title: COPY.headline.firstSite,
    lead: [
      COPY.headline.firstSiteLead,
      trial ? COPY.headline.trialRuns(longDate(v.account.trial_ends_at!, zone)) : null,
    ]
      .filter(Boolean)
      .join(' '),
    actions: [{ label: COPY.addSite.submit, href: '#add-site', primary: true }],
    evidence: {
      title: trial ? COPY.headline.includesTrial : COPY.headline.includesPlan,
      rows: [
        {
          label: COPY.headline.nSites(L.sites),
          value: COPY.headline.weeklyWord,
          note: COPY.headline.sitesNote,
        },
        {
          label: COPY.headline.everyFix,
          value: COPY.headline.withSteps,
          note: COPY.headline.stepsNote,
        },
        { label: COPY.headline.proof, value: COPY.headline.perFix, note: COPY.headline.proofNote },
        {
          label: COPY.headline.seatsAndCompetitors(L.seats, L.competitors_per_site),
          value: COPY.headline.slack,
          note: null,
        },
      ],
    },
  };
}

/** The account's first result: its two grades, how many fixes, and the one ranked first. */
function doneHeadline(
  v: AccountView,
  site: Site,
  check: Check,
  next: NextChecks | undefined,
): HeadlineView {
  const seo = seoOf(check);
  const ai = aiOf(check);
  const fixes = fixesAsOf(v.d, check);
  const total = liveFixCount(v, site.id, fixes);
  const top = fixes.find((f) => f.status !== 'verified_resolved');
  const minutes = top?.effort?.kind === 'minutes' ? top.effort.minutes : null;
  const nextCheck = nextCell(v, site, next);
  return {
    situation: 'done',
    meta: checkMeta(v, check),
    title: COPY.headline.firstDone(
      [
        seo ? `${GRADE_NAMES.technical_seo} ${seo.letter}` : null,
        ai ? `${GRADE_NAMES.ai_readability} ${ai.estimated ? 'about ' : ''}${ai.letter}` : null,
      ].filter((x): x is string => x !== null),
    ),
    lead: [COPY.headline.found(total), top ? COPY.headline.rankedFirst(top.title, minutes) : null]
      .filter(Boolean)
      .join(' '),
    actions: top
      ? [
          {
            label: COPY.changes.openFix(fixName(top.number)),
            href: auditHrefs(check.id).fix(top.id),
            primary: true,
          },
        ]
      : [],
    evidence: {
      title: site.host,
      rows: [
        ...(seo
          ? [{ label: GRADE_NAMES.technical_seo, value: `${seo.letter} ${seo.score}`, note: null }]
          : []),
        ...(ai ? [{ label: GRADE_NAMES.ai_readability, value: gradeText(ai), note: null }] : []),
        {
          label: COPY.headline.fixesFound,
          value: String(total),
          note: COPY.headline.fixesNote,
        },
        ...(nextCheck ? [{ label: COPY.headline.nextCheck, value: nextCheck, note: null }] : []),
      ],
    },
  };
}

/**
 * A fix marked done whose site has a check under way that was asked for since: that check measures it
 * again. One asked for before the mark reads the site as it was, and is not the re-check. The
 * latest marked-done fix with one, and whether the check runs or is queued.
 */
function waitingHeadline(v: AccountView): HeadlineView | null {
  const zone = zoneOf(v);
  const recheckOf = (siteId: string, at: string) =>
    inHeadOrder(
      v.inFlight.filter(
        (f) => f.siteId === siteId && f.status !== 'deferred' && instant(f.queuedAt) >= instant(at),
      ),
    )[0];
  const marked = v.d.fix_events
    .filter((e) => e.kind === 'marked_done')
    .sort((a, b) => instant(b.at) - instant(a.at))
    .map((e) => ({ e, fix: v.d.fixes.find((f) => f.id === e.fix_id) }))
    .find(({ e, fix }) => fix?.status === 'marked_done' && recheckOf(fix.site_id, e.at));
  if (!marked?.fix) return null;
  const { e, fix } = marked;
  const queued = recheckOf(fix.site_id, e.at)!.status === 'queued';
  const name = fixName(fix.number);
  return {
    situation: 'waiting',
    meta: `${longDate(e.at, zone)} · ${hourMinuteZoned(e.at, zone)}`,
    title: COPY.headline.waiting(name, queued),
    lead: [
      fix.type === 'client_rendered_template'
        ? COPY.headline.rereadNoJs(fix.affected_pages, queued)
        : COPY.headline.reread(fix.affected_pages, queued),
      COPY.headline.resultBy,
    ].join(' '),
    actions: [
      {
        label: COPY.changes.openFix(name),
        href: auditHrefs(fix.last_measured_check_id).fix(fix.id),
        primary: true,
      },
    ],
    evidence: {
      title: `${name} · ${fix.title}`,
      rows: [],
      steps: [
        { label: COPY.headline.youMarked, at: hourMinute(e.at, zone), state: 'done' },
        {
          label: COPY.headline.recheckOf(fix.affected_pages),
          at: queued ? COPY.headline.nextWord : COPY.headline.nowWord,
          state: queued ? 'later' : 'now',
        },
        { label: COPY.headline.provenOrOpen, at: null, state: 'later' },
      ],
    },
  };
}

/** An invitation not yet accepted and still open: the newest, with every seat of the account. */
function seatHeadline(v: AccountView): HeadlineView | null {
  const zone = zoneOf(v);
  const t = instant(v.now);
  const mine = v.d.seats.filter((s) => s.account_id === v.account.id);
  const open = (s: (typeof mine)[number]) =>
    s.accepted_at === null && instant(s.invited_at) + INVITE_DAYS * DAY_MS > t;
  const invite = mine.filter(open).sort((a, b) => instant(b.invited_at) - instant(a.invited_at))[0];
  if (!invite) return null;
  const until = new Date(instant(invite.invited_at) + INVITE_DAYS * DAY_MS).toISOString();
  const shown = mine.filter((s) => s.accepted_at !== null || open(s));
  return {
    situation: 'seat',
    meta: `${longDate(v.now, zone)} · ${hourMinuteZoned(v.now, zone)}`,
    title: COPY.headline.invited(invite.email),
    lead: COPY.headline.inviteLink(
      INVITE_DAYS,
      `${dayDate(until, zone)}, ${hourMinute(until, zone)}`,
    ),
    actions: [{ label: COPY.headline.goSeats, href: '/seats', primary: true }],
    evidence: {
      title: COPY.headline.seatsOf(seatsInUse(v), v.account.limits.seats),
      rows: shown.map((s) => ({
        label: s.email,
        value: s.accepted_at ? SEATS_COPY.roleName[s.role] : COPY.headline.invitedWord,
        note: s.accepted_at
          ? COPY.headline.joined(dayDate(s.accepted_at, zone))
          : COPY.headline.sent(`${dayDate(s.invited_at, zone)} ${hourMinute(s.invited_at, zone)}`),
      })),
    },
  };
}

/** Every slot in use, the last filled in the past day: the slots, and the staging sites that take none. */
function siteLimitHeadline(v: AccountView, next: NextChecks | undefined): HeadlineView | null {
  const zone = zoneOf(v);
  const primary = [...primarySites(v)].sort(
    (a, b) => instant(a.created_at) - instant(b.created_at),
  );
  const limit = v.account.limits.sites;
  const newest = primary.at(-1);
  if (!newest || primary.length < limit) return null;
  if (instant(v.now) - instant(newest.created_at) > DAY_MS) return null;
  const running = new Set(v.inFlight.map((f) => f.siteId));
  const staging = v.d.sites.filter((s) => s.staging_of_site_id !== null);
  return {
    situation: 'sitelimit',
    meta: `${longDate(v.now, zone)} · ${hourMinuteZoned(v.now, zone)}`,
    title: COPY.headline.allSlots(primary.length, limit, PLAN_NAMES[v.tier]),
    lead: COPY.headline.lastAdded(newest.host, hourMinute(newest.created_at, zone)),
    actions: [],
    evidence: {
      title: COPY.headline.yourSlots(limit),
      rows: [
        ...primary.map((s) => ({
          label: s.host,
          value: scheduleLine(v, s, next),
          note:
            s.id === newest.id
              ? COPY.headline.addedAt(
                  hourMinute(s.created_at, zone),
                  running.has(s.id) && resultChecks(v, s.id).length === 0,
                )
              : null,
        })),
        ...staging.map((s) => ({
          label: s.host,
          value: COPY.headline.noSlot,
          note: COPY.headline.stagingNote,
        })),
      ],
    },
  };
}

/**
 * A site's latest check that stopped before reading every page it found: how many were read and
 * graded, and why it stopped, from the check's own record.
 */
function partialHeadline(v: AccountView): HeadlineView | null {
  for (const site of primarySites(v)) {
    const check = resultChecks(v, site.id).at(-1);
    const cov = check?.coverage;
    const stopped = cov?.stopped;
    if (!check || !cov || !stopped || cov.pages_crawled >= cov.pages_discovered) continue;
    if (!stopped.site_stopped && !stopped.time_ran_out) continue;
    const seo = seoOf(check);
    const fixes = fixesAsOf(v.d, check);
    const top = fixes.find((f) => f.status !== 'verified_resolved');
    const edge = (check.crawlers ?? []).some((c) => c.verdict === 'edge_blocks_automation');
    return {
      situation: 'partial',
      meta: checkMeta(v, check),
      title: COPY.headline.readOf(cov.pages_crawled, cov.pages_discovered, site.host),
      lead: [
        stopped.site_stopped
          ? edge
            ? COPY.headline.edgeStopped
            : COPY.headline.siteStopped
          : COPY.headline.ranOut,
        seo
          ? COPY.headline.gradedFrom(
              GRADE_NAMES.technical_seo,
              `${seo.letter} ${seo.score}`,
              cov.gradeable,
            )
          : null,
      ]
        .filter(Boolean)
        .join(' '),
      actions: top
        ? [
            {
              label: COPY.changes.openFix(fixName(top.number)),
              href: auditHrefs(check.id).fix(top.id),
              primary: true,
            },
          ]
        : [],
      evidence: {
        title: COPY.headline.whatWeRead,
        rows: [
          { label: COPY.headline.pagesFound, value: count(cov.pages_discovered), note: null },
          { label: COPY.headline.pagesRead, value: count(cov.pages_crawled), note: null },
          {
            label: COPY.headline.pagesGraded,
            value: count(cov.gradeable),
            note: COPY.headline.gradedNote,
          },
        ],
      },
    };
  }
  return null;
}

/**
 * The account's first check, still running: read from the dataset itself, since the account view
 * keeps a check only once it has finished. The steps follow the check's progress where it has one.
 */
function runningHeadline(v: AccountView, raw: AccountDataset): HeadlineView | null {
  const zone = zoneOf(v);
  const t = instant(v.now);
  for (const site of primarySites(v)) {
    const check = raw.checks.find(
      (c) =>
        c.site_id === site.id &&
        instant(c.queued_at) <= t &&
        (c.finished_at === null || instant(c.finished_at) > t) &&
        c.started_at !== null &&
        instant(c.started_at) <= t,
    );
    if (!check) continue;
    const state = (phases: readonly string[], fallback: EvidenceStep['state']) => {
      const steps = (check.progress?.steps ?? []).filter((x) => phases.includes(x.phase));
      if (!steps.length) return fallback;
      if (steps.some((x) => x.state === 'now')) return 'now';
      return steps.every((x) => x.state === 'done') ? 'done' : 'later';
    };
    const base: EvidenceStep[] = [
      { label: COPY.headline.siteAdded, at: hourMinute(site.created_at, zone), state: 'done' },
      {
        label: COPY.headline.readingPages,
        at: null,
        state: state(['robots_and_sitemap', 'homepage', 'crawl'], 'now'),
      },
      {
        label: COPY.headline.testingCrawlers,
        at: null,
        state: state(['crawler_tests', 'without_js'], 'later'),
      },
      { label: COPY.headline.grading, at: null, state: state(['grading'], 'later') },
    ];
    const steps = base.map((x) => (x.state === 'now' ? { ...x, at: COPY.headline.nowWord } : x));
    return {
      situation: 'running',
      meta: `${longDate(site.created_at, zone)} · ${hourMinuteZoned(site.created_at, zone)}`,
      title: COPY.headline.firstRunning(site.host),
      lead: COPY.headline.runningLead,
      actions: [
        { label: COPY.headline.watch, href: auditHrefs(check.id).check(check.id), primary: true },
      ],
      evidence: { title: COPY.headline.whereItIs, rows: [], steps },
    };
  }
  return null;
}

/**
 * A check postponed to a later time. One a member asked for is a re-check waiting its turn: the
 * check records when it runs, not why, so the limit is named only when this site's re-checks in the
 * past 24 hours have reached it. Any other, such as the scheduled one, nobody asked for, and it
 * counts against no limit. None while another check of the site runs or is queued: the site's page
 * says both.
 */
function deferredHeadline(
  v: AccountView,
  raw: AccountDataset,
  next: NextChecks | undefined,
): HeadlineView | null {
  const zone = zoneOf(v);
  const t = instant(v.now);
  const sites = new Map(primarySites(v).map((s) => [s.id, s]));
  const moving = new Set(v.inFlight.filter((f) => f.status !== 'deferred').map((f) => f.siteId));
  const check = raw.checks
    .filter(
      (c) =>
        c.status === 'deferred' &&
        c.deferred_until !== null &&
        sites.has(c.site_id) &&
        !moving.has(c.site_id) &&
        instant(c.queued_at) <= t &&
        instant(c.deferred_until) > t,
    )
    .sort((a, b) => instant(b.queued_at) - instant(a.queued_at))[0];
  if (!check) return null;
  const site = sites.get(check.site_id)!;
  const limit = v.gates.manualChecksPerSiteDay;
  const asked = raw.checks.filter(
    (c) =>
      c.site_id === site.id &&
      (c.trigger === 'manual' || c.trigger === 'fix_recheck') &&
      instant(c.queued_at) <= t &&
      t - instant(c.queued_at) < DAY_MS,
  ).length;
  const until = check.deferred_until!;
  const weekly = nextAt(v, site, next);
  const meta = `${longDate(check.queued_at, zone)} · ${hourMinuteZoned(check.queued_at, zone)}`;
  const openSite = {
    label: COPY.headline.openSite,
    href: action('sitePage', site.host, { id: site.id }).href,
    primary: true,
  };
  if (check.trigger !== 'manual' && check.trigger !== 'fix_recheck') {
    const row = (label: string, value: string) => ({ label, value, note: null });
    return {
      situation: 'deferred',
      meta,
      title: COPY.headline.postponed(
        check.trigger === 'scheduled' ? scheduledKind(site.schedule?.cadence ?? null) : 'check',
        site.host,
      ),
      lead: COPY.headline.runsOn(dayDateTime(until, zone)),
      actions: [openSite],
      evidence: {
        title: COPY.headline.whereItIs,
        rows: [
          row(COPY.headline.queued, hourMinuteZoned(check.queued_at, zone)),
          row(SITE_COPY.running.now, SITE_COPY.running.status.deferred),
          row(SITE_COPY.running.runsOnItsOwn, dayDateTime(until, zone)),
          ...(weekly ? [row(COPY.headline.nextScheduled, around(weekly, zone))] : []),
        ],
      },
    };
  }
  return {
    situation: 'deferred',
    meta,
    title: COPY.headline.waitsTurn(site.host),
    lead: [
      asked >= limit ? COPY.headline.atLimit(asked) : null,
      COPY.headline.startsOn(dayDateTime(until, zone)),
    ]
      .filter(Boolean)
      .join(' '),
    actions: [openSite],
    evidence: {
      title: COPY.headline.rechecksOfSite,
      rows: [
        {
          label: COPY.headline.last24h,
          value: COPY.headline.nOfLimit(asked, limit),
          note: COPY.headline.planAllows(PLAN_NAMES[v.tier], limit),
        },
        {
          label: COPY.headline.thisOne,
          value: COPY.headline.queued,
          note: COPY.headline.askedAt(hourMinute(check.queued_at, zone)),
        },
        ...(weekly
          ? [
              {
                label: COPY.headline.scheduledCheck,
                value: COPY.headline.notAffected,
                note: COPY.headline.asUsual(around(weekly, zone)),
              },
            ]
          : []),
      ],
    },
  };
}

/**
 * The newest check in the past week that withheld its AI readability letter and shows no estimate:
 * why, in the result page's own sentence, and each scored crawler's verdict in the access pill's
 * words.
 */
function aiWithheldHeadline(v: AccountView): HeadlineView | null {
  const t = instant(v.now);
  const latest = primarySites(v)
    .map((site) => ({ site, check: resultChecks(v, site.id).at(-1) }))
    .filter(
      (x): x is { site: Site; check: Check } =>
        !!x.check?.ai_readability?.withheld &&
        aiOf(x.check) === null &&
        x.check.finished_at !== null &&
        t - instant(x.check.finished_at) < 7 * DAY_MS,
    )
    .sort((a, b) => instant(b.check.finished_at!) - instant(a.check.finished_at!))[0];
  if (!latest) return null;
  const { site, check } = latest;
  const seo = seoOf(check);
  const top = fixesAsOf(v.d, check).find((f) => f.status !== 'verified_resolved');
  const scored = check.crawlers.filter((c) => c.scored);
  return {
    situation: 'aiwithheld',
    meta: checkMeta(v, check),
    title: COPY.headline.noAiLetter(site.host),
    lead: [
      aiWithheldLine(check),
      seo ? COPY.headline.seoIs(GRADE_NAMES.technical_seo, `${seo.letter} ${seo.score}`) : null,
    ]
      .filter(Boolean)
      .join(' '),
    actions: top
      ? [
          {
            label: COPY.changes.openFix(fixName(top.number)),
            href: auditHrefs(check.id).fix(top.id),
            primary: true,
          },
        ]
      : [],
    evidence: {
      title: COPY.headline.scoredCrawlers(scored.length),
      rows: scored.map((c) => ({
        label: c.ua,
        value: isAllowed(c.verdict) ? COPY.headline.allowedWord : keptOut(c.verdict, c.cause)[0],
        note: null,
      })),
    },
  };
}

function trialHeadline(v: AccountView): HeadlineView {
  const zone = zoneOf(v);
  const ends = v.account.trial_ends_at!;
  const slots = primarySites(v).length;
  return {
    situation: 'trial3',
    meta: `${longDate(v.now, zone)} · ${COPY.headline.trialDay(trialDay(v), TRIAL_DAYS)}`,
    title: COPY.headline.trialEnds(dayDate(ends, zone)),
    lead: COPY.headline.trialLead(slots),
    actions: [
      {
        label: COPY.headline.keepMonthly(formatPlanPrice('pro', 'month')),
        href: action('plan', '').href,
        primary: true,
      },
      {
        label: COPY.headline.keepYearly(formatPlanPrice('pro', 'year')),
        href: action('plan', '').href,
        primary: false,
      },
    ],
    evidence: {
      title: COPY.headline.onFree,
      rows: COPY.headline.freeRows(slots),
    },
  };
}

function payfailHeadline(v: AccountView): HeadlineView {
  const zone = zoneOf(v);
  const since =
    v.account.state_history.filter((h) => h.state === 'past_due').at(-1)?.since ?? v.now;
  const until = new Date(instant(since) + GRACE_DAYS * DAY_MS).toISOString();
  const slots = primarySites(v).length;
  return {
    situation: 'payfail',
    meta: longDate(v.now, zone),
    title: COPY.headline.payFailed(
      formatPlanPrice(
        v.tier === 'agency' ? 'agency' : 'pro',
        v.account.billing_period_months === 12 ? 'year' : 'month',
      ),
    ),
    lead: COPY.headline.payLead(
      PLAN_NAMES[v.tier === 'agency' ? 'agency' : 'pro'],
      longDate(until, zone),
    ),
    actions: [{ label: COPY.headline.manageBilling, href: PORTAL, primary: true, post: true }],
    evidence: {
      title: COPY.headline.ifNotUpdated,
      rows: COPY.headline.payRows(
        PLAN_NAMES[v.tier === 'agency' ? 'agency' : 'pro'],
        dayDate(until, zone),
        slots,
      ),
    },
  };
}

/**
 * The one situation the headline names. The design draws each alone; with several at once the
 * order is: money first (a failed payment, a trial in its last 3 days), then what a check found,
 * worst first (a proven fix regressed, a scored crawler newly blocked), then good news (a fix
 * proven), then the quiet week.
 */
function headlineView(v: AccountView, raw: AccountDataset, next?: NextChecks): HeadlineView {
  if (v.account.state === 'past_due') return payfailHeadline(v);
  if (v.account.state === 'pro_trial' && v.account.trial_ends_at) {
    const left = calendarDays(v.now, v.account.trial_ends_at, zoneOf(v));
    if (left <= TRIAL_LAST_DAYS) return trialHeadline(v);
  }
  const primary = primarySites(v);
  if (primary.length === 0) return day1Headline(v);
  const waiting = waitingHeadline(v);
  if (waiting) return waiting;
  const deferred = deferredHeadline(v, raw, next);
  if (deferred) return deferred;
  const results = primary.flatMap((s) => resultChecks(v, s.id).map((c) => ({ s, c })));
  if (results.length === 0) {
    const running = runningHeadline(v, raw);
    if (running) return running;
  }
  if (results.length === 1) return doneHeadline(v, results[0]!.s, results[0]!.c, next);
  const windows = primarySites(v).map((s) => ({ s, w: siteWindow(v, s) }));
  for (const { s, w } of windows) {
    const now = resultChecks(v, s.id).at(-1);
    if (!now) continue;
    const back = regressedFixes(now.id, v.d.fix_events);
    const c = w.find((x) => x.kind === 'opened' && x.fix_id !== null && back.has(x.fix_id));
    if (c) return regressedHeadline(v, c, v.d.fixes.find((f) => f.id === c.fix_id)!, s);
  }
  for (const { s, w } of windows) {
    const now = resultChecks(v, s.id).at(-1)!;
    const blocked = w.find(
      (c) => c.kind === 'opened' && c.subject === 'crawler_access' && !unscored(now, c),
    );
    if (blocked) return blockedHeadline(v, w, blocked);
  }
  const partial = partialHeadline(v);
  if (partial) return partial;
  const withheld = aiWithheldHeadline(v);
  if (withheld) return withheld;
  for (const { w } of windows) {
    for (const c of w.filter((x) => x.kind === 'resolved' && x.fix_id)) {
      // Not found when the account's read left the fix out (`fixesLeftOut`).
      const fix = v.d.fixes.find((f) => f.id === c.fix_id);
      if (fix && standingProof(v.d, fix.id, v.now)) return provenHeadline(v, c, fix);
    }
  }
  return siteLimitHeadline(v, next) ?? seatHeadline(v) ?? quietHeadline(v);
}

/**
 * Getting started, as the design draws it (owner, 8 Dec: no "Hide this"). Steps 1 and 2 tick from
 * the data: a site added, a first result. Nothing records a fix opened or alerts chosen, so steps 3
 * and 4 do not tick, and the card cannot leave "once all four are done". Until a record exists it
 * shows while no site has had a second check: the design's first-day frames have it, the
 * later-week frames do not. A fix the headline already opens is not offered again in step 3.
 */
function gettingStarted(v: AccountView, headline: HeadlineView): GettingStartedView | null {
  const COPY_GS = COPY.gettingStarted;
  const zone = zoneOf(v);
  const sites = [...primarySites(v)].sort((a, b) => instant(a.created_at) - instant(b.created_at));
  if (sites.some((s) => resultChecks(v, s.id).length > 1)) return null;
  const first = sites[0];
  const result = first ? resultChecks(v, first.id)[0] : undefined;
  const fixes = result ? fixesAsOf(v.d, result) : [];
  const top = fixes.find((f) => f.status !== 'verified_resolved');
  const openTop = top ? COPY.changes.openFix(fixName(top.number)) : null;
  const inHeadline = headline.actions.some((a) => a.label === openTop);
  const steps: StartStep[] = [
    {
      key: 'site',
      title: COPY_GS.addSite,
      line: first
        ? COPY_GS.added(first.host, dayDate(first.created_at, zone))
        : COPY_GS.addSiteLine,
      done: first !== undefined,
      action: first ? null : { label: COPY_GS.addSite, href: '#add-site' },
    },
    {
      key: 'result',
      title: COPY_GS.readResult,
      line: result
        ? COPY_GS.readDone(liveFixCount(v, result.site_id, fixes))
        : first
          ? COPY_GS.readSoon
          : COPY_GS.readLater,
      done: result !== undefined,
      action: null,
    },
    {
      key: 'fix',
      title: COPY_GS.openFix,
      line:
        top && result ? COPY_GS.rankedFirst(fixName(top.number), top.title) : COPY_GS.openFixLine,
      done: false,
      action:
        top && result && openTop && !inHeadline
          ? { label: openTop, href: auditHrefs(result.id).fix(top.id) }
          : null,
    },
    {
      key: 'alerts',
      title: COPY_GS.alerts,
      line: COPY_GS.alertsLine,
      done: false,
      action: { label: COPY_GS.goAlerts, href: '/alerts' },
    },
  ];
  return {
    title: COPY_GS.title,
    note: COPY_GS.done(steps.filter((x) => x.done).length),
    steps,
  };
}

/** The "This week" cell: a newly blocked scored crawler, a fix proven, or no change. */
function weekCell(v: AccountView, s: Site): string {
  return weekOf(v, s).text;
}

/** What the site's latest check found this week, and the tone its pill is drawn in. */
function weekOf(v: AccountView, s: Site): { text: string; tone: WeekTone } {
  const window = siteWindow(v, s);
  const latest = resultChecks(v, s.id).at(-1);
  const blocked = latest
    ? window.find(
        (c) => c.kind === 'opened' && c.subject === 'crawler_access' && !unscored(latest, c),
      )
    : undefined;
  if (blocked) return { text: COPY.sites.blocked(blocked.ua!), tone: 'bad' };
  const proven = window
    .filter((c) => c.kind === 'resolved' && c.fix_id)
    .map((c) => v.d.fixes.find((f) => f.id === c.fix_id))
    .find((f) => f && standingProof(v.d, f.id, v.now));
  if (proven) return { text: COPY.sites.proven(fixName(proven.number)), tone: 'ok' };
  return { text: COPY.sites.noChange, tone: 'neutral' };
}

/**
 * A site row's actions, each named with its site for a screen reader. No page lists fixes under
 * `/audit/[id]/fix`, which serves one fix at a time, so Fixes opens the site page's own table of
 * them, every fix shown.
 */
function rowActions(s: Site, latest: Check | null): ActionView[] {
  const L = COPY.sites.actions;
  const context = `for ${s.host}`;
  const audit = (label: string, href: string) => ({
    ...action('openAudit', label, { checkId: latest!.id }, { context }),
    href,
  });
  return [
    ...(latest
      ? [
          audit(L.audit, auditHrefs(latest.id).overview),
          audit(L.map, auditHrefs(latest.id).map.hubs),
          action(
            'sitePage',
            L.fixes,
            { id: s.id },
            { context, query: `?fixes=all#${SITE_FIXES_ANCHOR}` },
          ),
        ]
      : []),
    // Links, not the actions' own requests: the pages where reports and alert rules are kept.
    {
      ...action('reports', L.report, {}, { context }),
      href: `/reports?site=${encodeURIComponent(s.id)}`,
      method: 'get',
    },
    action('runCheck', L.runCheck, { id: s.id }, { context }),
    {
      ...action('alertRules', L.monitoring, { id: s.id }, { context }),
      route: '/alerts',
      href: '/alerts',
      method: 'get',
      fields: {},
    },
  ];
}

export function proDashboardView(
  d: AccountDataset,
  viewer: Viewer,
  next?: NextChecks,
  /**
   * The reader's role, as the page's own session read it: it decides the rail. Left out, the reader
   * is the viewer's seat (a preview reads as the owner), as on Reports (`ReportsSide.role`).
   */
  role?: SeatRole,
): ProDashboardView {
  const v = viewAt(d, viewer);
  const sites = [...v.d.sites].sort(
    (a, b) => instant(a.created_at) - instant(b.created_at) || a.id.localeCompare(b.id),
  );
  const headline = headlineView(v, d, next);
  return {
    shell: accountShellView(v, 'Sites', {
      role: role ?? readerRole(v) ?? 'developer',
      firstPage: true,
    }),
    headline,
    gettingStarted: gettingStarted(v, headline),
    addSite:
      addsSites(v) && primarySites(v).length < v.account.limits.sites
        ? { ...COPY.addSite, action: action('addSite', COPY.addSite.submit).href }
        : null,
    planUse: planUse(v),
    sites: {
      line: sitesLine(v, next),
      rows: sites.map((s) => {
        const c = resultChecks(v, s.id).at(-1) ?? null;
        return {
          key: s.id,
          host: s.host,
          href: action('sitePage', s.host, { id: s.id }).href,
          schedule: scheduleLine(v, s, next),
          seo: c ? seoOf(c) : null,
          ai: c ? aiOf(c) : null,
          next: nextCell(v, s, next),
          week: weekCell(v, s),
          weekTone: weekOf(v, s).tone,
          actions: rowActions(s, c),
        };
      }),
    },
    changes: changesView(v),
  };
}
