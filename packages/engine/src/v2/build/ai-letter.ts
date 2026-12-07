/**
 * The AI letter from Access, Readable and Signals (letter-options.md (b), CTO notes 058 and 061),
 * behind the AI-letter switch. A check created with it on names a grade version `isAiLetter` reads
 * (grade-versions.ts); one created with it off is graded by grade/ai-readability.ts exactly as before.
 *
 *   total = (Access + Readable + Signals) × 100 / (40 + 30 + 10), to DECIMALS places, on the letter
 *           scale `scoreToLetter` gives every grade
 *
 * Quotable is not a part of the total. Its component is kept as the four-part grade gives it (a score,
 * or unscored with its range), its checks stay findings, and the record names the parts the total is
 * from, each with its maximum, in `total_from`, so a view can say what the letter is from and that the content checks are not
 * yet in the score. The letter is withheld, as today, when a part of the total has no score: Access
 * unmeasured (`too_few_crawlers_measured`, `blocked_by_choice`), Readable a range (`readable_unmeasured`,
 * under its floor at the Readable-point version), Signals undecided (`signals_unmeasured`); and when the
 * crawl was cut short before five gradeable pages (`too_few_pages_read`), whatever the parts measured.
 * `quotable_unmeasured` withholds nothing here. A check that read nothing fails before it is graded.
 *
 * This module is outside the grade files (`grade/`), so `grade/expected.json` holds; the grade
 * guard's example sites are graded with both letters by ai-letter.test.ts and ai-letter-effects.test.ts.
 */
import type { AiReadability, GradeLetter, WithheldReason } from '@crawlmouse/types/v2';
import { scoreToLetter } from '../../grade.js';
import { accessScore } from '../grade/access.js';
import { aiReadability, type AiComponents } from '../grade/ai-readability.js';
import type { AiInputs } from '../grade/index.js';
import { round } from '../grade/numbers.js';
import { quotableScore } from '../grade/quotable.js';
import { readableScore } from '../grade/readable.js';
import { signalsScore } from '../grade/signals.js';
import { AI_WEIGHTS } from '../grade/weights.js';

export type AiLetterComponents = AiComponents;

/**
 * The reasons the letter is withheld for: the crawl cut short before five gradeable pages, then each
 * part of its total with no score.
 */
export const AI_LETTER_REASONS = [
  'too_few_pages_read',
  'too_few_crawlers_measured',
  'blocked_by_choice',
  'readable_unmeasured',
  'signals_unmeasured',
] as const satisfies readonly WithheldReason[];

/** The parts the letter's total is from, in the order the record names them. */
export const AI_LETTER_PARTS = ['access', 'readable', 'signals'] as const;

/** What those parts add up to at most: the total is scaled from this to 100. */
export const AI_LETTER_OUT_OF = AI_LETTER_PARTS.reduce((n, k) => n + AI_WEIGHTS[k], 0);

export function aiLetter(c: AiLetterComponents): AiReadability {
  // The four-part grade gives the components, the Access range and the crawler count unchanged.
  const four = aiReadability(c);
  const reasons: WithheldReason[] = [
    ...(c.cut_short ? (['too_few_pages_read'] as const) : []),
    ...(c.access.reason ? [c.access.reason] : []),
    ...(c.readable.score === null ? (['readable_unmeasured'] as const) : []),
    ...(c.signals.score === null ? (['signals_unmeasured'] as const) : []),
  ];
  const total_from = {
    access: AI_WEIGHTS.access,
    readable: AI_WEIGHTS.readable,
    signals: AI_WEIGHTS.signals,
  };
  if (reasons.length > 0) {
    return {
      withheld: true,
      withheld_reasons: reasons,
      total: null,
      grade: null,
      components: four.components,
      access_range: c.access.range,
      scored_from_fewer_crawlers: c.access.scored_from,
      total_from,
    };
  }
  const total = round(
    ((c.access.score! + c.readable.score! + c.signals.score!) * 100) / AI_LETTER_OUT_OF,
  );
  return {
    withheld: false,
    withheld_reasons: [],
    total,
    grade: scoreToLetter(total) as GradeLetter,
    components: four.components as Extract<AiReadability, { withheld: false }>['components'],
    access_range: null,
    scored_from_fewer_crawlers: c.access.scored_from,
    total_from,
  };
}

/** The letter from the grade inputs, as grade/index.ts `aiFrom` gives the four-part grade. */
export function aiLetterFrom(inputs: AiInputs): AiReadability {
  return aiLetter({
    access: accessScore(inputs.crawlers),
    readable: readableScore(inputs.readable),
    quotable: quotableScore(inputs.quotable),
    signals: signalsScore(inputs.signals),
    cut_short: inputs.cut_short,
  });
}
