/**
 * How the account screens read a site's checks: grades, moves between two checks, the history axis,
 * crawler verdicts by check, and when the next check runs. Shared by the dashboard and the site page
 * so the two cannot disagree about the same check.
 */
import {
  instant,
  technicalSeoShown,
  type Check,
  type CrawlerResult,
  type Site,
  type Verdict,
} from '@crawlmouse/types/v2';
import {
  calendarDays,
  dayDate,
  dayMonth,
  hourMinute,
  hourMinuteZoned,
  nextMonthly,
  nextWeekly,
  weekday,
  weekdayTimeZoned,
} from '../format';
import { toneOf, wholeScore } from '../letters';
import { isAi, isBlocked } from '../sentences';
import { numberWord } from '../words';
import type { AccountView } from './account';
import { aiEstimate, ESTIMATED } from './ai-estimate';

export interface GradeCell {
  letter: string;
  /** The whole number beside the letter (`wholeScore`), never the record's own decimals. */
  score: number;
  tone: 'default' | 'bad';
  /** An estimate for a check whose letter was withheld (`aiEstimate`); absent for a given grade. */
  estimated?: true;
}

/** "B 79", or "B+ 83 estimated". */
export const gradeText = (g: GradeCell): string =>
  [g.letter, g.score, g.estimated ? ESTIMATED : null].filter((x) => x !== null).join(' ');

/** The same as a segment writes it: "B · 79", or "B+ · 83 · estimated". */
export const gradeDots = (g: GradeCell): string =>
  [g.letter, g.score, g.estimated ? ESTIMATED : null].filter((x) => x !== null).join(' · ');

const WEEKDAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** The account's zone, the one clock every account screen reads (D4). */
export const zoneOf = (v: AccountView) => v.account.timezone;

/** `c` with its Technical SEO grade as it may be shown (`technicalSeoShown`): empty for a refused crawl. */
export const checkShown = (c: Check): Check => {
  const shown = technicalSeoShown(c.technical_seo);
  return shown === c.technical_seo ? c : { ...c, technical_seo: shown };
};

/** The Technical SEO grade a screen shows; null when the check gave none or withheld it. */
export const seoOf = (c: Check): GradeCell | null => {
  const t = technicalSeoShown(c.technical_seo);
  return t?.grade && t.score !== null
    ? { letter: t.grade, score: wholeScore(t.score), tone: toneOf(t.grade) }
    : null;
};

/** The AI readability grade a screen shows: the check's own, or the estimate of a withheld one. */
export const aiOf = (c: Check): GradeCell | null => {
  const e = aiEstimate(c);
  if (!e) return aiGivenOf(c);
  return {
    letter: e.letter,
    score: wholeScore(e.score),
    tone: toneOf(e.letter),
    ...(e.estimated && { estimated: true as const }),
  };
};

/**
 * The AI readability grade the check gave, never an estimate: what two checks are compared by, since
 * an estimate beside a measured score would read as a move of the site.
 */
export const aiGivenOf = (c: Check): GradeCell | null => {
  const a = c.ai_readability;
  return a && !a.withheld && a.grade && a.total !== null
    ? { letter: a.grade, score: wholeScore(a.total), tone: toneOf(a.grade) }
    : null;
};

/** Both grades, the condition for a site to count in "Health, all sites" (D5). */
export const bothGrades = (c: Check) => seoOf(c) !== null && aiOf(c) !== null;

/**
 * "−1", "+3", "no change": a score's move, with the minus sign the locked screens print. Both are
 * whole numbers as they are shown (`GradeCell`), so the move always agrees with them.
 */
export function move(from: number, to: number): string {
  const n = to - from;
  return n === 0 ? 'no change' : n > 0 ? `+${n}` : `−${-n}`;
}

/**
 * A history's labels, one form at every check (QA dashboard walk D-25): the day and month in the
 * account's zone ("24 Oct"), and, where two of the checks fall on one day there, each check's time
 * as well ("24 Nov", "02:39"). Day and time are kept apart so a narrow axis can set them on two
 * lines. What this does not tell apart: two checks in one minute, the hour repeated when clocks go
 * back, and the same day a year apart (no year is shown).
 */
export function checkLabels(
  checks: readonly Check[],
  zone: string,
): { date: string; time: string | null }[] {
  const days = checks.map((c) => dayMonth(c.finished_at!, zone));
  const sameDay = new Set(days).size < days.length;
  return checks.map((c, i) => ({
    date: days[i]!,
    time: sameDay ? hourMinute(c.finished_at!, zone) : null,
  }));
}

/** A history's labels on one line each: "24 Oct", or "24 Nov 02:39" (`checkLabels`). */
export function axisLabels(checks: readonly Check[], zone: string): string[] {
  return checkLabels(checks, zone).map((l) => (l.time ? `${l.date} ${l.time}` : l.date));
}

/** Search engines first, then the AI crawlers, in the order the check lists them. */
export const crawlerOrder = (c: Check): CrawlerResult[] => [
  ...c.crawlers.filter((x) => !isAi(x)),
  ...c.crawlers.filter(isAi),
];

/**
 * Labels for one value per check, read aloud as runs: "41 at checks 1 to 5, then 22 at check 6",
 * "blocked by a rule at all six checks", "allowed at both checks".
 */
export function readRuns(labels: readonly string[]): string {
  const runs: { label: string; n: number }[] = [];
  for (const l of labels) {
    const last = runs.at(-1);
    if (last && last.label === l) last.n++;
    else runs.push({ label: l, n: 1 });
  }
  if (runs.length === 1) {
    const n = labels.length;
    return n === 1
      ? `${runs[0]!.label} at the one check`
      : n === 2
        ? `${runs[0]!.label} at both checks`
        : `${runs[0]!.label} at all ${numberWord(n)} checks`;
  }

  let at = 0;
  return runs
    .map((r) => {
      const from = at + 1;
      at += r.n;
      return r.n === 1 ? `${r.label} at check ${from}` : `${r.label} at checks ${from} to ${at}`;
    })
    .join(', then ');
}

/** The verdicts a crawler had at each check (null where a check did not test it). */
export const verdictsAcross = (ua: string, checks: readonly Check[]): (Verdict | null)[] =>
  checks.map((c) => c.crawlers.find((x) => x.ua === ua)?.verdict ?? null);

/** How many AI crawlers a check found blocked, of how many, and the blocking verdicts it counted. */
export function blockedOf(c: Check) {
  const ai = c.crawlers.filter(isAi);
  const hit = ai.filter((x) => isBlocked(x.verdict));
  return { blocked: hit.length, of: ai.length, verdicts: [...new Set(hit.map((x) => x.verdict))] };
}

/**
 * "weekly, Fri", "monthly, first Fri", "on each deploy", "not scheduled", "paused". A monthly check
 * runs on the first such weekday of the month (`next_check_after`), so the cell says so (F-115).
 */
export function scheduleCell(s: Site): string {
  if (s.paused) return 'paused';
  if (!s.schedule) return 'not scheduled';
  if (s.schedule.cadence === 'on_deploy') return 'on each deploy';
  const day = WEEKDAYS[s.schedule.iso_weekday!];
  return s.schedule.cadence === 'monthly' ? `monthly, first ${day}` : `weekly, ${day}`;
}

/**
 * When the next timed check runs, "Fri 6 Nov around 06:00" (FACTS H4: scheduled checks spread
 * over a window that starts at the chosen hour), or null for a site that is not timed.
 */
export function nextCheck(
  s: Site,
  v: AccountView,
  dayDateOf: (ts: string) => string,
): string | null {
  const sch = s.schedule;
  if (s.paused || !sch || (sch.cadence !== 'weekly' && sch.cadence !== 'monthly')) return null;
  // Free runs monthly whatever the saved cadence, as claim_due_sites does (questions Q4).
  const cadence = v.gates.schedule === 'monthly_first_site_only' ? 'monthly' : sch.cadence;
  const at = (cadence === 'weekly' ? nextWeekly : nextMonthly)(
    { iso_weekday: sch.iso_weekday!, hour_local: sch.hour_local! },
    v.now,
    zoneOf(v),
  );
  return `${dayDateOf(at)} around ${hourMinuteZoned(at, zoneOf(v))}`;
}

/** "today 06:02", or "Thu 18:23" for an earlier day. */
export function whenAgo(ts: string, v: AccountView): string {
  const zone = zoneOf(v);
  return calendarDays(ts, v.now, zone) === 0
    ? `today ${hourMinuteZoned(ts, zone)}`
    : weekdayTimeZoned(ts, zone);
}

export const byFinish = (a: Check, b: Check) => instant(a.finished_at!) - instant(b.finished_at!);

/**
 * A weekday names the earlier check only when it cannot mean another: the check is under a week
 * before now, and the newest result (when it is a different check) fell on another weekday.
 */
export function weekdayAmbiguous(
  prev: string,
  newest: string | null,
  now: string,
  zone: string,
): boolean {
  return (
    calendarDays(prev, now, zone) >= 7 ||
    (newest !== null && weekday(newest, zone) === weekday(prev, zone))
  );
}

/**
 * "Thu", or "Thu 29 Oct" when a weekday could be read as another day (`weekdayAmbiguous`): how a
 * grade's move names the check it is measured from (F-302).
 */
export function sinceDay(prev: string, newest: string | null, now: string, zone: string): string {
  return weekdayAmbiguous(prev, newest, now, zone) ? dayDate(prev, zone) : weekday(prev, zone);
}
