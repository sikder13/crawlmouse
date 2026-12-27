/**
 * The AI readability grade a withheld check can still show (issue #594). The engine withholds the
 * letter when a part of its total has no point score, though the record keeps the range that part
 * could take. When crawler access was scored and the parts missing are Readable or Signals, the
 * total has a lowest and a highest value, and an estimate between them. The stored check stays
 * withheld; each screen that shows the grade reads it here, so no two can differ.
 */
import type { Check, WithheldReason } from '@crawlmouse/types/v2';
import { percent } from '../format';
import { letterFor } from '../letters';
import { count, plural } from '../words';

/** The fewest pages measured for text without JavaScript that an estimate may rest on. */
export const ESTIMATE_MIN_PAGES = 5;

const ESTIMABLE: ReadonlySet<WithheldReason> = new Set<WithheldReason>([
  'readable_unmeasured',
  'signals_unmeasured',
]);

type Estimated = Pick<Check, 'ai_readability' | 'without_js'>;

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
  /** The share of the site's text the estimate rests on; null when Readable was scored. */
  textShare: number | null;
}

/** To the two places a grade is given in. */
const toScore = (n: number): number => Math.round(Number((n * 100).toPrecision(15))) / 100;

/** The grade a withheld check can show, or null: not withheld, or withheld for another reason. */
export function aiEstimate(check: Estimated): AiEstimate | null {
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
    textShare: readable.score === null ? text.site_text_share : null,
  };
}

/**
 * What stands under the letter: "Between B- and A-. Measured on 23 of 480 pages; Pro measures every
 * page. About 91% of the text is readable without JavaScript." The Pro clause is left out for a
 * reader on a paid plan and where every graded page was measured; the range, for a letter both ends
 * agree on.
 */
export function aiEstimateSentence(e: AiEstimate, paid = false): string {
  const pages = `Measured on ${count(e.measured)} of ${count(e.graded)} ${plural(e.graded, 'page', 'pages')}`;
  const offer = e.estimated && !paid && e.measured < e.graded ? '; Pro measures every page' : '';
  return [
    e.estimated ? `Between ${e.low.letter} and ${e.high.letter}.` : null,
    `${pages}${offer}.`,
    e.textShare === null
      ? null
      : `About ${percent(e.textShare)}% of the text is readable without JavaScript.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** The tag beside an estimated letter. */
export const ESTIMATED = 'estimated';
