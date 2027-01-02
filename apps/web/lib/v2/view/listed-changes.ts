/**
 * Which change rows a reader is shown and counted (F-302): one rule, read by every list and every
 * count of changes, so a count cannot name a row its list leaves out. A grade row in which no letter
 * moved ("Technical SEO A → A (90 → 91)") is written by the engine for a move of a point or more
 * within a letter; it is not listed as a change, and not counted as one.
 */
import { wholeScore } from '../letters';
import { seoCrawlRefused, type Change } from '@crawlmouse/types/v2';

/** The fields the rule reads, so a mail's change row is read by it too. */
type Listed = Pick<Change, 'subject' | 'kind' | 'grade_deltas'>;

/** A grade row in which no letter moved. */
export const lettersUnmoved = (c: Listed): boolean =>
  c.subject === 'grade' &&
  c.kind === 'changed' &&
  c.grade_deltas.length > 0 &&
  c.grade_deltas.every((g) => g.from_grade === g.to_grade);

/** The grade names the engine's summary uses (packages/engine/src/v2/diff/changes.ts). */
const GRADE_LABEL: Readonly<Record<Change['grade_deltas'][number]['grade'], string>> = {
  technical_seo: 'Technical SEO',
  ai_readability: 'AI readability',
};

/** The scores at the end of the engine's summary of a grade row, "(83.81 → 87.5)". */
const STORED_SCORES = /\(\d+(\.\d+)? → \d+(\.\d+)?\)/;

/**
 * `c` with its summary as a reader sees it: the engine ends a grade row's with the record's own scores,
 * and every score is printed whole. Any other summary is returned as it is stored.
 */
export const readable = <C extends Listed & { summary: string }>(c: C): C =>
  STORED_SCORES.test(c.summary) && c.grade_deltas.length > 0 ? withDeltas(c, c.grade_deltas) : c;

/**
 * `c` with only the grades whose letter moved (CTO ruling on QA N1): a row where one letter held and
 * another moved prints the moved one alone, never "A → A". A grade row's summary is rebuilt from what
 * is left, in the engine's own form ("AI readability D → F (41 → 22)"); any other row keeps its
 * summary. A row where every letter moved, or none, keeps them all (`readable`).
 */
export function onlyMoved<C extends Listed & { summary: string }>(c: C): C {
  const moved = c.grade_deltas.filter((g) => g.from_grade !== g.to_grade);
  if (moved.length === 0 || moved.length === c.grade_deltas.length) return readable(c);
  return withDeltas(c, moved);
}

/** `c` naming the grades of `deltas` alone, in its deltas and, on a grade row, in its summary. */
function withDeltas<C extends Listed & { summary: string }>(
  c: C,
  deltas: Change['grade_deltas'],
): C {
  return {
    ...c,
    grade_deltas: deltas,
    summary:
      c.subject === 'grade' && c.kind === 'changed'
        ? deltas
            .map(
              (g) =>
                `${GRADE_LABEL[g.grade]} ${g.from_grade} → ${g.to_grade} (${wholeScore(g.from_score)} → ${wholeScore(g.to_score)})`,
            )
            .join('; ')
        : c.summary,
  };
}

/** What the rule below reads of a check. */
export type SeoStanding = { id: string; technical_seo: Parameters<typeof seoCrawlRefused>[0] };

/**
 * `changes` without the Technical SEO moves to or from a grade refused for `crawl_refused` (S-631): a
 * row's delta holds the letters and scores of both checks, so it is dropped when `checks` holds
 * either of them with that reason. A grade row with no other grade left is dropped whole; any other
 * row stays, without that move.
 */
export function withoutWithheldSeo<
  C extends Listed & Pick<Change, 'summary' | 'check_id' | 'previous_check_id'>,
>(changes: readonly C[], checks: readonly SeoStanding[]): C[] {
  const refused = new Set<string | null>(
    checks.filter((c) => seoCrawlRefused(c.technical_seo)).map((c) => c.id),
  );
  if (refused.size === 0) return [...changes];
  return changes.flatMap((c) => {
    if (!refused.has(c.check_id) && !refused.has(c.previous_check_id)) return [c];
    const left = c.grade_deltas.filter((g) => g.grade !== 'technical_seo');
    if (left.length === c.grade_deltas.length) return [c];
    return c.subject === 'grade' && left.length === 0 ? [] : [withDeltas(c, left)];
  });
}

/** The rows of `changes` a reader is shown and counted, each with only the letters that moved. */
export const listedChanges = <C extends Listed & { summary: string }>(changes: readonly C[]): C[] =>
  changes.filter((c) => !lettersUnmoved(c)).map(onlyMoved);
