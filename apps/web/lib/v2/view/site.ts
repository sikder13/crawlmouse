/**
 * The site page (Final-Site) as data: one site's grades over its checks, its crawlers by check, its
 * fixes, its settings and the alert rules that apply to it, all as the viewer's account holds them
 * at `now`.
 */
import { wholeScore } from '../letters';
import { ALL_SHOWN, ruleSoon, type Features } from '../features';
import { siteUrl } from '../../site-url';
import {
  instant,
  technicalSeoShown,
  UNMEASURED_VERDICTS,
  type Check,
  type CrawlerResult,
  type Fix,
  type Site,
  type Verdict,
} from '@crawlmouse/types/v2';
import { RAW_FORMATS } from '../copy/reports';
import { TAGGED_UA_LINE, ALERT_LABELS, SITE_COPY, seoNotGraded } from '../copy/site';
import { fixesAsOf } from '../dataset-lookups';
import {
  calendarDays,
  dayDate,
  dayMonth,
  hourMinute,
  hourMinuteZoned,
  nextMonthly,
  nextWeekly,
  zoneName,
  listOf,
  percent,
  weekday,
  weekdayLong,
  weekdayTimeZoned,
} from '../format';
import { publishable } from '../reports/publishable';
import { siteHeadline } from './site-headline';

/** The verdicts "blocked" names (FACTS I2), the ones the crawler alert fires on. */
const BLOCKING_VERDICTS: Verdict[] = ['disallowed_by_robots', 'blocked_by_ua_rule'];
import { capitalise, count, numberWord, ordinalWord, plural } from '../words';
import { FIXES_PER_PAGE, fixesBefore, onFixPage, pageShown } from '../fix-page';
import {
  PLAN_NAMES,
  liveFixCount,
  primarySite,
  readerRole,
  resultChecks,
  runsSites,
  viewAt,
  type AccountDataset,
  type AccountView,
  type InFlight,
  type Viewer,
} from './account';
import { aiEstimate, aiEstimateSentence, aiWithheldLine } from './ai-estimate';
import {
  aiGivenOf,
  aiOf,
  axisLabels,
  blockedOf,
  crawlerOrder,
  gradeText,
  move,
  nextCheck,
  scheduleCell,
  seoOf,
  sinceDay,
  whenAgo,
  zoneOf,
  type GradeCell,
} from './checks';
import { action, SITE_FIXES_ANCHOR, type ActionInput, type ActionView } from './account-actions';
import { accountShellView, type ShellView } from './account-shell';
import { isFreeFix, placeOrder } from './free-fixes';
import { crawlerGroup, points } from './result';
import { CAUSE_SHORT } from './segment/access';
import { groupPoints, packetPrompt } from './segment/fixes';
import { SEGMENTS } from './segment/frame';
import { titleAmong } from './fix-title';
import {
  PROOF_DAYS,
  PROOF_LINK,
  proofHref,
  proofLines,
  proofShown,
  standingProof,
} from './fix-proof-link';
import { findCheck } from '../dataset-lookups';
import { aboutMinutes, recheckMinutes } from '../recheck';
import { firstCheckText, type FirstCheckBase, type FirstCheckState } from './first-check';

export interface GradeCardView {
  label: string;
  /** Null when withheld. */
  letter: string | null;
  score: number | null;
  tone: 'default' | 'bad';
  /** "−1 since Thu"; null with no earlier result to compare. */
  move: string | null;
  /** "Structure 74 · Orphans 7 · Depth 2.4". */
  parts: string | null;
  /** Why the grade is withheld (I4), or null. */
  withheld: string | null;
  /** A withheld grade shown from its measured parts (`aiEstimate`): whether tagged, and its line. */
  estimate?: { tagged: boolean; line: string };
  /** The blocking verdicts the parts count ("Crawlers blocked 3 of 6"), for the copy guard. */
  verdicts: Verdict[];
}

export interface CrawlerGridRowView {
  ua: string;
  group: CrawlerResult['group'];
  /** The verdict at each check drawn, null where a check did not test it. */
  verdicts: (Verdict | null)[];
  /** What is in the way now, from the latest result's own fields. */
  cause: string;
  /** The verdict differs from the check before: the row is the news. */
  changedNow: boolean;
  /** "AI search, scored", under the name. */
  groupLabel: string;
  /** The pages the latest result tested as this crawler. */
  pagesTested: string;
}

export interface FixRowView {
  key: string;
  /** The fix's stored number (F-276): its name, never its order. */
  number: number;
  /** "Fix 9": the stored number as the fix's name. */
  name: string;
  /** The row's place in this list, 1 first, in rank order (F-276, CTO 081). */
  place: number;
  title: string;
  /** First seen at the latest result. */
  isNew: boolean;
  newLabel: string | null;
  /** The recorded diff behind the fix, for a fix a change points to. */
  diff: string | null;
  /** What happened to it: "marked done Wed; the re-check that day did not agree, …". */
  note: string | null;
  section: string;
  effect: string;
  status: string;
  /** A fix this account's tier does not open: past Free's three, and never on a paid tier. */
  pro: boolean;
  /** Null on a row the tier does not open: the route would refuse it. */
  packet: ActionView | null;
  /** Mark done, for a fix still to do that the tier opens; a live page shows it. */
  markDone: ActionView | null;
  /** The fix's type, which Mark done's browser event names (`fix_done_confirmed`, CC-41 D8). */
  fixType: Fix['type'];
}

/** The site's newest public link, and the check a seat that may publish can make one for. */
export interface SitePublicLink {
  url: string | null;
  mintCheckId: string | null;
}

/** The credential inside a setting's value, and how it is drawn until the reader shows it. */
export interface SettingSecret {
  /** The credential, as it stands in the value. */
  address: string;
  masked: string;
  /** What Show and Hide act on, for a screen reader. */
  what: string;
  /** Whether the row offers Copy, which takes the address alone. */
  copy: boolean;
}

export interface SiteFacts {
  /** "This check" on the day it ran; "Last check, Fri 30 Oct" after. */
  title: string;
  rows: { label: string; value: string; note: string | null }[];
}

export interface SiteView {
  header: {
    /** The headline sentence (site-headline.ts), or the host when the check holds none. */
    title: string;
    /** The site's host, for the top bar. */
    host: string;
    /** The verdicts behind a "blocked" in the title. */
    verdicts: Verdict[];
    line: string;
    actions: ActionView[];
    /** The card beside the headline: the latest result's grades, crawlers in and next check. */
    facts: SiteFacts;
    /**
     * The check under way, with the line and the card in each state it can be in, so the browser can
     * say where it is from a later answer about it; null with none under way.
     */
    live: {
      checkId: string;
      byStatus: Record<InFlight['status'], { line: string; facts: SiteFacts }>;
    } | null;
  };
  grades: {
    title: string;
    sub: string;
    cards: [GradeCardView, GradeCardView];
    actions: ActionView[];
  };
  /** Grades by check: each result shown, newest first. */
  history: {
    title: string;
    sub: string;
    rows: { key: string; when: string; why: string; seo: string; ai: string }[];
  };
  /** What the latest result read, line by line; null when it stored no coverage or structure. */
  read: { title: string; rows: { label: string; value: string }[] } | null;
  /** `columns` as the axis labels them, `dates` in full for a screen reader. */
  crawlers: { columns: string[]; dates: string[]; rows: CrawlerGridRowView[]; note: string };
  fixes: {
    title: string;
    sub: string;
    /**
     * "Copy all as one prompt": the open fixes' packets, one after another (`fixesPrompt`), which
     * `href` answers with for the page of fixes the table shows. Null with none to copy.
     */
    copyAll: { label: string; href: string } | null;
    rows: FixRowView[];
    rest: {
      numbers: string;
      count: number;
      title: string;
      effect: string;
      status: string;
      show: ActionView;
    } | null;
    /**
     * Where the rows stand among a site's fixes when there is more than one page of them (issue
     * #572); null on the folded table, and for a site whose fixes fit one page.
     */
    pages: {
      numbers: string;
      title: string;
      previous: ActionView | null;
      next: ActionView | null;
    } | null;
    /**
     * "Fixed, and proven" (note 012): the site's fixes that stand verified, at its latest check or
     * within PROOF_DAYS, newest first, each linked to its card. A row's `lines` are its card's, or
     * null where the plan's `fixProofs` gate keeps the card behind its counter. Null when none.
     */
    proven: {
      title: string;
      /** The bound, said only when it left a proven fix out. */
      bound: string | null;
      rows: {
        key: string;
        title: string;
        lines: string[] | null;
        link: { label: string; href: string };
      }[];
    } | null;
  };
  settings: {
    /** The account's zone, which the public link's expiry is shown in: the browser reads the expiry. */
    timeZone: string;
    rows: {
      label: string;
      value: string;
      mono: boolean;
      muted: boolean;
      action: ActionView | null;
      /** A credential in the value: the screen masks it and keeps it out of session recordings. */
      secret?: SettingSecret;
      /** The public link row's controls (F-123). */
      publicLink?: SitePublicLink;
    }[];
  };
  alerts: {
    rows: {
      key: string;
      label: string;
      /** The verdicts the rule fires on, for the crawler rule: what its "blocked" means. */
      verdicts: Verdict[];
      on: boolean;
      /** Its feature is marked coming: off, with the mark in place of the switch. */
      soon: boolean;
      fired: string | null;
      extra: string | null;
      toggle: ActionView;
    }[];
    foot: string;
  };
}

const SHOWN_CHECKS = 6;
const SHOWN_FIXES = 5;
const RUN_BY_YOU = new Set<Check['trigger']>(['manual', 'fix_recheck']);

const SECTION_LABEL = Object.fromEntries(
  Object.values(SEGMENTS).flatMap((s) => (s.section ? [[s.section, s.tab]] : [])),
) as Record<Fix['section'], string>;

const STATUS_LABEL: Record<Fix['status'], string> = {
  open: 'open',
  reopened: 'open',
  marked_done: 'marked done',
  unable_to_verify: 'could not verify',
  verified_resolved: 'resolved',
};

/** "26–29 Oct", "26 Oct", or a list where the dates are not consecutive. */
function dateRange(ts: readonly string[], zone: string): string {
  const days = [...new Set(ts.map((t) => dayMonth(t, zone)))];
  const first = ts[0]!;
  const last = ts.at(-1)!;
  const span = calendarDays(first, last, zone) + 1;
  if (days.length === 1) return days[0]!;
  const [d1, m1] = days[0]!.split(' ');
  const [d2, m2] = days.at(-1)!.split(' ');
  return span === days.length && m1 === m2 ? `${d1}–${d2} ${m2}` : listOf(days);
}

/** "24 Oct the first audit, 26–29 Oct run by you, weekly from Fri 30 Oct around 06:00". */
function checksLine(checks: readonly Check[], site: Site, zone: string): string {
  const parts: string[] = [];
  const firstAudit = checks.find((c) => c.trigger === 'first_audit');
  if (firstAudit) parts.push(`${dayMonth(firstAudit.finished_at!, zone)} the first audit`);
  const byYou = checks.filter((c) => RUN_BY_YOU.has(c.trigger)).map((c) => c.finished_at!);
  if (byYou.length) parts.push(`${dateRange(byYou, zone)} run by you`);
  const deploys = checks.filter((c) => c.trigger === 'deploy').length;
  if (deploys) parts.push(`${deploys} on ${plural(deploys, 'a deploy', 'deploys')}`);
  const scheduled = checks.find((c) => c.trigger === 'scheduled');
  if (scheduled && site.schedule && site.schedule.cadence !== 'on_deploy') {
    parts.push(
      `${site.schedule.cadence} from ${dayDate(scheduled.finished_at!, zone)} around ${String(site.schedule.hour_local).padStart(2, '0')}:00 ${zoneName(scheduled.finished_at!, zone)}`,
    );
  }
  return parts.join(', ');
}

/**
 * A grade's move since the previous check, or null. Null too when the two checks were graded under
 * different `grade_version`s (the AI-letter switch-on, 2.0.0 to 2.3.0): that is a new baseline, and
 * the diff writes no grade delta between them (engine diff/diff.ts), so neither does this card
 * (CTO note 079).
 */
function cardMove(
  g: GradeCell | null,
  was: GradeCell | null,
  c: Check,
  prev: Check | null,
  zone: string,
  now: string,
): string | null {
  if (!g || !was || !prev || prev.grade_version !== c.grade_version) return null;
  return `${move(was.score, g.score)} since ${sinceDay(prev.finished_at!, c.finished_at!, now, zone)}`;
}

function seoCard(c: Check, prev: Check | null, zone: string, now: string): GradeCardView {
  const g = seoOf(c);
  const was = prev ? seoOf(prev) : null;
  const t = technicalSeoShown(c.technical_seo);
  const s = c.structure;
  const parts = [
    t?.site_structure_score != null ? `Structure ${Math.round(t.site_structure_score)}` : null,
    s ? `Orphans ${s.orphan_pages}` : null,
    s ? `Depth ${s.avg_click_depth.toFixed(1)}` : null,
  ].filter(Boolean);
  return {
    label: 'Technical SEO',
    letter: g?.letter ?? null,
    score: g?.score ?? null,
    tone: g?.tone ?? 'default',
    move: cardMove(g, was, c, prev, zone, now),
    parts: parts.length ? parts.join(' · ') : null,
    withheld: g ? null : seoNotGraded(c.technical_seo?.refusal?.triggers ?? []),
    verdicts: [],
  };
}

function aiCard(
  c: Check,
  prev: Check | null,
  zone: string,
  now: string,
  paid: boolean,
): GradeCardView {
  const g = aiOf(c);
  const estimate = aiEstimate(c);
  const { blocked, of, verdicts } = blockedOf(c);
  const parts = [
    // FACTS I2: "blocked" names a blocking verdict, so with none the part is left out.
    blocked ? `Crawlers blocked ${blocked} of ${of}` : null,
    c.without_js ? `Text without JS ${percent(c.without_js.site_text_share)}%` : null,
    c.content?.score != null ? `Quotable ${wholeScore(c.content.score)}` : null,
  ].filter(Boolean);
  return {
    label: 'AI readability',
    letter: g?.letter ?? null,
    score: g?.score ?? null,
    tone: g?.tone ?? 'default',
    // A move compares two given grades, never an estimate with one.
    move: cardMove(aiGivenOf(c), prev ? aiGivenOf(prev) : null, c, prev, zone, now),
    parts: parts.join(' · '),
    withheld: c.ai_readability?.withheld && !estimate ? aiWithheldLine(c) : null,
    ...(estimate && {
      estimate: { tagged: estimate.estimated, line: aiEstimateSentence(estimate, paid) },
    }),
    verdicts,
  };
}

function whatTheCheckRead(c: Check): SiteView['read'] {
  const R = SITE_COPY.read;
  const cov = c.coverage;
  const st = c.structure;
  const rows: { label: string; value: string }[] = [];
  if (cov) {
    // The templates are listed as the result stores them; none is named that it does not hold.
    const templates = cov.templates.map((t) => `${t.label} ${count(t.pages)}`).join(', ');
    rows.push({
      label: R.pages,
      value: [R.found(cov.pages_crawled, cov.pages_discovered, cov.gradeable), templates || null]
        .filter(Boolean)
        .join(' · '),
    });
    rows.push({
      label: R.crawlerTests,
      value:
        cov.sample_strategy.method === 'census'
          ? R.census(cov.pages_sampled)
          : R.sampled(cov.pages_sampled),
    });
  }
  if (st) {
    rows.push(
      { label: R.links, value: count(st.internal_links) },
      { label: R.orphans, value: R.noLinkIn(st.orphan_pages) },
      { label: R.deep, value: R.deepValue(st.pages_deeper_than_3, st.avg_click_depth.toFixed(1)) },
      { label: R.generic, value: R.ofLinks(percent(st.generic_anchor_share)) },
    );
  }
  if (c.without_js) {
    rows.push({ label: R.noJs, value: R.ofText(percent(c.without_js.site_text_share)) });
  }
  return rows.length ? { title: R.title, rows } : null;
}

function gradesByCheck(shown: readonly Check[], total: number, zone: string): SiteView['history'] {
  const cell = (g: GradeCell | null) => (g ? gradeText(g) : SITE_COPY.facts.withheld);
  const first = shown[0]!;
  return {
    title: SITE_COPY.history.title,
    // The page shows the last SHOWN_CHECKS results; when there were more, it says so.
    sub:
      total > shown.length
        ? SITE_COPY.history.lastOf(shown.length, total)
        : SITE_COPY.history.since(shown.length, dayDate(first.finished_at!, zone)),
    rows: [...shown].reverse().map((c) => ({
      key: c.id,
      when: `${dayDate(c.finished_at!, zone)} ${hourMinuteZoned(c.finished_at!, zone)}`,
      why: SITE_COPY.history.why[c.trigger],
      seo: cell(seoOf(c)),
      ai: cell(aiOf(c)),
    })),
  };
}

/**
 * The head while one of the site's checks is queued or running (v2-site.html, "Re-checking"): what
 * is being checked and why, how long the last check took, and where this one is, in each state it
 * can be in. Null when none is.
 */
function runningHead(
  v: AccountView,
  site: Site,
  all: readonly Check[],
  result: Check,
): {
  title: string;
  flight: InFlight;
  factsIn: (status: InFlight['status']) => SiteFacts;
} | null {
  const flight = v.inFlight.find((f) => f.siteId === site.id);
  if (!flight) return null;
  const zone = zoneOf(v);
  const R = SITE_COPY.running;
  // The fix whose mark queued a re-check: the site's last one marked done by the time it queued.
  const marked =
    flight.trigger === 'fix_recheck'
      ? v.d.fix_events
          .filter((e) => e.kind === 'marked_done' && instant(e.at) <= instant(flight.queuedAt))
          .map((e) => ({ e, f: v.d.fixes.find((f) => f.id === e.fix_id && f.site_id === site.id) }))
          .filter((x) => x.f)
          .sort((a, b) => instant(a.e.at) - instant(b.e.at))
          .at(-1)?.f
      : undefined;
  const minutes = recheckMinutes(all.at(-1));
  return {
    title: R.title(
      site.host,
      flight.trigger,
      marked?.number ?? null,
      site.schedule?.cadence ?? null,
      minutes === null ? null : aboutMinutes(minutes),
    ),
    flight,
    factsIn: (status) => ({
      title: R.whereItIs,
      rows: [
        {
          label:
            flight.trigger === 'manual' || flight.trigger === 'fix_recheck' ? R.askedFor : R.queued,
          value: hourMinuteZoned(flight.queuedAt, zone),
          note: null,
        },
        { label: R.now, value: R.status[status], note: null },
        {
          label: R.comparedWith,
          value: `${dayDate(result.finished_at!, zone)} ${hourMinuteZoned(result.finished_at!, zone)}`,
          note: null,
        },
      ],
    }),
  };
}

const GETS_IN: readonly Verdict[] = ['allowed', 'allowed_thin'];

function siteFacts(
  v: AccountView,
  site: Site,
  result: Check,
  prev: Check | null,
  nextAt: string | null,
): SiteFacts {
  const zone = zoneOf(v);
  const cell = (g: GradeCell | null) => (g ? gradeText(g) : SITE_COPY.facts.withheld);
  // The grade before, beside each, only when both checks were graded under one version (note 079).
  const before = (of: (c: Check) => GradeCell | null) => {
    const was = prev && prev.grade_version === result.grade_version ? of(prev) : null;
    return was && of(result)
      ? `${cell(was)} on ${sinceDay(prev!.finished_at!, result.finished_at!, v.now, zone)}`
      : null;
  };
  const scored = result.crawlers.filter(
    (r) => r.scored && !UNMEASURED_VERDICTS.includes(r.verdict),
  );
  const getIn = scored.filter((r) => GETS_IN.includes(r.verdict)).length;
  const sameDay = dayDate(result.finished_at!, zone) === dayDate(v.now, zone);
  return {
    title: sameDay
      ? SITE_COPY.facts.thisCheck
      : SITE_COPY.facts.lastCheck(dayDate(result.finished_at!, zone)),
    rows: [
      { label: 'Technical SEO', value: cell(seoOf(result)), note: before(seoOf) },
      { label: 'AI readability', value: cell(aiOf(result)), note: before(aiOf) },
      ...(scored.length
        ? [
            {
              label: SITE_COPY.facts.scored,
              value: SITE_COPY.facts.getIn(getIn, scored.length),
              note: null,
            },
          ]
        : []),
      ...(nextAt
        ? [
            {
              label: SITE_COPY.facts.next,
              value: nextAt,
              note:
                v.gates.schedule === 'monthly_first_site_only' && site.id === primarySite(v).id
                  ? SITE_COPY.facts.monthlyOnFree
                  : null,
            },
          ]
        : []),
    ],
  };
}

/** What is in the way of a crawler now, from the result's cause and the change that recorded it. */
function causeNow(r: CrawlerResult, v: AccountView): string {
  if (r.group === 'search_engine' && r.verdict === 'allowed') return SITE_COPY.searchEngineCause;
  if (!r.cause) return '—';
  if (r.cause === 'client_rendered_template' && r.text_share !== null)
    return `client-rendered template, ${percent(r.text_share)}%`;
  if (r.cause === 'robots_txt_disallow') {
    const change = v.d.changes
      .filter((c) => c.ua === r.ua && c.kind === 'opened' && c.cause?.changed_at)
      .sort((a, b) => instant(b.detected_at) - instant(a.detected_at))[0];
    if (change)
      return `robots.txt changed ${weekdayTimeZoned(change.cause!.changed_at!, zoneOf(v))}: ${r.ua} disallowed`;
  }
  return CAUSE_SHORT[r.cause];
}

/** "robots.txt, Thu 19:40 · + User-agent: ClaudeBot · … · three lines to delete, then mark done". */
function diffOf(v: AccountView, f: Fix): string | null {
  const change = v.d.changes.find((c) => c.fix_id === f.id && c.cause?.diff);
  const diff = change?.cause?.diff;
  if (!change || !diff) return null;
  const lines = [...diff.removed.map((l) => `− ${l}`), ...diff.added.map((l) => `+ ${l}`)];
  const when = change.cause!.changed_at
    ? `, ${weekdayTimeZoned(change.cause!.changed_at, zoneOf(v))}`
    : '';
  const n = diff.added.length;
  return [
    `${change.where}${when}`,
    ...lines,
    n ? `${numberWord(n)} ${plural(n, 'line', 'lines')} to delete, then mark done` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** What the fix's events say about it, when there is more than "open". */
function noteOf(v: AccountView, f: Fix): string | null {
  const zone = zoneOf(v);
  const events = v.d.fix_events
    .filter((e) => e.fix_id === f.id)
    .sort((a, b) => instant(a.at) - instant(b.at));
  const marked = events.filter((e) => e.kind === 'marked_done').at(-1);
  if (!marked) return null;
  if (f.status === 'marked_done') return SITE_COPY.markedDoneNote(weekday(marked.at, zone));
  const reopened = events.find((e) => e.kind === 'reopened' && instant(e.at) >= instant(marked.at));
  if (f.status === 'reopened' && reopened) {
    const when =
      calendarDays(marked.at, reopened.at, zone) === 0
        ? 'that day'
        : `on ${weekday(reopened.at, zone)}`;
    return `marked done ${weekday(marked.at, zone)}; the re-check ${when} did not agree, so it stays open`;
  }
  return null;
}

function fixRow(
  v: AccountView,
  result: Check,
  f: Fix,
  all: readonly Fix[],
  place: number,
): FixRowView {
  const isNew = f.first_seen_check_id === result.id && result.previous_check_id !== null;
  const pro = lockedFix(v, result, f);
  return {
    key: f.id,
    number: f.number,
    name: `Fix ${f.number}`,
    place,
    title: titleAmong(f, all),
    isNew,
    newLabel: isNew ? `new ${weekday(result.finished_at!, zoneOf(v))}` : null,
    diff: diffOf(v, f),
    note: noteOf(v, f),
    section: SECTION_LABEL[f.section],
    effect: points(f, all),
    status: `${STATUS_LABEL[f.status]}${pro ? ' · Pro' : ''}`,
    pro,
    packet: pro
      ? null
      : action(
          'packet',
          'Packet',
          { checkId: result.id, fixId: f.id },
          { context: `for fix ${f.number}` },
        ),
    markDone:
      todo(f) && !pro
        ? action('markDone', SITE_COPY.markDone, { id: f.id }, { context: `fix ${f.number}` })
        : null,
    fixType: f.type,
  };
}

/** "Open fix 2 · +1 SEO", or the label alone when the fix has no effect to name (F-274). */
const withPoints = (label: string, pts: string) => (pts ? `${label} · ${pts}` : label);

/** A fix this account's tier does not open: on a tier with every fix, none is. */
const lockedFix = (v: AccountView, result: Check, f: Fix) =>
  v.gates.fixesVisible !== 'all' && !isFreeFix(v.d, result, f);

/** "4, 6–15": sorted numbers, each unbroken run of three or more as a range. */
function numberRanges(numbers: readonly number[]): string {
  const sorted = [...numbers].sort((a, b) => a - b);
  const runs: number[][] = [];
  for (const n of sorted) {
    const run = runs.at(-1);
    if (run && run.at(-1) === n - 1) run.push(n);
    else runs.push([n]);
  }
  return runs.flatMap((r) => (r.length > 2 ? [`${r[0]}–${r.at(-1)}`] : r.map(String))).join(', ');
}

/** Whether the address asks for every fix: the "Show all" link's `?fixes=all`. */
export const wantsAllFixes = (query: Readonly<Record<string, string | string[] | undefined>>) =>
  query.fixes === 'all';

/** A fix the reader still has to do: open, reopened, or one we could not verify. */
export const todo = (f: Fix) =>
  f.status === 'open' || f.status === 'reopened' || f.status === 'unable_to_verify';

const WEEKDAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

/**
 * The schedule form as `parseEditBody` (lib/v2/account/sites.ts) reads it: `schedule`, its ISO
 * weekday `dow` and local `hour`. The day and hour are always sent, so the form works without
 * script; with "none" the parser drops them. Weekly is offered only to a tier whose gates open it.
 */
function scheduleInputs(s: Site, weekly: boolean, zone: string): ActionInput[] {
  const sch = s.schedule;
  const cadence = sch && sch.cadence !== 'on_deploy' ? sch.cadence : 'none';
  const f = SITE_COPY.fields;
  return [
    {
      kind: 'select',
      name: 'schedule',
      label: f.cadence,
      value: weekly || cadence !== 'weekly' ? cadence : 'monthly',
      options: [
        ...(weekly ? [{ value: 'weekly', label: 'Weekly' }] : []),
        { value: 'monthly', label: 'Monthly' },
        { value: 'none', label: 'Not scheduled' },
      ],
    },
    {
      kind: 'select',
      name: 'dow',
      label: f.weekday,
      value: String(sch?.iso_weekday ?? 1),
      options: WEEKDAY_NAMES.map((label, i) => ({ value: String(i + 1), label })),
    },
    {
      kind: 'select',
      name: 'hour',
      label: f.hour(zone),
      value: String(sch?.hour_local ?? 6),
      options: Array.from({ length: 24 }, (_, h) => ({
        value: String(h),
        label: `${String(h).padStart(2, '0')}:00`,
      })),
    },
  ];
}

/**
 * The schedule's line. Where the scheduler holds a time for the site it is that time, hour and fixed
 * minute, so this line and the next check's cannot differ (F-115); otherwise the chosen hour.
 */
function scheduleValue(s: Site, zone: string, nextAt: string | null, now: string): string {
  const sch = s.schedule;
  if (!sch || s.paused || sch.cadence === 'on_deploy') return scheduleCell(s);
  const time = nextAt ? hourMinute(nextAt, zone) : `${String(sch.hour_local).padStart(2, '0')}:00`;
  // The zone as every other time on the page names it, at the next check, which the clocks may change by.
  const at =
    nextAt ??
    (sch.cadence === 'weekly' ? nextWeekly : nextMonthly)(
      { iso_weekday: sch.iso_weekday!, hour_local: sch.hour_local! },
      now,
      zone,
    );
  return `${scheduleCell(s)} around ${time} ${zoneName(at, zone)}`;
}

/** Each site's `sites.next_check_at` (CC-28 D4's column), by site id, as a live page reads it. */
export type NextChecks = ReadonlyMap<string, string | null>;

/**
 * When a site's next scheduled check is due, "Fri 13 Nov around 06:37", or null. A live page passes
 * `next`, the scheduler's own column, and the time is read from it and nowhere else; it is shown only
 * for a site the scheduler claims (claim_due_sites: not paused, and on Free the first site only, its
 * other sites waiting, owner ruling Q4). A time at or before the viewer's now reads `due now`. A
 * preview's fixture holds no such column, so with no `next`
 * the line is `nextCheck`'s stand-in from the saved schedule, weekly or monthly.
 */
export function nextCheckLine(
  site: Site,
  v: AccountView,
  next: NextChecks | undefined,
  dayDateOf: (ts: string) => string,
): string | null {
  if (next === undefined) return nextCheck(site, v, dayDateOf);
  const at = next.get(site.id) ?? null;
  if (at === null || site.paused) return null;
  if (v.gates.schedule === 'monthly_first_site_only' && site.id !== primarySite(v).id) return null;
  // A time already reached (the global ceiling or CRAWL_PAUSED left the site waiting) is not named
  // as a past date: the check is due now.
  if (instant(at) <= instant(v.now)) return 'due now';
  return `${dayDateOf(at)} around ${hourMinuteZoned(at, zoneOf(v))}`;
}

export interface SiteOptions {
  allFixes?: boolean;
  /** With `allFixes`, the page of a site's fixes to list when they fill more than one (`fixPageOf`). */
  fixPage?: number;
  /** The fixes with a packet stored that the records hold as `packet: null` (`sitePacketed`). */
  packeted?: ReadonlySet<string>;
  /** The Goal 1 switch, read by the page; nothing hidden or coming by default. */
  features?: Features;
  /** Whether a new public link may be offered (`siteLinkGate`). */
  link?: { gate: 'open' | 'withdrawn' | 'unknown'; hiddenCheckIds: readonly string[] };
  /**
   * The staging site's deploy hook address, which the page signs (lib/v2/account/deploy-hook);
   * null when there is no staging site or no secret to sign it with.
   */
  deployHookUrl?: string | null;
}

/**
 * The fixes "Copy all as one prompt" holds, by number: of `fixes`, those still to do that have a
 * packet, on page `page` alone where the site has more than one (null where it has not).
 */
const copiedFixes = (
  fixes: readonly Fix[],
  page: number | null,
  hasPacket: (f: Fix) => boolean,
): Fix[] =>
  fixes
    .filter((f) => todo(f) && hasPacket(f) && (page === null || onFixPage(f, page)))
    .sort((a, b) => a.number - b.number);

/**
 * The text of "Copy all as one prompt" on page `fixPage` of a site's fixes, from records that hold
 * the packets (`withSitePackets`); null where the site page shows no button.
 */
export function fixesPrompt(
  d: AccountDataset,
  viewer: Viewer,
  siteId: string,
  fixPage = 1,
): string | null {
  const v = viewAt(d, viewer);
  const result = resultChecks(v, siteId).at(-1);
  if (!result || v.gates.packets !== 'all') return null;
  const live = v.fixesLeftOut[siteId]?.live ?? null;
  const page = live === null ? null : pageShown(fixPage, live);
  const copied = copiedFixes(fixesAsOf(v.d, result), page, (f) => f.packet !== null);
  return copied.length ? copied.map((f) => packetPrompt(f, f.packet!)).join('\n\n---\n\n') : null;
}

export function siteView(
  d: AccountDataset,
  viewer: Viewer,
  siteId: string,
  next?: NextChecks,
  {
    allFixes = false,
    fixPage = 1,
    packeted = new Set(),
    link = { gate: 'open', hiddenCheckIds: [] },
    deployHookUrl = null,
    features = ALL_SHOWN,
  }: SiteOptions = {},
): SiteView {
  const v = viewAt(d, viewer);
  const zone = zoneOf(v);
  const site = v.d.sites.find((s) => s.id === siteId);
  if (!site) throw new Error(`Site ${siteId} is not the viewer’s at ${viewer.now}`);
  const all = resultChecks(v, site.id);
  const result = all.at(-1);
  if (!result) throw new Error(`Site ${site.host} has no result at ${viewer.now}`);
  const prev = all.at(-2) ?? null;
  const shown = all.slice(-SHOWN_CHECKS);

  // ── header ──
  const fixes = fixesAsOf(v.d, result);
  const fresh = fixes.filter(
    (f) => f.first_seen_check_id === result.id && result.previous_check_id !== null,
  );
  // A site with more than one page of fixes: the records hold the page shown, and the fixes a change
  // or a proof names. Its count is the site's own, and how many are new is not said: they were not
  // all read.
  const live = v.fixesLeftOut[site.id]?.live ?? null;
  const total = liveFixCount(v, site.id, fixes);
  const page = live === null ? 1 : pageShown(fixPage, live);
  const before = fixes.length - fresh.length;
  const firstAudit = all.find((c) => c.trigger === 'first_audit');
  const fromAudit = fixes.every(
    (f) => fresh.includes(f) || f.first_seen_check_id === firstAudit?.id,
  );
  const fixLine = !fixes.length
    ? 'no fixes'
    : live === null && fresh.length && before
      ? `${fixes.length} fixes: the ${before} ${fromAudit ? 'from the audit' : 'already open'} plus ${fresh.length} new at ${weekdayLong(result.finished_at!, zone)}'s check`
      : `${count(total)} ${plural(total, 'fix', 'fixes')}`;
  const ended = v.d.checks
    .filter((c) => c.site_id === site.id)
    .sort((a, b) => instant(a.finished_at!) - instant(b.finished_at!))
    .at(-1);
  const nextAt = nextCheckLine(site, v, next, (ts) => dayDate(ts, zone));
  const flights = v.inFlight.filter((f) => f.siteId === site.id);
  /** The head's line, with the site's checks under way in these states. */
  const lineWith = (statuses: readonly InFlight['status'][]) =>
    [
      dayDate(v.now, zone),
      `last check ${whenAgo(result.finished_at!, v)}`,
      ended && ended !== result && ended.status === 'failed' ? 'latest check failed' : null,
      ...statuses.map((s) => SITE_COPY.underWay[s]),
      nextAt ? `next ${nextAt}` : null,
      // A check that stopped short says so beside its page count (D-07); its cause is not named.
      result.coverage
        ? `${count(result.coverage.pages_crawled)} pages${result.status === 'partial' ? ', partial check' : ''}`
        : null,
      fixLine,
    ]
      .filter(Boolean)
      .join(' · ');
  // The reader's next action is a fix still to do.
  const byRank = (a: Fix, b: Fix) => (a.rank ?? Infinity) - (b.rank ?? Infinity);
  // And one the tier opens: the button must not lead to a packet the route refuses.
  const doable = (f: Fix) => todo(f) && !lockedFix(v, result, f);
  const target = fresh.filter(doable).sort(byRank)[0] ?? fixes.filter(doable).sort(byRank)[0];
  const openLatest = (primary: boolean) =>
    action(
      'openOverview',
      'Open the latest audit',
      { checkId: result.id },
      { primary, client: true },
    );
  // ── fixes table ──
  const copied = copiedFixes(
    fixes,
    live === null ? null : page,
    (f) => f.packet !== null || packeted.has(f.id),
  );
  // The fixes this tier opens first, so open and locked rows do not alternate, and each in the
  // engine's order of impact, as the dashboard and the main button read them (F-099). A single fix
  // past the fold is shown, not folded into a row of one.
  const inTable = placeOrder(v.d, result, v.gates.fixesVisible === 'all' ? 'pro' : 'free');
  // Among the fixes of a page, a fix's place is its rank: the ones before it were not all read.
  const placeOf = (f: Fix) => (live === null ? inTable.indexOf(f) + 1 : f.rank!);
  // The button names the row it opens by its place, then the fix by its name (F-276, CTO 081), so
  // "fix 2" cannot read as the second row.
  const targetLabel = target
    ? target.section === 'crawler_access' && target.crawler_uas.length
      ? withPoints(`Open the ${listOf(target.crawler_uas)} packet`, points(target, fixes))
      : withPoints(
          `Open the ${ordinalWord(placeOf(target))} fix · Fix ${target.number}`,
          points(target, fixes),
        )
    : null;
  const listed = live === null ? inTable : inTable.filter((f) => onFixPage(f, page));
  const shownFixes = allFixes || total <= SHOWN_FIXES + 1 ? listed.length : SHOWN_FIXES;
  const rows = listed.slice(0, shownFixes).map((f) => fixRow(v, result, f, fixes, placeOf(f)));
  const rest = listed.slice(shownFixes);
  const restCount = live === null ? rest.length : live - shownFixes;
  const pageLink = (label: string, p: number) =>
    action(
      'sitePage',
      label,
      { id: site.id },
      { query: `?fixes=all&page=${p}#${SITE_FIXES_ANCHOR}`, context: 'fixes' },
    );
  const pages: SiteView['fixes']['pages'] =
    live === null || !allFixes || !rows.length
      ? null
      : {
          numbers: `${rows[0]!.place}–${rows.at(-1)!.place}`,
          title: SITE_COPY.fixPages.of(live),
          previous:
            page > 1 ? pageLink(SITE_COPY.fixPages.previous(FIXES_PER_PAGE), page - 1) : null,
          next:
            fixesBefore(page + 1) < live
              ? pageLink(
                  SITE_COPY.fixPages.next(Math.min(FIXES_PER_PAGE, live - fixesBefore(page + 1))),
                  page + 1,
                )
              : null,
        };
  const sections = Object.entries(
    rest.reduce<Record<string, number>>((m, f) => {
      const k = SECTION_LABEL[f.section];
      m[k] = (m[k] ?? 0) + 1;
      return m;
    }, {}),
  ).sort(([, a], [, b]) => b - a);
  const allPro = rest.every((f) => lockedFix(v, result, f));

  // ── settings ──
  const staging = v.d.sites.find((s) => s.staging_of_site_id === site.id);
  // Newest first: a link is a snapshot of one check, and the older ones keep working.
  const publicLinks = v.d.reports
    .filter((r) => r.site_id === site.id && r.kind === 'public_link')
    .sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at));
  const publicLink = publicLinks[0];
  // The reader edits and removes only when their seat runs sites (owner or account manager).
  const manage = runsSites(v);
  const edit = (label: string, inputs: readonly ActionInput[]) =>
    manage ? action('editSite', label, { id: site.id }, { inputs }) : null;
  const canCompete = v.gates.competitorsPerSite > 0;
  // Only a `publishable` check mints, and `seat_may('mint_report')` holds for the roles that run sites.
  const canPublish = publishable(result);
  const latestHidden = link.hiddenCheckIds.includes(result.id);
  const mintCheckId =
    manage &&
    link.gate === 'open' &&
    !latestHidden &&
    canPublish &&
    !publicLinks.some((r) => r.covers_check_ids.includes(result.id))
      ? result.id
      : null;

  // ── alerts ──
  const siteChecks = new Set(v.d.checks.filter((c) => c.site_id === site.id).map((c) => c.id));
  const contentNow = v.d.changes.filter(
    (c) => c.check_id === result.id && c.subject === 'content' && c.previous_check_id !== null,
  );
  const seat = v.d.seats.find((s) => s.role === 'owner');
  const slack = v.gates.slack && site.slack_channel ? `${site.slack_channel} in Slack` : null;
  const to = slack
    ? `${seat?.email ?? v.account.email} and ${slack}`
    : (seat?.email ?? v.account.email);

  const headline = siteHeadline({
    host: site.host,
    result,
    prev,
    changes: v.d.changes,
    fixEvents: v.d.fix_events,
    fixes: v.d.fixes,
    zone,
  });

  const running = runningHead(v, site, all, result);
  /** The line and the card with the check under way in this state. */
  const headIn = (
    { flight, factsIn }: NonNullable<typeof running>,
    status: InFlight['status'],
  ) => ({
    line: lineWith(flights.map((f) => (f === flight ? status : f.status))),
    facts: factsIn(status),
  });

  return {
    header: {
      title: running?.title ?? headline.title,
      host: site.host,
      verdicts: running ? [] : headline.verdicts,
      line: lineWith(flights.map((f) => f.status)),
      facts: running?.factsIn(running.flight.status) ?? siteFacts(v, site, result, prev, nextAt),
      live: running
        ? {
            checkId: running.flight.checkId,
            byStatus: {
              queued: headIn(running, 'queued'),
              running: headIn(running, 'running'),
              deferred: headIn(running, 'deferred'),
            },
          }
        : null,
      actions: [
        openLatest(!target),
        action('runCheck', 'Run a check now', { id: site.id }),
        ...(target && targetLabel
          ? [
              action(
                'packet',
                targetLabel,
                { checkId: result.id, fixId: target.id },
                { primary: true },
              ),
            ]
          : []),
      ],
    },
    history: gradesByCheck(shown, all.length, zone),
    read: whatTheCheckRead(result),
    grades: {
      title: `Grades, ${numberWord(shown.length)} ${plural(shown.length, 'check', 'checks')}`,
      sub: checksLine(shown, site, zone),
      cards: [
        seoCard(result, prev, zone, v.now),
        aiCard(result, prev, zone, v.now, v.tier !== 'free'),
      ],
      actions: v.gates.exports
        ? [
            // A link, not a request: the Reports page's compare card names the two checks, and says
            // so when the site has only one (F-107).
            {
              ...action('reports', 'Compare any two checks'),
              route: '/reports',
              href: `/reports?site=${encodeURIComponent(site.id)}`,
              method: 'get' as const,
            },
            action(
              'reports',
              'Export',
              {},
              {
                fields: {
                  siteId: site.id,
                  checkId: result.id,
                  kind: 'raw_export',
                  format: RAW_FORMATS[0].format,
                },
              },
            ),
          ]
        : [],
    },
    crawlers: {
      columns: axisLabels(shown, zone),
      dates: shown.map((c) => dayDate(c.finished_at!, zone)),
      rows: crawlerOrder(result).map((r) => {
        const verdicts = shown.map((c) => c.crawlers.find((y) => y.ua === r.ua)?.verdict ?? null);
        return {
          ua: r.ua,
          group: r.group,
          verdicts,
          cause: causeNow(r, v),
          changedNow: verdicts.length > 1 && verdicts.at(-1) !== verdicts.at(-2),
          groupLabel: crawlerGroup(r),
          pagesTested: count(r.pages_measured),
        };
      }),
      note: TAGGED_UA_LINE,
    },
    fixes: {
      title:
        live === null && fresh.length
          ? `Fixes · ${fixes.length}, counting the ${fresh.length} new`
          : `Fixes · ${count(total)}`,
      sub: SITE_COPY.fixesSub(recheckMinutes(result)),
      copyAll:
        v.gates.packets === 'all' && copied.length
          ? {
              label: live === null ? SITE_COPY.copyAll : SITE_COPY.copySome(copied.length, live),
              href: `/api/sites/${encodeURIComponent(site.id)}/fixes-prompt?page=${page}`,
            }
          : null,
      rows,
      proven: provenFixes(v, site.id, result.id),
      pages,
      rest: rest.length
        ? {
            numbers: numberRanges(Array.from({ length: restCount }, (_, i) => shownFixes + i + 1)),
            count: restCount,
            // The sections and the effect of fixes that were not read are not known, so not said.
            title:
              live === null
                ? `${capitalise(numberWord(rest.length))} more: ${listOf(sections.map(([k, n]) => `${n} in ${k}`))}`
                : SITE_COPY.fixPages.more(restCount),
            effect: live === null ? groupPoints(rest) : '',
            // The row sums up fixes not shown, so it has no fix's status: only the plan they need.
            status: allPro ? 'Pro' : '',
            show: action(
              'sitePage',
              live === null ? 'Show all' : SITE_COPY.fixPages.showFirst(FIXES_PER_PAGE),
              { id: site.id },
              { query: '?fixes=all' },
            ),
          }
        : null,
    },
    settings: {
      timeZone: zone,
      rows: [
        {
          label: 'Schedule',
          value: scheduleValue(site, zone, next?.get(site.id) ?? null, v.now),
          mono: false,
          muted: false,
          action: edit('Change', scheduleInputs(site, v.gates.schedule === 'weekly', zone)),
        },
        {
          label: 'Page cap',
          value: `${count(v.account.limits.pages_per_audit)} on ${PLAN_NAMES[v.tier]}${
            result.coverage
              ? ` · ${count(result.coverage.pages_crawled)} crawled${result.status === 'partial' ? ', partial check' : ''}`
              : ''
          }`,
          mono: false,
          muted: false,
          action: null,
        },
        ...(canCompete
          ? [
              {
                label: 'Competitor',
                value: site.competitor_hosts.length ? listOf(site.competitor_hosts) : 'none',
                mono: site.competitor_hosts.length > 0,
                muted: false,
                action: edit(site.competitor_hosts.length ? 'Change' : 'Add', [
                  {
                    kind: 'text',
                    name: 'competitorHosts',
                    type: 'text',
                    ...SITE_COPY.fields.competitors,
                    value: site.competitor_hosts.join(', '),
                    required: false,
                  },
                ]),
              },
            ]
          : []),
        ...(v.gates.stagingAndDeployHooks
          ? [
              {
                label: 'Staging',
                value: staging ? `${staging.host} · ${scheduleCell(staging)}` : 'none',
                mono: Boolean(staging),
                muted: false,
                action: edit(staging ? 'Change' : 'Add', [
                  {
                    kind: 'text',
                    name: 'stagingUrl',
                    type: 'text',
                    ...SITE_COPY.fields.staging,
                    value: staging?.host ?? '',
                    required: false,
                  },
                ]),
              },
              // Shown to the roles that run sites: the address is the credential that starts a check.
              ...(staging && deployHookUrl && manage
                ? [
                    {
                      label: SITE_COPY.deployHook,
                      value: SITE_COPY.deployHookValue(deployHookUrl),
                      mono: true,
                      muted: false,
                      action: null,
                      secret: {
                        address: deployHookUrl,
                        masked: SITE_COPY.deployHookMasked(deployHookUrl),
                        what: SITE_COPY.secret.address,
                        copy: true,
                      },
                    },
                    // How a deploy calls it (note 030).
                    ...[SITE_COPY.deployFrom.vercel, SITE_COPY.deployFrom.netlify].map((p) => ({
                      label: p.label,
                      value: p.value,
                      mono: false,
                      muted: false,
                      action: null,
                    })),
                    {
                      label: SITE_COPY.deployFrom.other.label,
                      value: SITE_COPY.deployFrom.other.value(deployHookUrl),
                      mono: true,
                      muted: false,
                      action: null,
                      secret: {
                        address: deployHookUrl,
                        masked: SITE_COPY.deployHookMasked(deployHookUrl),
                        what: SITE_COPY.secret.command,
                        copy: false,
                      },
                    },
                  ]
                : []),
            ]
          : []),
        ...(publicLink?.public_slug ||
        mintCheckId ||
        // A partial latest check cannot be published: the row says so rather than vanish (D-14).
        (manage && (link.gate !== 'open' || latestHidden || !canPublish))
          ? [
              {
                label: 'Public link',
                value: publicLink?.public_slug
                  ? `crawlmouse.com/r/${publicLink.public_slug}`
                  : link.gate !== 'open'
                    ? SITE_COPY.publicLink[link.gate]
                    : latestHidden
                      ? SITE_COPY.publicLink.hiddenLatest
                      : !canPublish
                        ? SITE_COPY.publicLink.partialLatest
                        : SITE_COPY.publicLink.none,
                mono: Boolean(publicLink?.public_slug),
                muted: false,
                action: publicLink?.public_slug
                  ? action('publicReport', 'Open', { slug: publicLink.public_slug })
                  : null,
                publicLink: {
                  url: publicLink?.public_slug ? siteUrl(`/r/${publicLink.public_slug}`) : null,
                  mintCheckId,
                },
              },
            ]
          : []),
        ...(manage
          ? [
              {
                label: 'Remove this site',
                value: SITE_COPY.removeNote,
                mono: false,
                muted: true,
                action: action(
                  'removeSite',
                  'Remove',
                  { id: site.id },
                  {
                    inputs: [
                      {
                        kind: 'checkbox',
                        name: 'confirm',
                        value: 'remove',
                        label: SITE_COPY.fields.removeConfirm,
                        required: true,
                      },
                    ],
                  },
                ),
              },
            ]
          : []),
      ],
    },
    alerts: {
      rows: siteRules(v.d.alert_rules, site.id).map((r) => ({
        key: r.id,
        label: ALERT_LABELS[r.kind](r.threshold_points),
        verdicts: r.kind === 'crawler_blocked' ? BLOCKING_VERDICTS : [],
        on: r.enabled && !ruleSoon(r.kind, features),
        soon: ruleSoon(r.kind, features),
        fired:
          r.last_fired_at && r.last_fired_check_id && siteChecks.has(r.last_fired_check_id)
            ? `fired ${weekdayTimeZoned(r.last_fired_at, zone)}`
            : null,
        extra:
          !r.enabled && r.kind === 'any_change' && contentNow.length
            ? contentNow.map((c) => `${c.summary}, ${weekday(c.detected_at, zone)}`).join('; ')
            : null,
        toggle: action(
          'alertRules',
          ALERT_LABELS[r.kind](r.threshold_points),
          { id: site.id },
          {
            fields: { rule: r.kind, enabled: String(!r.enabled) },
          },
        ),
      })),
      foot: SITE_COPY.alertsFoot(to),
    },
  };
}

/**
 * The rules that apply to one site: each account-level rule, or in its place the site's own row of
 * that kind (CC-28 D8, `PUT /api/sites/[id]/alert-rules`), then any kind the site alone has.
 */
function siteRules<R extends { site_id: string | null; kind: string }>(
  rules: readonly R[],
  siteId: string,
): R[] {
  const own = rules.filter((r) => r.site_id === siteId);
  const account = rules.filter((r) => r.site_id === null);
  return [
    ...account.map((r) => own.find((o) => o.kind === r.kind) ?? r),
    ...own.filter((o) => !account.some((r) => r.kind === o.kind)),
  ];
}

/** A site whose first check has not ended with a result, as its page shows it (D8). */
export interface FirstCheckView {
  shell: ShellView;
  title: string;
  /** "Tue 10 Nov · First check running · 42 pages read so far". */
  line: string;
  state: FirstCheckState;
  body: string;
  /** Watch the check while it has one under way; run one again when it failed or never ran. */
  actions: ActionView[];
  /** Beside the head: where the check is, or what happened to it; null before any check. */
  facts: SiteFacts | null;
  /**
   * The check under way, and what `firstCheckText` takes besides it, so the browser can say where
   * the check is from a later answer about it; null with none under way.
   */
  live: ({ checkId: string } & FirstCheckBase) | null;
}

export type SitePageView =
  | { kind: 'site'; site: SiteView }
  | { kind: 'first_check'; first: FirstCheckView };

/**
 * The site page: the site's view once a check has ended with a result, otherwise its first check
 * as it stands at `viewer.now`, read from that check's own record.
 */
export function sitePage(
  d: AccountDataset,
  viewer: Viewer,
  siteId: string,
  next?: NextChecks,
  options: SiteOptions = {},
): SitePageView {
  const v = viewAt(d, viewer);
  const site = v.d.sites.find((s) => s.id === siteId);
  if (!site) throw new Error(`Site ${siteId} is not the viewer’s at ${viewer.now}`);
  if (resultChecks(v, site.id).length)
    return { kind: 'site', site: siteView(d, viewer, siteId, next, options) };

  const t = instant(viewer.now);
  const latest = d.checks
    .filter((c) => c.site_id === site.id && instant(c.queued_at) <= t)
    .sort((a, b) => instant(a.queued_at) - instant(b.queued_at))
    .at(-1);
  const base = { zone: zoneOf(v), siteAddedAt: site.created_at };
  const { state, line, facts } = firstCheckText(base, { now: v.now, check: latest ?? null });
  const copy = SITE_COPY.firstCheck;
  const again = state === 'failed' || state === 'none';
  return {
    kind: 'first_check',
    first: {
      shell: accountShellView(v, 'Sites', { role: readerRole(v) ?? 'developer' }),
      title: site.host,
      line,
      state,
      body: state === 'failed' ? copy.failedBody : state === 'none' ? copy.noneBody : copy.body,
      actions: again
        ? [action('runCheck', 'Run a check now', { id: site.id }, { primary: true })]
        : [action('openAudit', copy.watch, { checkId: latest!.id }, { primary: true })],
      facts,
      live: latest && !again ? { checkId: latest.id, ...base } : null,
    },
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The site page's "Fixed, and proven" list (`SiteView.fixes.proven`). */
function provenFixes(
  v: AccountView,
  siteId: string,
  latestId: string,
): SiteView['fixes']['proven'] {
  const now = Date.parse(v.now);
  const standing = v.d.fixes
    .filter((f) => f.site_id === siteId)
    .flatMap((f) => {
      const proof = standingProof(v.d, f.id, v.now);
      return proof ? [{ f, proof }] : [];
    });
  const kept = standing
    .filter(
      ({ proof }) =>
        proof.checkId === latestId || now - Date.parse(proof.at) <= PROOF_DAYS * DAY_MS,
    )
    .sort((a, b) => Date.parse(b.proof.at) - Date.parse(a.proof.at) || a.f.number - b.f.number);
  if (!kept.length) return null;
  // Which fix a limited plan's card is for is the first proven one, which a read that left proven
  // fixes out may not hold: then no row says more than its link.
  const { proven: unread } = v.fixesLeftOut[siteId] ?? { proven: false };
  return {
    title: PROOF_LINK,
    bound: unread
      ? SITE_COPY.provenCap(FIXES_PER_PAGE)
      : kept.length < standing.length
        ? SITE_COPY.provenBound(PROOF_DAYS)
        : null,
    rows: kept.map(({ f, proof }) => {
      const verified = { check_id: proof.checkId, at: proof.at };
      const allowed = v.gates.fixProofs;
      const shown =
        (allowed === 'all' || !unread) &&
        proofShown(v.d, findCheck(v.d, proof.checkId), f.id, allowed);
      return {
        key: f.id,
        title: f.title,
        lines: shown ? proofLines(v.d, f, verified) : null,
        link: { label: PROOF_LINK, href: proofHref(proof) },
      };
    }),
  };
}
