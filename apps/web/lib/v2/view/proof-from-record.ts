/**
 * The proof report as data (issue #647): a pure mapper from what the record holds about one site over
 * one period. It queries nothing. Its input is shaped after where each part will be read from, so the
 * wiring fills `ProofRecord` and changes nothing here:
 * - `events`: a site's incidents and recoveries, from `readEvents`;
 * - `originals` and `rechecks`: what a fix measured when found, and at each re-check since, from
 *   `fix_originals` and `fix_rechecks`;
 * - `audits`: each full audit's two grades, from the whole record (`lib/v2/whole-record.ts`).
 * Until then `lib/fixtures/v2/proof.ts` is its only source.
 */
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
}

/** An incident opening, or the recovery that ends it; the two share `incident`. */
export type RecordEvent =
  | {
      kind: 'incident';
      incident: string;
      at: string;
      what: string;
      /** The same in a few words, for a sentence that says since when: "ChatGPT-User blocked". */
      short: string;
      verdicts: readonly Verdict[];
    }
  | { kind: 'recovery'; incident: string; at: string };

export interface ProofRecord {
  id: string;
  host: string;
  zone: string;
  /** Both ends included. */
  period: { from: string; to: string };
  madeAt: string;
  /** Full audits, any order: the last before the period is what the period is compared with. */
  audits: readonly RecordAudit[];
  /** The scheduled daily looks that were missed. */
  missedLooks: readonly string[];
  pages: { watched: number; total: number };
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
  /** The period, then any incident still open at its end. */
  lead: string;
  /** The verdicts the lead's "blocked" rests on: the open incident's it names (FACTS I2). */
  leadVerdicts: Verdict[];
  stands: { title: string; rows: ProofStandRow[] };
  /** Null with fewer than two audits: there is nothing to draw between. */
  chart: {
    labels: string[];
    dates: string[];
    seo: (number | null)[];
    ai: (number | null)[];
    caption: string;
  } | null;
  fixes: ProofFixRow[];
  incidents: ProofIncidentRow[];
  notMeasured: string[];
}

const HOUR = 60 * 60 * 1000;
const score = (g: RecordGrade) => `${g.letter} ${g.score.toFixed(1)}`;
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

/** The first and the last of the audits that gave this grade, when they differ. */
function movement(audits: readonly RecordAudit[], key: 'technicalSeo' | 'aiReadability') {
  const graded = audits.flatMap((a) => (a[key] ? [{ at: a.at, grade: a[key] }] : []));
  const now = graded.at(-1) ?? null;
  return { now, was: graded.length > 1 ? graded[0]! : null };
}

function standRow(label: string, m: ReturnType<typeof movement>, zone: string): ProofStandRow {
  return {
    label,
    value: m.now ? score(m.now.grade) : COPY.notGraded,
    note: m.was ? `was ${score(m.was.grade)} on ${dayDate(m.was.at, zone)}` : null,
  };
}

function gradeClause(host: string, m: ReturnType<typeof movement>): string {
  if (!m.now) return `${host} was not graded for AI readability`;
  if (!m.was) return `${host} was graded ${m.now.grade.letter} for AI readability`;
  if (m.was.grade.letter === m.now.grade.letter)
    return `${host} stayed at ${m.now.grade.letter} for AI readability`;
  return `${host} went from ${m.was.grade.letter} to ${m.now.grade.letter} for AI readability`;
}

/** "One incident is still open: ChatGPT-User blocked since Sun 27 Dec."; null when none is. */
function openSentence(open: readonly { at: string; short: string }[], zone: string): string | null {
  const [first] = open;
  if (first === undefined) return null;
  const n = open.length;
  const said = `${capitalise(numberWord(n))} ${plural(n, 'incident is', 'incidents are')} still open`;
  return `${said}${n === 1 ? ':' : '; the first is:'} ${first.short} since ${dayDate(first.at, zone)}.`;
}

export function proofFromRecord(r: ProofRecord): ProofReport {
  const { zone, period } = r;
  const until = Date.parse(period.to);
  const within = (at: string) =>
    Date.parse(at) >= Date.parse(period.from) && Date.parse(at) <= until;

  // The last audit before the period, which it is compared with, then the period's own.
  const audits = byTime(r.audits).filter((a) => Date.parse(a.at) <= until);
  const compared = audits.filter((a) => !within(a.at)).at(-1);
  const shown = [...(compared ? [compared] : []), ...audits.filter((a) => within(a.at))];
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
      (x) => x.kind === 'recovery' && x.incident === e.incident && Date.parse(x.at) <= until,
    );
    return end && Date.parse(end.at) < Date.parse(period.from) ? [] : [{ e, end: end ?? null }];
  });

  const open = incidents.filter(({ end }) => end === null).map(({ e }) => e);

  const daysIn = calendarDays(period.from, period.to, zone) + 1;
  const missed = byTime(r.missedLooks.filter(within).map((at) => ({ at }))).map((m) => m.at);
  const proven =
    fixes.length === 0
      ? 'no fix was proven'
      : `${count(fixes.length)} ${plural(fixes.length, 'fix was', 'fixes were')} proven`;
  const n = shown.length;

  return {
    id: r.id,
    host: r.host,
    name,
    period: `${dayDate(period.from, zone)} to ${dayDate(period.to, zone)}`,
    made: dayDate(r.madeAt, zone),
    title: `${oneMonth ? `In ${name}` : `From ${name}`}, ${gradeClause(r.host, ai)}, and ${proven}.`,
    lead: [
      `It covers ${dayDate(period.from, zone)} to ${dayDate(period.to, zone)}.`,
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
          value: `${count(daysIn - missed.length)} of ${count(daysIn)} days`,
          note: null,
        },
      ],
    },
    chart:
      n < 2
        ? null
        : {
            labels: shown.map((a) => dayMonth(a.at, zone)),
            dates: shown.map((a) => dayDate(a.at, zone)),
            seo: shown.map((a) => a.technicalSeo?.score ?? null),
            ai: shown.map((a) => a.aiReadability?.score ?? null),
            caption: `${COPY.seo} and ${COPY.ai} at each of the ${numberWord(n)} full audits`,
          },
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
      state: end ? { state: 'ok', label: COPY.recovered } : { state: 'bad', label: COPY.stillOpen },
    })),
    notMeasured: [
      COPY.crawlersNotMeasured,
      [
        `${count(r.pages.watched)} of ${count(r.pages.total)} pages were watched daily`,
        n === 0
          ? 'no full audit was run'
          : `all ${count(r.pages.total)} were read in the ${numberWord(n)} full ${plural(n, 'audit', 'audits')}`,
      ].join('; ') + '.',
      ...(missed.length
        ? [
            `${listOf(missed.map((at) => dayDate(at, zone)))} ${plural(missed.length, 'was', 'were')} not checked.`,
          ]
        : []),
    ],
  };
}
