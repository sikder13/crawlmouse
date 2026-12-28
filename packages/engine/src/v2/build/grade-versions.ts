/**
 * The grade versions this engine builds, one per valid setting of the three grading switches:
 *
 *   - the Readable-point switch (CTO note 058, build/readable-point.ts): Readable over the Readable
 *     groups, withheld below its floors;
 *   - the AI-letter switch (CTO notes 058 and 061, build/ai-letter.ts): the AI letter from Access,
 *     Readable and Signals, Quotable shown and not in the score;
 *   - the fair-rules switch (issue #595), valid only with both of the others on: an hreflang cluster
 *     costs Technical SEO only for an error-tier condition, schema.org is decided from MIN_READ_SHARE
 *     of the graded pages, a file gets no canonical finding, and the render picks change order and
 *     failed ones are replaced below a Readable floor.
 *
 * All off is GRADE_VERSION, graded exactly as before. Each other setting names a version of its own,
 * so a check records how it was graded, and the diff writes one baseline row, not a grade delta,
 * between two checks graded differently (diff/diff.ts). The grade guard (`grade/expected.json`) holds
 * the grades at GRADE_VERSION: the grade files take the fair rules only when asked to.
 */
import { GRADE_VERSION } from '../grade/weights.js';

/** Readable as a point, the AI letter from four parts. */
export const READABLE_POINT_GRADE_VERSION = '2.1.0';
/** Readable as today, the AI letter from Access, Readable and Signals. */
export const AI_LETTER_GRADE_VERSION = '2.2.0';
/** Readable as a point, the AI letter from Access, Readable and Signals. */
export const READABLE_POINT_AI_LETTER_GRADE_VERSION = '2.3.0';
/** The fair rules, with both of the other switches. */
export const FAIR_RULES_GRADE_VERSION = '2.4.0';

/** How a check is graded: which of the grading switches were on when it was created. */
export interface GradeSwitches {
  readablePoint: boolean;
  aiLetter: boolean;
  /** Valid only with both of the others on; `gradeVersionOf` reads it as off otherwise. */
  fairRules: boolean;
}

/** Each valid setting and the version it names, all off first. */
const VERSIONS: readonly (readonly [GradeSwitches, string])[] = [
  [{ readablePoint: false, aiLetter: false, fairRules: false }, GRADE_VERSION],
  [{ readablePoint: true, aiLetter: false, fairRules: false }, READABLE_POINT_GRADE_VERSION],
  [{ readablePoint: false, aiLetter: true, fairRules: false }, AI_LETTER_GRADE_VERSION],
  [
    { readablePoint: true, aiLetter: true, fairRules: false },
    READABLE_POINT_AI_LETTER_GRADE_VERSION,
  ],
  [{ readablePoint: true, aiLetter: true, fairRules: true }, FAIR_RULES_GRADE_VERSION],
];

/** The grade versions this engine builds, every switch off first. */
export const GRADE_VERSIONS: readonly string[] = VERSIONS.map(([, v]) => v);

/** The version a new check is created at under `switches`; the fair rules count only with both others. */
export function gradeVersionOf({ readablePoint, aiLetter, fairRules }: GradeSwitches): string {
  const fair = fairRules && readablePoint && aiLetter;
  return VERSIONS.find(
    ([s]) => s.readablePoint === readablePoint && s.aiLetter === aiLetter && s.fairRules === fair,
  )![1];
}

/** The switches `gradeVersion` was graded under; null for a version this engine does not build. */
export function switchesOf(gradeVersion: string): GradeSwitches | null {
  const found = VERSIONS.find(([, v]) => v === gradeVersion);
  return found ? { ...found[0] } : null;
}

export const isReadablePoint = (gradeVersion: string): boolean =>
  switchesOf(gradeVersion)?.readablePoint === true;

export const isAiLetter = (gradeVersion: string): boolean =>
  switchesOf(gradeVersion)?.aiLetter === true;

export const isFairRules = (gradeVersion: string): boolean =>
  switchesOf(gradeVersion)?.fairRules === true;
