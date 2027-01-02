/**
 * The proof report as data (issue #647): a pure mapper from what the record holds about one site over
 * one period. It queries nothing. `lib/v2/reports/proof-record.ts` fills its input from an account's
 * stored rows; `lib/fixtures/v2/proof.ts` fills it for the previews. What only stored rows can say (the
 * days a look is recorded for, what the last audit read) is in `stored`, and a record without it is the
 * example's.
 */
import { wholeScore } from '../letters';
import type { Verdict } from '@crawlmouse/types/v2';
import { PROOF_REPORT_COPY as COPY } from '../copy/proof-reports';
import { calendarDays, dayDate, dayDateTime, dayMonth, listOf, monthLong } from '../format';
import { capitalise, count, numberWord, plural } from '../words';

export interface RecordGrade {
  letter: string;
  score: number;
}

export interface RecordAudit {
  at: string;
  technicalSeo: RecordGrade | null;
  aiReadability: RecordGrade | null;
  /** The grade version it was graded at: grades of two versions are not compared (view/site.ts). */
  version?: string;
  /** Set when a job of the audit did not finish. */
  partial?: boolean;
}

/** How an incident ended, as `incidents.close_reason` names it. */
export type RecordEnd = 'recovered' | 'accepted' | 'superseded';

/** An incident opening, or its end; the two share `incident`. An end that says no `how` is a recovery. */
export type RecordEvent =
  | {
      kind: 'incident';
      incident: string;
      at: string;
      what: string;
      /** The same in a few words, for a sentence that says since when: "ChatGPT-User blocked". */
      short: string | null;
      verdicts: readonly Verdict[];
    }
  | { kind: 'recovery'; incident: string; at: string; how?: RecordEnd };

/** What a stored record says of its own coverage, which the example has no rows for. */
export interface StoredCoverage {
  /** The days of the period watching is counted over: today is left out until a look has read the site. */
  days: number;
  /** Of the days with a look, those on which only robots.txt was read. */
  robotsOnlyDays: number;
  /** What the period's last full audit read of what it found. */
  lastRead: { at: string; read: number; found: number } | null;
  /** The pages on the site's watch list now; null for a past month, whose list is not kept. */
  watchList: number | null;
}

export interface ProofRecord {
  id: string;
  host: string;
  zone: string;
  /** Both ends included. */
  period: { from: string; to: string };
  madeAt: string;
  /** Full audits, any order: the last before the period is what the period is compared with. */
  audits: readonly RecordAudit[];
  /** An instant in each day no look read the site; null when no look is recorded in the period at all. */
  missedLooks: readonly string[] | null;
  /** The example's pages; a stored record says what was read in `stored`. */
  pages?: { watched: number; total: number };
  stored?: StoredCoverage;
  originals: readonly { fix: string; title: string; at: string; measured: string }[];
  rechecks: readonly { fix: string; at: string; resolved: boolean; measured: string }[];
  events: readonly RecordEvent[];
}

export interface ProofStandRow {
  label: string;
  value: string;
  note: string | null;
}

export interface ProofFixRow {
  key: string;
  fix: string;
  before: string;
  after: string;
  proven: string;
}

export interface ProofIncidentRow {
  key: string;
  started: string;
  what: string;
  verdicts: Verdict[];
  lasted: string;
  state: { state: 'ok' | 'bad'; label: string };
}

export interface ProofReport {
  id: string;
  host: string;
  /** "December", or "1 Dec to 14 Jan" for a period that is not in one month. */
  name: string;
  /** "Tue 1 Dec to Mon 28 Dec". */
  period: string;
  made: string;
  title: string;
  /** The period, that its one audit has none to compare with, then any incident still open at its end. */
  lead: string;
  /** The verdicts the lead's "blocked" rests on: the open incident's it names (FACTS I2). */
  leadVerdicts: Verdict[];
  stands: { title: string; rows: ProofStandRow[] };
  /** Null with fewer than two audits, or no grade in any: there is nothing to draw. */
  chart: {
    labels: string[];
    dates: string[];
    seo: (number | null)[];
    ai: (number | null)[];
    caption: string;
  } | null;
  /** What stands in the chart's place when it is null. */
  chartNote: string;
  fixes: ProofFixRow[];
  incidents: ProofIncidentRow[];
  notMeasured: string[];
}

const HOUR = 60 * 60 * 1000;
/** "A- 88", and "B+ 83" for 83.99: a score is never rounded into the next letter. */
const score = (g: RecordGrade) => `${g.letter} ${wholeScore(g.score)}`;
/** The most days a sentence names one by one; more are counted. */
const DAYS_NAMED = 3;
const byTime = <T extends { at: string }>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

/** "2 days", "3 hours", "less than an hour". */
function lasted(from: string, to: string): string {
  const hours = Math.floor((Date.parse(to) - Date.parse(from)) / HOUR);
  if (hours < 1) return 'less than an hour';
  if (hours < 24) return `${hours} ${plural(hours, 'hour', 'hours')}`;
  const d = Math.floor(hours / 24);
  return `${count(d)} ${plural(d, 'day', 'days')}`;
}

/**
 * The last audit's grade, and the first one of the same grade version it is compared with. When the
 * last audit withheld it, there is no grade now, and `last` is the latest one that was given.
 */
function movement(audits: readonly RecordAudit[], key: 'technicalSeo' | 'aiReadability') {
  const latest = audits.at(-1);
  const graded = audits
    .filter((a) => a.version === latest?.version)
    .flatMap((a) => (a[key] ? [{ at: a.at, grade: a[key] }] : []));
  const now = latest?.[key] ? graded.at(-1)! : null;
  return {
    now,
    was: now && graded.length > 1 ? graded[0]! : null,
    last: now ? null : (graded.at(-1) ?? null),
  };
}

function standRow(label: string, m: ReturnType<typeof movement>, zone: string): ProofStandRow {
  return {
    label,
    value: m.now ? score(m.now.grade) : COPY.notGraded,
    note: m.was
      ? `was ${score(m.was.grade)} on ${dayDate(m.was.at, zone)}`
      : m.last
        ? `last graded ${score(m.last.grade)} on ${dayDate(m.last.at, zone)}`
        : null,
  };
}

function gradeClause(host: string, m: ReturnType<typeof movement>): string {
  if (m.last) return `${host} was not graded for AI readability at its last full audit`;
  if (!m.now) return `${host} was not graded for AI readability`;
  if (!m.was) return `${host} was graded ${m.now.grade.letter} for AI readability`;
  if (m.was.grade.letter === m.now.grade.letter)
    return `${host} stayed at ${m.now.grade.letter} for AI readability`;
  return `${host} went from ${m.was.grade.letter} to ${m.now.grade.letter} for AI readability`;
}

/** "One incident is still open: ChatGPT-User blocked since Sun 27 Dec."; null when none is. */
function openSentence(
  open: readonly { at: string; short: string | null }[],
  zone: string,
): string | null {
  const [first] = open;
  if (first === undefined) return null;
  const n = open.length;
  const said = `${capitalise(numberWord(n))} ${plural(n, 'incident is', 'incidents are')} still open`;
  const since = `since ${dayDate(first.at, zone)}.`;
  if (first.short === null) return n === 1 ? `${said} ${since}` : `${said}, the first ${since}`;
  return `${said}${n === 1 ? ':' : '; the first is:'} ${first.short} ${since}`;
}

/** The example's pages and missed days, in the board's words. */
function exampleGaps(r: ProofRecord, n: number, zone: string, missed: readonly string[]): string[] {
  const { watched, total } = r.pages!;
  return [
    COPY.crawlersNotMeasured,
    [
      `${count(watched)} of ${count(total)} pages were watched daily`,
      n === 0
        ? 'no full audit was run'
        : `all ${count(total)} were read in the ${numberWord(n)} full ${plural(n, 'audit', 'audits')}`,
    ].join('; ') + '.',
    ...(missed.length
      ? [
          `${listOf(missed.map((at) => dayDate(at, zone)))} ${plural(missed.length, 'was', 'were')} not checked.`,
        ]
      : []),
  ];
}

/** What a stored record did not measure, each line from its rows. */
function storedGaps(
  s: StoredCoverage,
  audits: readonly RecordAudit[],
  /** The last audit before the period, when its grade version keeps it from being compared. */
  otherVersion: RecordAudit | null,
  zone: string,
  missed: readonly string[] | null,
): string[] {
  const n = audits.length;
  const ofAudits = (k: number) =>
    n === 1 ? 'the one full audit' : `${count(k)} of the ${count(n)} full audits`;
  const withheld = (label: string, key: 'technicalSeo' | 'aiReadability') => {
    const k = audits.filter((a) => a[key] === null).length;
    return k ? [`${label} was not graded at ${ofAudits(k)}.`] : [];
  };
  const partial = audits.filter((a) => a.partial).length;
  const latest = audits.at(-1);
  const since = audits.find((a) => a.version === latest?.version);
  const regraded = since !== undefined && since !== audits[0];
  const read = s.lastRead;
  return [
    ...(n ? [COPY.crawlersNotMeasured] : ['No full audit was run, so no grade was measured.']),
    ...(read
      ? [
          `The last full audit, on ${dayDate(read.at, zone)}, read ${
            read.read === read.found
              ? `all ${count(read.found)} ${plural(read.found, 'page', 'pages')} it found.`
              : `${count(read.read)} of the ${count(read.found)} pages it found.`
          }`,
        ]
      : []),
    ...(partial ? [`${capitalise(ofAudits(partial))} did not finish every part.`] : []),
    ...withheld(COPY.seo, 'technicalSeo'),
    ...withheld(COPY.ai, 'aiReadability'),
    ...(regraded
      ? [
          `How grades are worked out changed in this period, so a grade is compared only from ${dayDate(since.at, zone)}.`,
        ]
      : since && otherVersion
        ? [
            `How grades are worked out changed after the full audit on ${dayDate(otherVersion.at, zone)}, so a grade is compared only from ${dayDate(since.at, zone)}.`,
          ]
        : []),
    ...(s.watchList === null
      ? []
      : [
          s.watchList === 0
            ? 'No page is on the site’s watch list.'
            : `${count(s.watchList)} ${plural(s.watchList, 'page is', 'pages are')} on the site’s watch list.`,
        ]),
    ...(missed === null
      ? ['No look between full audits is recorded in this period.']
      : missed.length > DAYS_NAMED
        ? [
            `No look that read the site is recorded on ${count(missed.length)} of ${count(s.days)} days.`,
          ]
        : missed.length
          ? [
              `No look that read the site is recorded on ${listOf(missed.map((at) => dayDate(at, zone)))}.`,
            ]
          : []),
    ...(s.robotsOnlyDays
      ? [
          `On ${count(s.robotsOnlyDays)} ${plural(s.robotsOnlyDays, 'day', 'days')} only robots.txt was read.`,
        ]
      : []),
  ];
}

export function proofFromRecord(r: ProofRecord): ProofReport {
  const { zone, period } = r;
  const until = Date.parse(period.to);
  const within = (at: string) =>
    Date.parse(at) >= Date.parse(period.from) && Date.parse(at) <= until;

  // The last audit before the period, which it is compared with, then the period's own. It is left out
  // when it was graded at another version than the period's last, or the period has none to compare.
  const audits = byTime(r.audits).filter((a) => Date.parse(a.at) <= until);
  const own = audits.filter((a) => within(a.at));
  const before = audits.filter((a) => !within(a.at)).at(-1) ?? null;
  const comparable = before !== null && before.version === own.at(-1)?.version;
  const shown = own.length && comparable ? [before, ...own] : own;
  const seo = movement(shown, 'technicalSeo');
  const ai = movement(shown, 'aiReadability');

  const oneMonth =
    dayMonth(period.from, zone).split(' ')[1] === dayMonth(period.to, zone).split(' ')[1] &&
    calendarDays(period.from, period.to, zone) < 31;
  const name = oneMonth
    ? monthLong(period.to, zone)
    : `${dayMonth(period.from, zone)} to ${dayMonth(period.to, zone)}`;

  // A fix is proven by its latest re-check in the period, so one that came back is not listed.
  const fixes = r.originals.flatMap((o) => {
    const last = byTime(r.rechecks.filter((c) => c.fix === o.fix && within(c.at))).at(-1);
    return last?.resolved ? [{ o, last }] : [];
  });
  fixes.sort((a, b) => Date.parse(a.last.at) - Date.parse(b.last.at));

  // An incident belongs to the period if any of it was in it: opened by its end, not over before it.
  const incidents = byTime(r.events).flatMap((e) => {
    if (e.kind !== 'incident' || Date.parse(e.at) > until) return [];
    const end = r.events.find(
      (x): x is Extract<RecordEvent, { kind: 'recovery' }> =>
        x.kind === 'recovery' && x.incident === e.incident && Date.parse(x.at) <= until,
    );
    return end && Date.parse(end.at) < Date.parse(period.from) ? [] : [{ e, end: end ?? null }];
  });

  const open = incidents.filter(({ end }) => end === null).map(({ e }) => e);

  const daysIn = r.stored?.days ?? calendarDays(period.from, period.to, zone) + 1;
  const missed =
    r.missedLooks && byTime(r.missedLooks.filter(within).map((at) => ({ at }))).map((m) => m.at);
  const proven =
    fixes.length === 0
      ? 'no fix was proven'
      : `${count(fixes.length)} ${plural(fixes.length, 'fix was', 'fixes were')} proven`;
  const n = shown.length;
  const when = oneMonth ? `In ${name}` : `From ${name}`;
  const drawn = n > 1 && shown.some((a) => a.technicalSeo ?? a.aiReadability);

  return {
    id: r.id,
    host: r.host,
    name,
    period: `${dayDate(period.from, zone)} to ${dayDate(period.to, zone)}`,
    made: dayDate(r.madeAt, zone),
    title:
      n === 0
        ? `${when}, no full audit of ${r.host} was run.`
        : `${when}, ${gradeClause(r.host, ai)}, and ${proven}.`,
    lead: [
      `It covers ${dayDate(period.from, zone)} to ${dayDate(period.to, zone)}.`,
      n === 1 && before === null ? COPY.noEarlier : null,
      openSentence(open, zone),
    ]
      .filter(Boolean)
      .join(' '),
    leadVerdicts: [...(open[0]?.verdicts ?? [])],
    stands: {
      title: COPY.stands,
      rows: [
        standRow(COPY.seo, seo, zone),
        standRow(COPY.ai, ai, zone),
        {
          label: COPY.watched,
          value: missed
            ? `${count(daysIn - missed.length)} of ${count(daysIn)} days`
            : COPY.notRecorded,
          note: null,
        },
      ],
    },
    chart: !drawn
      ? null
      : {
          labels: shown.map((a) => dayMonth(a.at, zone)),
          dates: shown.map((a) => dayDate(a.at, zone)),
          seo: shown.map((a) => (a.technicalSeo ? wholeScore(a.technicalSeo.score) : null)),
          ai: shown.map((a) => (a.aiReadability ? wholeScore(a.aiReadability.score) : null)),
          caption: `${COPY.seo} and ${COPY.ai} at each of the ${numberWord(n)} full audits`,
        },
    chartNote: n === 0 ? COPY.noAudit : n === 1 ? COPY.noChart : COPY.noGrade,
    fixes: fixes.map(({ o, last }) => ({
      key: o.fix,
      fix: o.title,
      before: o.measured,
      after: last.measured,
      proven: dayDate(last.at, zone),
    })),
    incidents: incidents.map(({ e, end }) => ({
      key: e.incident,
      started: dayDateTime(e.at, zone),
      what: e.what,
      verdicts: [...e.verdicts],
      lasted: end
        ? capitalise(lasted(e.at, end.at))
        : `${capitalise(lasted(e.at, period.to))} so far`,
      state: end
        ? { state: 'ok', label: COPY[end.how ?? 'recovered'] }
        : { state: 'bad', label: COPY.stillOpen },
    })),
    notMeasured: r.stored
      ? storedGaps(r.stored, shown, comparable ? null : before, zone, missed)
      : exampleGaps(r, n, zone, missed ?? []),
  };
}
