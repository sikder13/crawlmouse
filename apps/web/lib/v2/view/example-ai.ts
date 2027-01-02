/**
 * The example check's AI readability letter at grade version 2.3.0: the engine's `aiLetter` (engine
 * build/ai-letter.ts) over the check's stored parts. Home's example and the Product page show the
 * same check (bad-site …001), so both read their figure here (CTO note 083).
 */
import { wholeScore } from '../letters';
import type { AiReadability } from '@crawlmouse/types/v2';
import { aiLetter } from '@crawlmouse/engine/v2/pipeline';

/** A stored part as the engine's input: its score, or the range it could take. */
const measure = (c: { score: number | null; range: { min: number; max: number } | null }) =>
  c.score === null ? { score: null, range: c.range! } : { score: c.score, range: null };

/**
 * The engine's grade at 2.3.0 over the stored parts, as a record (`total_from` included, so a view
 * can say what the letter is from). Throws if the stored grade, or the engine, withholds it: the
 * example has to show a letter.
 */
export function exampleAiGrade(stored: AiReadability): AiReadability {
  if (stored.withheld) throw new Error('The example check withholds its AI grade');
  const c = stored.components;
  const letter = aiLetter({
    access: {
      ...measure(c.access),
      reason: null,
      scored_from: stored.scored_from_fewer_crawlers,
    } as Parameters<typeof aiLetter>[0]['access'],
    readable: measure(c.readable) as Parameters<typeof aiLetter>[0]['readable'],
    quotable: measure(c.quotable) as Parameters<typeof aiLetter>[0]['quotable'],
    signals: measure(c.signals) as Parameters<typeof aiLetter>[0]['signals'],
    // A crawl cut short is a withheld reason the record keeps (too_few_pages_read), not a part.
    cut_short: stored.withheld_reasons.includes('too_few_pages_read'),
  });
  if (letter.withheld) throw new Error('The engine withholds the example’s AI letter');
  return letter;
}

/** The example's AI letter and score, and the points it is from (Access, Readable, Signals). */
export function exampleAiLetter(stored: AiReadability) {
  const letter = exampleAiGrade(stored);
  const c = stored.components;
  const got = c.access.score! + c.readable.score! + c.signals.score!;
  const outOf = c.access.max + c.readable.max + c.signals.max;
  return { letter: letter.grade!, score: wholeScore(letter.total!), got, outOf };
}
