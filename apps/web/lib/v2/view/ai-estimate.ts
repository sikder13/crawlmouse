/**
 * The AI readability grade a withheld check can still show (issue #594). The engine withholds the
 * letter when a part of its total has no point score, though the record keeps the range that part
 * could take. When crawler access was scored and the parts missing are Readable or Signals, the
 * total has a lowest and a highest value, and an estimate between them. An estimate is shown only
 * where those two are close (`ESTIMATE_MAX_WIDTH`). The stored check stays withheld; each screen that
 * shows the grade reads it here, so no two can differ.
 */
import { scoredCrawlersMeasured, type Check, type WithheldReason } from '@crawlmouse/types/v2';
import { percent } from '../format';
import { letterFor } from '../letters';
import { aiWithheldSummary } from '../sentences';
import { count, plural } from '../words';

/** The fewest pages measured for text without JavaScript that an estimate may rest on. */
export const ESTIMATE_MIN_PAGES = 5;

/** The most points the highest total may be above the lowest for an estimate to be shown. */
export const ESTIMATE_MAX_WIDTH = 20;

const ESTIMABLE: ReadonlySet<WithheldReason> = new Set<WithheldReason>([
  'readable_unmeasured',
  'signals_unmeasured',
]);

type Estimated = Pick<Check, 'ai_readability' | 'without_js' | 'signals'>;

export interface AiEstimate {
  letter: string;
  score: number;
  low: { letter: string; score: number };
  high: { letter: string; score: number };
  /** False when the lowest and the highest total give the letter shown: it is then a normal grade. */
  estimated: boolean;
  /** Pages measured for text without JavaScript, of the graded pages. */
  measured: number;
  graded: number;
  /** What was not read, when Signals alone is undecided; else null. */
  notRead: string | null;
}

/** To the two places a grade is given in. */
const toScore = (n: number): number => Math.round(Number((n * 100).toPrecision(15))) / 100;

/** The engine's evidence for an undecided schema.org (packages/engine/src/v2/grade/declarations.ts). */
const SCHEMA_UNREAD = /(\d+) graded pages read; (\d+) not read\.$/;

/**
 * "schema.org could not be read on 11 of 484 pages.", from the undecided signals that count. A check
 * that recorded none of them gets a sentence with no count: the pages measured for text without
 * JavaScript are another sample and say nothing of Signals.
 */
function notReadSentence(signals: Check['signals']): string {
  const said = signals
    .filter((s) => s.counts_toward_grade && s.state === 'indeterminate')
    .flatMap((s) => {
      if (s.signal !== 'schema_org') return [s.evidence];
      const m = SCHEMA_UNREAD.exec(s.evidence);
      if (!m) return [];
      const unread = Number(m[2]);
      const of = Number(m[1]) + unread;
      return [
        `schema.org could not be read on ${count(unread)} of ${count(of)} ${plural(of, 'page', 'pages')}.`,
      ];
    });
  return said.length ? said.join(' ') : 'Some of the signals for AI could not be read.';
}

/** The lowest, highest and estimated totals of a withheld check that has them, however far apart. */
function totalsOf(check: Estimated): AiEstimate | null {
  const ai = check.ai_readability;
  const text = check.without_js;
  const sample = text?.readable;
  if (!ai?.withheld || !ai.total_from || !text || !sample) return null;
  if (!ai.withheld_reasons.length || !ai.withheld_reasons.every((r) => ESTIMABLE.has(r))) {
    return null;
  }
  if (sample.measured_pages < ESTIMATE_MIN_PAGES) return null;
  const { access, readable, signals } = ai.components;
  if (access.score === null) return null;
  const readableRange = readable.score ?? readable.range;
  const signalsRange = signals.score ?? signals.range;
  if (readableRange === null || signalsRange === null) return null;

  const end = (part: number | { min: number; max: number }, k: 'min' | 'max') =>
    typeof part === 'number' ? part : part[k];
  const outOf = Object.values(ai.total_from).reduce((n, max) => n + max, 0);
  const graded = (r: number, s: number) => {
    const score = toScore(((access.score! + r + s) * 100) / outOf);
    return { letter: letterFor(score), score };
  };
  const low = graded(end(readableRange, 'min'), end(signalsRange, 'min'));
  const high = graded(end(readableRange, 'max'), end(signalsRange, 'max'));
  const shown = graded(
    readable.score ?? readable.max * text.site_text_share,
    end(signalsRange, 'min'),
  );
  return {
    ...shown,
    low,
    high,
    estimated: !(low.letter === high.letter && low.letter === shown.letter),
    measured: sample.measured_pages,
    graded: sample.graded_pages,
    notRead: readable.score === null ? null : notReadSentence(check.signals),
  };
}

const tooWide = (e: AiEstimate): boolean =>
  toScore(e.high.score - e.low.score) > ESTIMATE_MAX_WIDTH;

/**
 * The grade a withheld check can show, or null: not withheld, withheld for another reason, or a range
 * too wide to stand behind a letter.
 */
export function aiEstimate(check: Estimated): AiEstimate | null {
  const e = totalsOf(check);
  return e && !tooWide(e) ? e : null;
}

/**
 * Why a check shows no AI readability letter. Where the range was too wide for an estimate, what was
 * measured: "On the 14 pages measured, 15% of the text is readable without JavaScript. Too few pages
 * were measured to grade the whole site." Otherwise the withheld grade's own reasons.
 */
export function aiWithheldLine(check: Check): string {
  const e = totalsOf(check);
  // Signals can move the total by 12.5 points at most, so a range this wide has Readable in it.
  if (e && tooWide(e)) {
    return `On the ${count(e.measured)} pages measured, ${percent(check.without_js!.site_text_share)}% of the text is readable without JavaScript. Too few pages were measured to grade the whole site.`;
  }
  return aiWithheldSummary(check, scoredCrawlersMeasured(check.crawlers));
}

/**
 * What stands under the letter: "Between B- and A-. Measured on 23 of 480 pages; Pro measures every
 * page.", or, with Signals alone undecided, "Between A- and A. schema.org could not be read on 11 of
 * 484 pages." The Pro clause is left out for a reader on a paid plan and where every graded page was
 * measured; the range, for a letter both ends agree on.
 */
export function aiEstimateSentence(e: AiEstimate, paid = false): string {
  const pages = `Measured on ${count(e.measured)} of ${count(e.graded)} ${plural(e.graded, 'page', 'pages')}`;
  const offer = e.estimated && !paid && e.measured < e.graded ? '; Pro measures every page' : '';
  return [
    e.estimated ? `Between ${e.low.letter} and ${e.high.letter}.` : null,
    e.notRead ?? `${pages}${offer}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** The tag beside an estimated letter. */
export const ESTIMATED = 'estimated';
