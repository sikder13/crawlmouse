/**
 * The dashboard (Final-Dashboard-Day0, Final-Dashboard) as data. One model covers both: on the first
 * run there is one audit and nothing to compare; afterwards each site's latest result is compared
 * with the one before it. Every count, date and price below is read from the viewer's records, the
 * gates or lib/billing/prices.ts (D4–D7).
 */
import {
  instant,
  type Change,
  type Check,
  type CrawlerResult,
  type Site,
  type Verdict,
} from '@crawlmouse/types/v2';
import { GATES } from '../../entitlement-v2';
import { ALL_SHOWN, isSoon, type Features } from '../features';
import { formatPlanPrice } from '../copy/plan-price';
import { TRIAL_DAYS } from '../copy/account';
import { DASHBOARD_COPY as COPY, SETUP_COPY } from '../copy/dashboard';
import { SITE_COPY } from '../copy/site';
import { fixesAsOf } from '../dataset-lookups';
import {
  calendarDays,
  daysBefore,
  dayDate,
  dayMonth,
  hourMinuteZoned,
  nextWeekly,
  zoneName,
  listOf,
  weekday,
  weekdayLong,
  weekdayTimeZoned,
} from '../format';
import { isAi, isBlocked } from '../sentences';
import { count, plural } from '../words';
import {
  PLAN_NAMES,
  firstRunNow,
  liveFixCount,
  primarySite,
  primarySites,
  addsSites,
  readerRole,
  resultChecks,
  runsSites,
  viewAt,
  type AccountDataset,
  type AccountView,
  type Viewer,
} from './account';
import {
  aiGivenOf,
  aiOf,
  bothGrades,
  checkLabels,
  crawlerOrder,
  move,
  readRuns,
  scheduleCell,
  seoOf,
  weekdayAmbiguous,
  whenAgo,
  zoneOf,
  type GradeCell,
} from './checks';
import { points, type DoorView } from './result';
import { auditHref } from './audit-hrefs';
import { placeOrder } from './free-fixes';
import { listedChanges } from './listed-changes';
import { nextCheckLine, type NextChecks } from './site';
import { titleAmong } from './fix-title';
import { GRADES, PILL, SUBJECTS, REOPENED, reopenedHere } from './segment/changes';
import { effortText } from './segment/fixes';
import {
  ACCOUNT_ACTIONS,
  SITE_SETTINGS_ANCHOR,
  action,
  emailDeveloperAction,
  type ActionKey,
  type ActionView,
} from './account-actions';
import { CAPABILITIES, type CapabilityKey } from './capabilities';
import { buyProAction, freeView, type FreeView } from './dashboard-free';
import { roleMay } from '../agency/guard';
import {
  FREE_SCHEDULE,
  accountShellView,
  isFirstRun,
  siteWindow,
  type ShellView,
  checkoutOpen,
} from './account-shell';

export {
  ACCOUNT_ACTIONS,
  ACCOUNT_NAV,
  action,
  type ActionKey,
  type ActionView,
  type RouteSpec,
} from './account-actions';
import { PROOF_LINK, proofHref, standingProof } from './fix-proof-link';
import { recheckMinutes } from '../recheck';

/** A pill's tone, as the change pills and the door pills name it. */
type PillState = DoorView['pill']['state'];

// ── The view model ──────────────────────────────────────────────────────────────────────────

export interface HeaderView {
  title: string;
  line: string;
  actions: ActionView[];
}

export interface HealthView {
  /** The mean of both grades over the sites that carry both, rounded; "—" when none does. */
  value: string;
  /** "−2 since Thu": the same mean at the primary site's previous check, over the sites graded at both. */
  delta: string | null;
  deltaTone: 'default' | 'bad';
  /** "1 site excluded: AI readability withheld", or null when every site counts (D5). */
  excluded: string | null;
  /**
   * "1 new": the sites graded now that are on a first baseline (no result at the earlier check, or
   * a new baseline since it), which the move leaves out (owner ruling 2026-11-08). Null when none is.
   */
  fresh: string | null;
  /**
   * When no site carries both grades, so `value` is "—": the mean of Technical SEO over the sites
   * that carry it, named as that, so the tile shows a true figure under its own label. Null otherwise.
   */
  seoOnly: { label: string; value: string } | null;
}

export interface CountView {
  count: number;
  /** What was counted: "crawlers blocked", "orphan pages". */
  noun: string;
  /** The verdicts behind a "blocked" noun, so the copy guard can check the word. */
  verdicts: Verdict[];
}

export interface StripView {
  title: string;
  health: HealthView;
  opened: CountView;
  resolved: CountView;
  other: { count: number; show: ActionView };
}

export interface ChangeRowView {
  key: string;
  pill: { state: PillState; label: string };
  verdicts: Verdict[];
  title: string;
  line: string;
  actions: ActionView[];
  /** A resolution whose fix stands verified: the link to its "Fixed, and proven" card (note 012). */
  proof: { label: string; href: string; context: string } | null;
}

export interface HistoryPointView {
  /** The axis label's day, one form at every check: "24 Oct" (`checkLabels`). */
  label: string;
  /** The check's time, "02:39", where two of the checks drawn share a day; else null. */
  time: string | null;
  /** The check's date in full, for the text alternative. */
  date: string;
  seo: number | null;
  ai: number | null;
}

export interface HistoryView {
  title: string;
  points: HistoryPointView[];
  /** What the chart shows, said in a sentence (its accessible name). */
  summary: string;
  /** A note beside the AI line where it is flat from the first check. */
  flatNote: string | null;
  /** A marked point where the AI grade moved at a check that blocked crawlers, and their verdicts. */
  marker: { index: number; label: string; verdicts: Verdict[] } | null;
}

export interface CrawlerByCheckView {
  ua: string;
  group: CrawlerResult['group'];
  /** The crawler's verdict at each check drawn, null where a check did not test it. */
  verdicts: (Verdict | null)[];
}

export interface CrawlerNowView {
  ua: string;
  verdict: Verdict;
  /** FACTS B2: "by robots" after a search engine's verdict. */
  qualifier: string | null;
}

export interface SinceCellView {
  opened: number;
  resolved: number;
  other: number;
  pills: { state: PillState; label: string }[];
  verdicts: Verdict[];
}

export interface SiteRowView {
  key: string;
  host: string;
  href: string;
  seo: GradeCell | null;
  ai: GradeCell | null;
  /** The AI grade is withheld at the site's latest result (I4). */
  aiWithheld: boolean;
  since: SinceCellView;
  /** The cell's words when it has no pills: "first audit · 13 fixes", "no change". */
  sinceLabel: string | null;
  schedule: string;
  lastCheck: string;
}

export interface SitesView {
  note: string;
  /**
   * The rows the note's count leaves out, said beside it: "1 staging copy holds no slot" when the
   * table lists a staging copy (F-097, owner ruling Q10). Null when every row holds a slot.
   */
  apart: string | null;
  /** Day 0 with no site: the add-site action, beside the sentence that says what it starts. */
  add: ActionView | null;
  upsell: ActionView | null;
  rows: SiteRowView[];
  foot: string | null;
}

export interface TopFixRowView {
  key: string;
  /** The fix's stored number (F-276): its name, never its order. */
  number: number;
  /** "Fix 9". */
  name: string;
  /** The row's place, 1 first, in rank order (F-276, CTO 081). */
  place: number;
  title: string;
  effort: string | null;
  effect: string;
  open: ActionView;
}

export interface TopFixesView {
  title: string;
  rows: TopFixRowView[];
  foot: string;
  run: ActionView;
}

export interface SetupItemView {
  key: string;
  label: string;
  done: boolean;
  action: ActionView | null;
}

export interface SetupView {
  title: string;
  items: SetupItemView[];
  /** "Choose the day and hour …": a link, not counted among the things left (Q8). */
  schedule: SetupItemView | null;
  foot: string | null;
}

/** A v1 audit of the viewer's own (CC-36 D5), as `app/dashboard/v2/earlier-audits.ts` reads it. */
export interface EarlierAudit {
  id: string;
  url: string;
  grade: string | null;
  completedAt: string;
}

export interface EarlierAuditsView {
  line: string;
  label: string;
  rows: { key: string; host: string; date: string; grade: string; href: string; name: string }[];
}

export interface DashboardView {
  shell: ShellView;
  /** One result per site and nothing to compare: the day-0 layout. */
  firstRun: boolean;
  header: HeaderView;
  strip: StripView | null;
  changed: ChangeRowView[];
  history: HistoryView | null;
  crawlersByCheck: CrawlerByCheckView[] | null;
  /** The legend under the by-check rows: each verdict they show, once. */
  legend: Verdict[];
  crawlersNow: CrawlerNowView[] | null;
  /** The site the two crawler panels read (the first site), named on them; null without them. */
  crawlersSite: string | null;
  /**
   * Each AI crawler blocked at the latest result of a site the crawler panels do not read, so a
   * block on any site reaches the dashboard (D-09). Empty when there is none.
   */
  blockedElsewhere: { key: string; host: string; ua: string; verdict: Verdict }[];
  /** That card's title: "on your other sites" beside the panels, "on your sites" without them. */
  blockedTitle: string;
  sites: SitesView;
  topFixes: TopFixesView | null;
  setup: SetupView | null;
  threeKinds: { lead: string; body: string; settings: ActionView } | null;
  /** `buy` is Pro bought directly, beside the trial (#498); null while paid plans are not open. */
  startPro: { title: string; body: string; start: ActionView; buy: ActionView | null } | null;
  /** The viewer's own v1 audits, in the sites card; null when they have none (CC-36 D5). */
  earlier: EarlierAuditsView | null;
  /** The Free body (dashboard-free.ts), drawn in place of the rest; null on a paid plan or a trial. */
  free: FreeView | null;
}

const HISTORY_CHECKS = 6;
/** The fixes the first-run dashboard starts with, as the locked page lists them. */
const TOP_FIXES = 3;
const RUN_BY_YOU = new Set<Check['trigger']>(['manual', 'fix_recheck']);

const latest = (v: AccountView, siteId: string) => resultChecks(v, siteId).at(-1) ?? null;
const previous = (v: AccountView, siteId: string) => resultChecks(v, siteId).at(-2) ?? null;

/**
 * The check "since" names: the primary site's previous result, or, while the primary has one
 * result, the latest previous result of any site. Null on the first run.
 */
function sinceCheck(v: AccountView): Check | null {
  const own = previous(v, primarySite(v).id);
  if (own) return own;
  // Among the sites that hold a slot: a staging copy's check never names "since" (F-097).
  return (
    primarySites(v)
      .map((s) => previous(v, s.id))
      .filter((c): c is Check => c !== null)
      .sort((a, b) => instant(b.finished_at!) - instant(a.finished_at!))[0] ?? null
  );
}

/**
 * The newest result of any site that holds a slot: a staging copy is never counted (F-097; A1's
 * rule for the header's "last check", D-05).
 */
const newestResult = (v: AccountView) =>
  primarySites(v)
    .map((s) => latest(v, s.id))
    .filter((c): c is Check => c !== null)
    .sort((a, b) => instant(b.finished_at!) - instant(a.finished_at!))[0] ?? null;

/**
 * How "since" names the earlier check: its weekday ("Thursday", "Thu"), unless a weekday could be
 * read as another check, when the earlier one is a week or more before now or falls on the same
 * weekday as the latest result; then its date ("Fri 23 Oct").
 */
/** Moved beside the other check helpers, so the site page shares it (F-302). */
export { weekdayAmbiguous };

function sinceName(
  v: AccountView,
  prev: Check,
): { weekday: string; short: string } | { date: string } {
  const zone = zoneOf(v);
  const newest = newestResult(v);
  const other = newest !== null && newest.id !== prev.id ? newest.finished_at! : null;
  return weekdayAmbiguous(prev.finished_at!, other, v.now, zone)
    ? { date: dayDate(prev.finished_at!, zone) }
    : { weekday: weekdayLong(prev.finished_at!, zone), short: weekday(prev.finished_at!, zone) };
}

/** The verdict a change's crawler had at the check that found it. */
function verdictOf(v: AccountView, c: Change): Verdict | null {
  if (!c.ua) return null;
  const check = v.d.checks.find((x) => x.id === c.check_id);
  return check?.crawlers.find((x) => x.ua === c.ua)?.verdict ?? null;
}

/** Every change is a crawler newly blocked, by robots.txt or a rule: the only case "blocked" may name. */
function allBlocked(v: AccountView, changes: readonly Change[]): boolean {
  return (
    changes.length > 0 &&
    changes.every((c) => {
      const verdict = verdictOf(v, c);
      return c.subject === 'crawler_access' && verdict !== null && isBlocked(verdict);
    })
  );
}

function countOf(v: AccountView, changes: readonly Change[]): CountView {
  const verdicts = changes.flatMap((c) => verdictOf(v, c) ?? []);
  if (!changes.length) return { count: 0, noun: '', verdicts };
  // One crawler per change, so the count is a count of crawlers only when every one is blocked.
  if (allBlocked(v, changes)) {
    return {
      count: changes.length,
      noun: plural(changes.length, 'crawler blocked', 'crawlers blocked'),
      verdicts,
    };
  }
  const subjects = [...new Set(changes.map((c) => SUBJECTS[c.subject]))];
  return {
    count: changes.length,
    noun: `${plural(changes.length, 'change', 'changes')}: ${listOf(subjects)}`,
    verdicts,
  };
}

function since(v: AccountView, site: Site): SinceCellView {
  const w = siteWindow(v, site);
  const opened = w.filter((c) => c.kind === 'opened');
  const resolved = w.filter((c) => c.kind === 'resolved');
  const pills: SinceCellView['pills'] = [];
  if (opened.length) {
    pills.push({
      state: PILL.opened,
      label: `${opened.length} ${allBlocked(v, opened) ? 'blocked' : 'opened'}`,
    });
  }
  if (resolved.length) pills.push({ state: PILL.resolved, label: `${resolved.length} resolved` });
  return {
    opened: opened.length,
    resolved: resolved.length,
    other: w.length - opened.length - resolved.length,
    pills,
    verdicts: opened.flatMap((c) => verdictOf(v, c) ?? []),
  };
}

function sinceLabel(v: AccountView, site: Site, cell: SinceCellView): string | null {
  if (cell.pills.length) return null;
  const results = resultChecks(v, site.id);
  if (!results.length) return 'no result yet';
  if (results.length === 1) {
    const n = liveFixCount(v, site.id, fixesAsOf(v.d, results[0]!));
    return `first audit · ${count(n)} ${plural(n, 'fix', 'fixes')}`;
  }
  return cell.other
    ? `${cell.other} other ${plural(cell.other, 'change', 'changes')}`
    : 'no change';
}

/** "Fri 06:01", with what has happened since: "· check queued", "· last check failed". */
function lastCheck(v: AccountView, site: Site): string {
  const result = latest(v, site.id);
  const zone = zoneOf(v);
  const ended = v.d.checks
    .filter((c) => c.site_id === site.id)
    .sort((a, b) => instant(a.finished_at!) - instant(b.finished_at!))
    .at(-1);
  const parts = [result ? weekdayTimeZoned(result.finished_at!, zone) : '—'];
  // A check that stopped short is said to be partial, beside its time (D-07); its cause is not
  // named here, because the record does not hold one.
  if (result?.status === 'partial') parts.push('partial');
  if (ended && ended !== result && ended.status === 'failed') parts.push('latest check failed');
  for (const f of v.inFlight.filter((x) => x.siteId === site.id))
    parts.push(SITE_COPY.underWay[f.status]);
  return parts.join(' · ');
}

/** Each site's both-grades values at a moment, and why the others were left out (D5). */
function healthAt(v: AccountView) {
  const values = new Map<string, [number, number]>();
  const left: Record<string, number> = {};
  const leave = (why: string) => (left[why] = (left[why] ?? 0) + 1);
  // Over the sites that hold a slot, as the header counts them: a staging copy is neither averaged
  // nor counted as left out (F-097, A1's rule).
  for (const s of primarySites(v)) {
    const c = latest(v, s.id);
    if (!c) leave('no finished check yet');
    else if (c.ai_readability?.withheld && !aiOf(c)) leave('AI readability withheld');
    else if (!bothGrades(c)) leave('Technical SEO not graded');
    else values.set(s.id, [seoOf(c)!.score, aiOf(c)!.score]);
  }
  return { values, left };
}

const meanOf = (pairs: Iterable<[number, number]>) => {
  const all = [...pairs].flat();
  return all.length ? Math.round(all.reduce((a, b) => a + b, 0) / all.length) : null;
};

/**
 * The health move compares like with like: the mean of the sites graded at both moments, then and
 * now. A site graded at only one of them is left out of both means, and so is a site on a first
 * baseline (`fresh`), whose earlier result does not compare with its latest (owner ruling 2026-11-08).
 */
export function moveOver(
  then: ReadonlyMap<string, [number, number]>,
  now: ReadonlyMap<string, [number, number]>,
  fresh: ReadonlySet<string> = new Set(),
) {
  const both = [...now.keys()].filter((id) => then.has(id) && !fresh.has(id));
  return {
    both,
    a: meanOf(both.map((id) => then.get(id)!)),
    b: meanOf(both.map((id) => now.get(id)!)),
  };
}

/**
 * The sites graded now that are on a first baseline at `at`: no result yet when `then` was read,
 * or a `baseline` change recorded after it (the grading changed, and earlier results are not
 * compared). Read from the records, so the "N new" beside the move is counted, never typed.
 */
export function firstBaselines(
  v: AccountView,
  then: AccountView,
  graded: Iterable<string>,
  at: number,
): Set<string> {
  const out = new Set<string>();
  for (const id of graded) {
    const rebased = v.d.changes.some(
      (c) => c.site_id === id && c.kind === 'baseline' && instant(c.detected_at) > at,
    );
    if (latest(then, id) === null || rebased) out.add(id);
  }
  return out;
}

function health(d: AccountDataset, viewer: Viewer, v: AccountView): HealthView {
  const now = healthAt(v);
  const value = meanOf(now.values.values());
  // withheld first: it is the reason D5 names
  const reasons = Object.entries(now.left).sort(([a], [b]) =>
    a === 'AI readability withheld' ? -1 : b === 'AI readability withheld' ? 1 : a.localeCompare(b),
  );
  const excluded = reasons.length
    ? reasons.map(([why, n]) => `${n} ${plural(n, 'site', 'sites')} excluded: ${why}`).join('; ')
    : null;

  const prev = sinceCheck(v);
  let delta: string | null = null;
  let deltaTone: HealthView['deltaTone'] = 'default';
  let fresh: string | null = null;
  if (prev && value !== null) {
    // The account may have begun after that check finished (its first audit runs before sign-up):
    // read the sites as they stood then, from the moment the account can be read at all.
    const at = Math.max(instant(prev.finished_at!), instant(firstRunNow(d, viewer)));
    const vThen = viewAt(d, { ...viewer, now: new Date(at).toISOString() });
    const then = healthAt(vThen);
    const newOnes = firstBaselines(v, vThen, now.values.keys(), at);
    const { both, a, b } = moveOver(then.values, now.values, newOnes);
    if (a !== null && b !== null) {
      // Sites left out for another reason than a first baseline (graded then, withheld now) are
      // said with the count the move is taken over.
      const over =
        both.length === now.values.size - newOnes.size
          ? ''
          : `, over the ${both.length} ${plural(both.length, 'site', 'sites')} graded at both`;
      const name = sinceName(v, prev);
      delta = `${move(a, b)} since ${'weekday' in name ? name.short : name.date}${over}`;
      deltaTone = b < a ? 'bad' : 'default';
      fresh = newOnes.size ? `${newOnes.size} new` : null;
    }
  }
  // No site carries both grades: the tile shows the Technical SEO mean, labelled as that (D-10).
  // Over the sites that hold a slot, as the header counts them: a staging copy is not averaged in.
  const seoScores = primarySites(v).flatMap((s) => {
    const c = latest(v, s.id);
    const seo = c ? seoOf(c) : null;
    return seo ? [seo.score] : [];
  });
  const seoOnly =
    value === null && seoScores.length
      ? {
          label: COPY.healthSeoOnly(seoScores.length),
          value: String(Math.round(seoScores.reduce((a, b) => a + b, 0) / seoScores.length)),
        }
      : null;
  // Beside a Technical SEO mean, "N sites excluded" would read as left out of that mean: each reason
  // is said on its own terms instead, withheld first ("AI readability withheld on 3 sites; no
  // finished check yet on 1 site").
  const onTerms = reasons
    .map(([why, n]) =>
      why === 'AI readability withheld' ? COPY.withheldOn(n) : COPY.reasonOn(why, n),
    )
    .join('; ');
  return {
    value: value === null ? '—' : String(value),
    delta,
    deltaTone,
    excluded: seoOnly && reasons.length ? onTerms : excluded,
    fresh,
    seoOnly,
  };
}

/** The grade moves recorded at a check, as "AI readability D → F" (FACTS row 98, Q12). */
function gradeMoves(v: AccountView, checkId: string): string[] {
  return listedChanges(v.d.changes)
    .filter((c) => c.check_id === checkId && c.subject === 'grade')
    .flatMap((c) => c.grade_deltas)
    .map((g) => `${GRADES[g.grade]} ${g.from_grade} → ${g.to_grade}`);
}

function changeRow(v: AccountView, site: Site, c: Change): ChangeRowView {
  const zone = zoneOf(v);
  const verdict = verdictOf(v, c);
  const blocked = allBlocked(v, [c]);
  const fix = c.fix_id ? v.d.fixes.find((f) => f.id === c.fix_id) : undefined;
  const parts =
    c.kind === 'resolved'
      ? [
          weekdayTimeZoned(c.detected_at, zone),
          ...c.grade_deltas.map((g) => `${GRADES[g.grade]} ${g.from_grade} → ${g.to_grade}`),
          fix && v.d.fix_events.some((e) => e.fix_id === fix.id && e.kind === 'marked_done')
            ? 'from your fix list'
            : null,
        ]
      : [
          `Detected ${weekdayTimeZoned(c.detected_at, zone)}`,
          c.cause?.changed_at
            ? `${c.where} changed ${weekdayTimeZoned(c.cause.changed_at, zone)}`
            : null,
          `${count(c.pages_affected)} ${plural(c.pages_affected, 'page', 'pages')}`,
          ...gradeMoves(v, c.check_id).map((m) => `this check: ${m}`),
          c.notified?.channels.includes('slack')
            ? `sent to Slack${c.notified.slack_channel ? ` ${c.notified.slack_channel}` : ''}`
            : c.notified
              ? 'sent by email'
              : null,
        ];
  const openFix = fix && fix.status !== 'verified_resolved';
  // A resolution whose fix stands verified links to its "Fixed, and proven" card (note 012).
  const proof = c.kind === 'resolved' && fix ? standingProof(v.d, fix.id, v.now) : null;
  return {
    key: c.id,
    // A fix that came back reads "reopened" before any other word, by its record (F-296), as on
    // /changes.
    pill: {
      state: PILL[c.kind],
      label: reopenedHere(c, v.d.fix_events) ? REOPENED : blocked ? 'blocked' : c.kind,
    },
    verdicts: verdict ? [verdict] : [],
    title: c.summary,
    proof: proof
      ? { label: PROOF_LINK, href: proofHref(proof), context: `for: ${c.summary}` }
      : null,
    line: parts.filter(Boolean).join(' · '),
    actions: [
      action(
        'changeLog',
        'Diff',
        {},
        {
          query: `?site=${site.id}&change=${c.id}`,
          context: `for: ${c.summary}`,
        },
      ),
      ...(openFix
        ? [
            action(
              'copyFix',
              'Copy fix',
              { id: fix.id },
              { context: `for: ${c.summary}`, copy: true },
            ),
            emailDeveloperAction(fix.id, 'Email to my developer', `about: ${c.summary}`),
          ]
        : []),
    ],
  };
}

function history(v: AccountView, site: Site): HistoryView | null {
  const all = resultChecks(v, site.id);
  if (all.length < 2) return null;
  const zone = zoneOf(v);
  const shown = all.slice(-HISTORY_CHECKS);
  // One form at every check ("24 Oct"), and each check's time where two share a day in the
  // account's zone (`checkLabels`, D-25).
  const labels = checkLabels(shown, zone);
  const points = shown.map((c, i) => ({
    label: labels[i]!.date,
    time: labels[i]!.time,
    date: labels[i]!.time
      ? `${dayDate(c.finished_at!, zone)} ${labels[i]!.time}`
      : dayDate(c.finished_at!, zone),
    seo: seoOf(c)?.score ?? null,
    // The scores the checks gave: an estimate among them would read as a move of the site.
    ai: aiGivenOf(c)?.score ?? null,
  }));
  const byYou = all.filter((c) => RUN_BY_YOU.has(c.trigger)).length;
  const say = (xs: (number | null)[]) =>
    readRuns(xs.map((x) => (x === null ? 'not graded' : String(x))));
  const ai = points.map((p) => p.ai);
  const flat = ai.findIndex((x) => x !== ai[0]);
  const flatRun = flat === -1 ? ai.length : flat;
  // the first point where the AI grade moves, at a check that newly blocked crawlers
  const markAt = flat === -1 ? -1 : flat;
  const blockedThere =
    markAt >= 0
      ? v.d.changes.filter(
          (c) => c.check_id === shown[markAt]!.id && c.kind === 'opened' && allBlocked(v, [c]),
        )
      : [];
  return {
    title: `${site.host} · ${all.length} checks since ${dayMonth(all[0]!.finished_at!, zone)}${
      byYou ? `, ${byYou} of them run by you` : ''
    }`,
    points,
    summary: `Technical SEO ${say(points.map((p) => p.seo))}; AI readability ${say(ai)}`,
    flatNote:
      flatRun >= 2 && ai[0] !== null ? `AI readability · ${ai[0]} since the first audit` : null,
    marker: blockedThere.length
      ? {
          index: markAt,
          label: `${listOf(blockedThere.map((c) => c.ua!))} blocked · ${ai[markAt]}`,
          verdicts: blockedThere.flatMap((c) => verdictOf(v, c) ?? []),
        }
      : null,
  };
}

function crawlersByCheck(v: AccountView, site: Site): CrawlerByCheckView[] | null {
  const shown = resultChecks(v, site.id).slice(-HISTORY_CHECKS);
  const last = shown.at(-1);
  if (!last || shown.length < 2) return null;
  return crawlerOrder(last)
    .filter(isAi)
    .map((r) => ({
      ua: r.ua,
      group: r.group,
      verdicts: shown.map((c) => c.crawlers.find((x) => x.ua === r.ua)?.verdict ?? null),
    }));
}

/**
 * Whether the dashboard may offer a set-up item (D-16): its capability is built and not hidden by
 * the Goal 1 switch, and the page its control opens exists. An item with no capability row is not
 * built. A done item is shown whatever its control, since it offers none.
 */
function offered(
  capability: CapabilityKey | null,
  control: ActionKey,
  done: boolean,
  features: Features,
): boolean {
  if (capability === null) return false;
  const c = CAPABILITIES[capability];
  if (c.status !== 'built') return false;
  const risks = c.risk === undefined ? [] : typeof c.risk === 'string' ? [c.risk] : c.risk;
  // A feature marked coming is not offered: its control would lead to one that is disabled. A done
  // item stays, since it offers none.
  if (risks.some((r) => !features[r] || (!done && isSoon(features, r)))) return false;
  // Every account action has its page today (#167 served Integrations); the check stays so a route
  // marked 'later' again is not offered.
  const owner: string = ACCOUNT_ACTIONS[control].owner;
  return done || owner !== 'later';
}

/**
 * The site the set-up card is about: the first site, or, while its first check has no result, the
 * oldest other one whose page already has its settings.
 */
function siteToSetUp(v: AccountView): Site {
  const first = primarySite(v);
  if (resultChecks(v, first.id).length) return first;
  return (
    primarySites(v)
      .filter((s) => resultChecks(v, s.id).length)
      .sort(
        (a, b) => instant(a.created_at) - instant(b.created_at) || a.id.localeCompare(b.id),
      )[0] ?? first
  );
}

function setup(
  v: AccountView,
  site: Site,
  firstRun: boolean,
  trial: boolean,
  next: NextChecks | undefined,
  features: Features,
): SetupView | null {
  const g = v.gates;
  if (v.tier === 'free') return null;
  const connected = (...kinds: string[]) =>
    v.account.integrations.some((i) => kinds.includes(i.kind) && i.connected);
  const competitors = v.account.limits.competitors_per_site;
  const items: SetupItemView[] = [];
  // Two rows can share a control's label ("Connect", "Add"), and the table has no row header, so
  // each control is named for its row's subject, taken from the row's own words.
  const item = (
    key: string,
    done: boolean,
    subject: string,
    todo: string,
    doneLabel: string,
    act: ActionView | null,
    capability: CapabilityKey | null,
    control: ActionKey,
  ) => {
    if (!todo.includes(subject)) {
      throw new Error(`set-up item ${key}: its row does not name its subject "${subject}"`);
    }
    if (!offered(capability, control, done, features)) return;
    items.push({
      key,
      label: done ? doneLabel : todo,
      done,
      action: done || act === null ? null : { ...act, context: `for ${subject}` },
    });
  };
  // Only a site page with a result draws the settings card. Before that the link would open a page
  // with no settings on it, so the row says what is left and offers no control.
  const settings = (label: string) =>
    resultChecks(v, site.id).length
      ? action('sitePage', label, { id: site.id }, { query: `#${SITE_SETTINGS_ANCHOR}` })
      : null;
  if (g.slack) {
    item(
      'slack',
      connected('slack'),
      SETUP_COPY.slack.subject,
      SETUP_COPY.slack.todo,
      SETUP_COPY.slack.done,
      // Integrations is a 404 for a role that may not edit the account's alerts.
      roleMay(readerRole(v) ?? 'developer', 'edit_account_alerts')
        ? action('integrations', 'Connect')
        : null,
      'slack_alerts',
      'integrations',
    );
  }
  if (g.competitorsPerSite > 0) {
    const n = site.competitor_hosts.length;
    item(
      'competitor',
      n > 0,
      SETUP_COPY.competitor.subject(competitors),
      SETUP_COPY.competitor.todo(competitors),
      SETUP_COPY.competitor.done(n),
      // The site page's edit form is for a seat that runs sites; another reader gets no control.
      runsSites(v) ? settings('Add') : null,
      'competitors',
      'sitePage',
    );
  }
  if (g.stagingAndDeployHooks) {
    // Done once a deploy check has a result, not when a staging URL is merely saved, nor while a
    // deploy check waits or after one failed (F-097).
    const done = v.d.sites
      .filter((s) => s.staging_of_site_id === site.id)
      .some((s) => resultChecks(v, s.id).some((c) => c.trigger === 'deploy'));
    item(
      'staging',
      done,
      SETUP_COPY.staging.subject,
      SETUP_COPY.staging.todo,
      SETUP_COPY.staging.done,
      settings('Add'),
      'staging',
      'sitePage',
    );
  }
  const left = items.filter((i) => !i.done).length;
  const sch = site.schedule;
  // The scheduler's own time where it holds one, as the site page and the next-check line say it.
  const nextAt = next?.get(site.id) ?? null;
  const time = nextAt
    ? hourMinuteZoned(nextAt, zoneOf(v))
    : `${String(sch?.hour_local).padStart(2, '0')}:00 ${zoneName(
        // The zone at the next such hour, as the header's next check names it.
        sch?.iso_weekday && sch.hour_local !== null
          ? nextWeekly(
              { iso_weekday: sch.iso_weekday, hour_local: sch.hour_local },
              v.now,
              zoneOf(v),
            )
          : v.now,
        zoneOf(v),
      )}`;
  const schedule =
    !firstRun && sch?.cadence === 'weekly'
      ? {
          key: 'schedule',
          label: SETUP_COPY.schedule(
            site.host,
            `${['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][sch.iso_weekday!]} around ${time}`,
          ),
          done: false,
          action: settings('Set the day'),
        }
      : null;
  // Nothing offered and no schedule to set: no card.
  if (!items.length && !schedule) return null;
  return {
    // A title claims only what the card lists: no row, the schedule's own title; every row done,
    // "Everything is set up"; otherwise the rows left, or the trial's offer (M1, F-269).
    title: !items.length
      ? COPY.setupScheduleTitle
      : left === 0
        ? COPY.setupLeftTitle(0)
        : firstRun && trial
          ? COPY.setupTrialTitle
          : COPY.setupLeftTitle(left),
    items,
    schedule,
    foot:
      firstRun && trial && items.length
        ? COPY.setupTrialFoot(items.length, checkoutOpen(), site.paused)
        : null,
  };
}

/**
 * The add-site action: the slots left, or the plans when none is. None for a reader whose seat
 * cannot add (not the owner or a manager, or scoped to some clients: questions.md Q12).
 */
function addSiteAction(v: AccountView, primaryAction = false): ActionView[] {
  if (!addsSites(v)) return [];
  const slots = primarySites(v).length;
  const limit = v.account.limits.sites;
  const label = `Add a site · ${slots} of ${limit} on ${PLAN_NAMES[v.tier]}`;
  return [
    slots >= limit
      ? action('pricing', label, {}, { context: '(see the plans with more sites)' })
      : action(
          'addSite',
          label,
          {},
          {
            primary: primaryAction,
            inputs: [
              { kind: 'text', name: 'url', type: 'text', ...COPY.siteField, required: true },
            ],
          },
        ),
  ];
}

/** Competitors as a plan's offer names them: the count, or 0 while not built or hidden (D-16). */
function competitorsOffered(n: number, features: Features): number {
  const c = CAPABILITIES.competitors;
  const risks = c.risk === undefined ? [] : typeof c.risk === 'string' ? [c.risk] : c.risk;
  return c.status === 'built' && risks.every((r) => features[r]) ? n : 0;
}

/** The one-time offer of a Pro trial: a Free account that never had a trial (H5). */
function startPro(v: AccountView, features: Features): DashboardView['startPro'] {
  // Owner only: the route refuses any other seat.
  return readerRole(v) === 'owner' &&
    v.account.state === 'free' &&
    !v.account.state_history.some((h) => h.state.endsWith('_trial'))
    ? {
        title: COPY.startProHeading,
        body: COPY.startProBody(
          TRIAL_DAYS,
          competitorsOffered(GATES.pro.competitorsPerSite, features),
          GATES.pro.sites,
          offered('slack_alerts', 'integrations', false, features),
        ),
        start: action(
          'startTrial',
          COPY.startProTitle(TRIAL_DAYS),
          {},
          {
            fields: { accountId: v.account.id },
          },
        ),
        buy: buyProAction(v),
      }
    : null;
}

/**
 * Day 0 before any site: the header asks for one, and nothing else is measured yet. A reader whose
 * seat cannot add a site is told who can instead.
 */
/** "13 Jun 2026", in the account's zone: an earlier audit may be from another year. */
function dayMonthYear(ts: string, zone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: zone,
  }).format(new Date(ts));
}

/** The address as stored when it does not parse, rather than a dropped row. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** The earlier-audits line, in the order the reader gave; null with none to show. */
function earlierView(audits: readonly EarlierAudit[], zone: string): EarlierAuditsView | null {
  if (audits.length === 0) return null;
  return {
    line: COPY.earlierLine,
    label: COPY.earlierListLabel,
    rows: audits.map((a) => {
      const host = hostOf(a.url);
      const date = dayMonthYear(a.completedAt, zone);
      const grade = COPY.earlierGrade(a.grade);
      return {
        key: a.id,
        host,
        date,
        grade,
        href: auditHref(a.id),
        name: COPY.earlierLinkName(host, date, grade),
      };
    }),
  };
}

function noSiteView(
  v: AccountView,
  earlier: EarlierAuditsView | null,
  features: Features,
): DashboardView {
  const zone = zoneOf(v);
  const adds = addsSites(v);
  const trial = v.account.state === 'pro_trial' || v.account.state === 'agency_trial';
  return {
    shell: accountShellView(v, 'Sites', { role: readerRole(v) ?? 'developer', firstPage: true }),
    firstRun: true,
    header: {
      title: adds ? COPY.noSiteTitle : COPY.noSiteSeatTitle,
      line: [
        dayDate(v.now, zone),
        '0 sites',
        trial ? `trial ends ${dayDate(v.account.trial_ends_at!, zone)}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      // The action sits in the sites card, beside the sentence that says what adding a site starts.
      actions: [],
    },
    strip: null,
    changed: [],
    history: null,
    crawlersByCheck: null,
    legend: [],
    crawlersNow: null,
    crawlersSite: null,
    blockedElsewhere: [],
    blockedTitle: COPY.blockedElsewhereTitle(false),
    sites: {
      note: `0 of ${v.account.limits.sites} on ${PLAN_NAMES[v.tier]}`,
      apart: null,
      add: addSiteAction(v, true)[0] ?? null,
      upsell: null,
      rows: [],
      foot: !adds
        ? COPY.noSiteSeatNote
        : trial
          ? `${COPY.noSiteTrial(
              PLAN_NAMES[v.tier],
              dayDate(v.account.trial_ends_at!, zone),
              GATES[v.tier].schedule,
              competitorsOffered(v.account.limits.competitors_per_site, features),
              v.account.limits.sites,
              !v.cardOnFile && v.account.renews_at === null,
              // Slack is named only where the set-up card would offer it (M5, D-16): connected counts.
              offered(
                'slack_alerts',
                'integrations',
                v.account.integrations.some((i) => i.kind === 'slack' && i.connected),
                features,
              ),
            )} ${COPY.noSiteNote}`
          : COPY.noSiteNote,
    },
    topFixes: null,
    setup: null,
    threeKinds: null,
    startPro: startPro(v, features),
    earlier,
    free: null,
  };
}

/**
 * `next` is each site's `sites.next_check_at` as the live page reads it (`NextChecks`); a preview
 * passes none and the header keeps its weekly stand-in (`nextCheckLine`). `earlier` is the viewer's
 * own v1 audits (`readEarlierAudits`), none by default.
 */
/**
 * The page a refused trial comes back to says why (F-104), so it does not offer the same trial beside
 * that sentence. The refusal is the trial ledger's and is not stored on the account, so a later visit
 * shows the offer again.
 */
export function withoutTrialOffer(
  view: DashboardView,
  query: Readonly<Record<string, string | string[] | undefined>>,
): DashboardView {
  return query.notice === 'refused' ? { ...view, startPro: null } : view;
}

/**
 * The account's next check, for the header (D-04): the soonest of its primary sites' scheduled
 * checks, each as `nextCheckLine` names it, so a paused site, a staging copy and, on Free, a site
 * after the first are passed over. Without the scheduler's column (a preview), the first site's
 * weekly stand-in, as before.
 */
function accountNextCheck(
  v: AccountView,
  next: NextChecks | undefined,
  dayDateOf: (ts: string) => string,
): string | null {
  if (next === undefined) return nextCheckLine(primarySite(v), v, next, dayDateOf);
  const soonest = primarySites(v)
    .filter((s) => nextCheckLine(s, v, next, dayDateOf) !== null)
    .map((s) => ({ s, at: instant(next.get(s.id)!) }))
    .sort((a, b) => a.at - b.at || a.s.id.localeCompare(b.s.id))[0];
  return soonest ? nextCheckLine(soonest.s, v, next, dayDateOf) : null;
}

export function dashboardView(
  d: AccountDataset,
  viewer: Viewer,
  next?: NextChecks,
  earlier: readonly EarlierAudit[] = [],
  /** The Goal 1 switch's record, from the server entry (`shownFeatures()`); nothing hidden by default. */
  features: Features = ALL_SHOWN,
): DashboardView {
  const v = viewAt(d, viewer);
  const zone = zoneOf(v);
  const earlierLine = earlierView(earlier, zone);
  if (primarySites(v).length === 0) return noSiteView(v, earlierLine, features);
  const primary = primarySite(v);
  const result = latest(v, primary.id);
  const firstRun = isFirstRun(v);
  const trial = v.account.state === 'pro_trial' || v.account.state === 'agency_trial';
  const slots = primarySites(v).length;
  const limit = v.account.limits.sites;
  const plan = PLAN_NAMES[v.tier];
  // A paused site is kept and holds its slot, but is not checked: after a trial ends, every site
  // over Free's limit is paused (F-234, F-235).
  const checked = primarySites(v).filter((s) => !s.paused);
  const paused = slots - checked.length;
  /** The site whose schedule the first-run note names: the first site, or one still checked. */
  const scheduled = primary.paused ? checked[0] : primary;
  const slotsNote =
    paused === 0
      ? `${slots} of ${limit} on ${plan}`
      : slots <= limit
        ? COPY.sitesWithPaused(slots, limit, plan, paused)
        : COPY.sitesOverLimit(checked.length, slots, plan, limit);

  const changed = firstRun
    ? []
    : v.d.sites.flatMap((s) =>
        siteWindow(v, s)
          .filter((c) => c.kind === 'opened' || c.kind === 'resolved')
          .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'opened' ? -1 : 1))
          .map((c) => changeRow(v, s, c)),
      );

  // In place order, as the site table numbers them (F-276).
  const fixes = result
    ? placeOrder(v.d, result, v.gates.fixesVisible === 'all' ? 'pro' : 'free')
    : [];
  const fixTotal = liveFixCount(v, primary.id, fixes);
  const first = fixes[0];
  const nextAt = accountNextCheck(v, next, (ts) => dayDate(ts, zone));
  // The live column's time is the scheduler's, whatever the saved cadence (on Free the first site
  // runs monthly, Q4), so it is named without one; the preview's stand-in is weekly by construction.
  const nextText = nextAt ? `${next ? 'next check' : 'next weekly check'} ${nextAt}` : null;
  const trialEnds = trial ? `trial ends ${dayDate(v.account.trial_ends_at!, zone)}` : null;
  const flight = v.inFlight
    .filter((f) => f.siteId === primary.id)
    .map((f) => SITE_COPY.underWay[f.status]);
  // The sites that hold a slot: a staging copy is not a sixth site (F-097).
  const slotsHeld = primarySites(v).length;
  // The rows the table lists that hold no slot, counted from the same records as the slots.
  const staging = v.d.sites.filter((s) => s.staging_of_site_id !== null);
  const sitesWord = `${slotsHeld} ${plural(slotsHeld, 'site', 'sites')}`;
  const prev = sinceCheck(v);

  const addSite = addSiteAction(v);
  const openAudit = (label: string, primaryAction = false) =>
    action('openAudit', label, { checkId: result!.id }, { primary: primaryAction });
  const runCheck = (primaryAction: boolean) =>
    action('runCheck', 'Run a check now', { id: primary.id }, { primary: primaryAction });

  const header: HeaderView = firstRun
    ? {
        title: checked.length ? COPY.kept(checked.map((s) => s.host)) : COPY.allPaused,
        line: [
          dayDate(v.now, zone),
          sitesWord,
          // The newest result of any primary site, with its day when not today (M3, D-05), and
          // its zone named (D-17, through whenAgo).
          newestResult(v) ? `audited ${whenAgo(newestResult(v)!.finished_at!, v)}` : null,
          ...flight,
          nextText,
          trialEnds,
        ]
          .filter(Boolean)
          .join(' · '),
        actions: first
          ? [
              ...addSite,
              openAudit('Open the audit'),
              action(
                'packet',
                `Start with the first fix · Fix ${first.number}${effortText(first) ? ` · ${effortText(first)}` : ''}`,
                { checkId: result!.id, fixId: first.id },
                { primary: true },
              ),
            ]
          : result
            ? [...addSite, openAudit('Open the audit', true)]
            : addSite,
      }
    : {
        title: COPY.since(sinceName(v, prev!)),
        line: [
          dayDate(v.now, zone),
          sitesWord,
          // The newest result of any site, not the first site's (D-05).
          `last check ${whenAgo(newestResult(v)!.finished_at!, v)}`,
          ...flight,
          nextText,
          trialEnds,
        ]
          .filter(Boolean)
          .join(' · '),
        actions: [...addSite, runCheck(true)],
      };

  const rows = v.d.sites.map((s): SiteRowView => {
    const c = latest(v, s.id);
    const cell = since(v, s);
    return {
      key: s.id,
      host: s.host,
      href: action('sitePage', s.host, { id: s.id }).href,
      seo: c ? seoOf(c) : null,
      ai: c ? aiOf(c) : null,
      aiWithheld: c?.ai_readability?.withheld === true && aiOf(c) === null,
      since: cell,
      sinceLabel: sinceLabel(v, s, cell),
      schedule: scheduleCell(s),
      lastCheck: lastCheck(v, s),
    };
  });

  const window = v.d.sites.flatMap((s) => siteWindow(v, s));
  const strip: StripView | null = firstRun
    ? null
    : {
        title: COPY.since(sinceName(v, prev!)),
        health: health(d, viewer, v),
        opened: countOf(
          v,
          window.filter((c) => c.kind === 'opened'),
        ),
        resolved: countOf(
          v,
          window.filter((c) => c.kind === 'resolved'),
        ),
        other: {
          count: window.filter((c) => c.kind !== 'opened' && c.kind !== 'resolved').length,
          show: action('changeLog', 'Show', {}, { context: 'the other changes' }),
        },
      };

  const now = result && !firstRun ? crawlerOrder(result) : null;
  const historyView = firstRun ? null : history(v, primary);
  // The two crawler panels are drawn only beside the history chart (DashboardScreen): a first site
  // with one result has neither, so its blocks are listed with the other sites' (M2, D-09).
  const panels = now !== null && historyView !== null;
  const byCheck = firstRun ? null : crawlersByCheck(v, primary);
  const legendVerdicts = [
    ...new Set((byCheck ?? []).flatMap((r) => r.verdicts).filter((x): x is Verdict => x !== null)),
  ];
  const free = FREE_SCHEDULE[GATES.free.schedule];
  const plansOpen = checkoutOpen();
  // The reminder goes to the owner, unless they turned it off, and is named while it is ahead.
  const reminderAt =
    trial && v.account.email_prefs.trial_reminder && readerRole(v) === 'owner'
      ? daysBefore(v.account.trial_ends_at!, 3, zone)
      : null;
  const kinds = COPY.emailKinds(
    v.account.email_prefs.change_notes,
    reminderAt !== null && instant(reminderAt) > instant(v.now) ? dayDate(reminderAt, zone) : null,
  );
  const daysLeft = trial ? calendarDays(v.now, v.account.trial_ends_at!, zone) : null;

  return {
    shell: accountShellView(v, 'Sites', { role: readerRole(v) ?? 'developer', firstPage: true }),
    firstRun,
    header,
    strip,
    changed,
    history: historyView,
    crawlersByCheck: byCheck,
    legend: legendVerdicts,
    crawlersSite: panels ? primary.host : null,
    blockedTitle: COPY.blockedElsewhereTitle(panels),
    blockedElsewhere: v.d.sites
      .filter((s) => !(panels && s.id === primary.id))
      .flatMap((s) => {
        const c = latest(v, s.id);
        return (c ? crawlerOrder(c) : [])
          .filter((r) => isAi(r) && isBlocked(r.verdict))
          .map((r) => ({
            key: `${s.id}:${r.ua}`,
            host: s.host,
            ua: r.ua,
            verdict: r.verdict,
          }));
      }),
    crawlersNow: now
      ? now.map((r) => ({
          ua: r.ua,
          verdict: r.verdict,
          qualifier: r.group === 'search_engine' && r.verdict === 'allowed' ? 'by robots' : null,
        }))
      : null,
    sites: {
      note: firstRun && trial ? COPY.sitesFirstRun(free) : slotsNote,
      apart: staging.length ? COPY.stagingApart(staging.length) : null,
      add: null,
      upsell:
        v.tier === 'pro' && slots >= limit
          ? action(
              'pricing',
              `Need more? Agency watches ${GATES.agency.sites}, ${formatPlanPrice('agency')} a month`,
            )
          : null,
      rows,
      foot: firstRun
        ? scheduled
          ? COPY.firstRunNote(scheduled.schedule?.cadence ?? null)
          : COPY.firstRunAllPaused
        : null,
    },
    topFixes:
      firstRun && result && fixes.length
        ? {
            title: COPY.topFixesTitle,
            rows: fixes.slice(0, TOP_FIXES).map((f, i) => ({
              key: f.id,
              number: f.number,
              name: `Fix ${f.number}`,
              place: i + 1,
              title: titleAmong(f, fixes),
              effort: effortText(f),
              effect: points(f, fixes),
              open: action('packet', 'Open', { checkId: result.id, fixId: f.id }),
            })),
            foot: COPY.topFixesFoot(
              Math.max(0, fixTotal - TOP_FIXES),
              daysLeft !== null
                ? `open for ${daysLeft} ${plural(daysLeft, 'day', 'days')}`
                : v.tier === 'free'
                  ? 'on Pro'
                  : 'open',
              recheckMinutes(result),
            ),
            run: runCheck(false),
          }
        : null,
    setup: setup(v, siteToSetUp(v), firstRun, trial, next, features),
    threeKinds:
      firstRun && trial
        ? {
            lead: COPY.threeKindsLead(kinds.length),
            body: COPY.threeKinds(kinds, plansOpen),
            settings: action('emailSettings', 'Email settings'),
          }
        : null,
    startPro: startPro(v, features),
    earlier: earlierLine,
    free:
      v.tier === 'free'
        ? freeView(v, result, fixes, fixTotal, rows, firstRun, next, slotsNote)
        : null,
  };
}
