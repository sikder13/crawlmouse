/**
 * The grade versions this engine builds, one per setting of the two grading switches:
 *
 *   - the Readable-point switch (CTO note 058, build/readable-point.ts): Readable over the Readable
 *     groups, withheld below its floors;
 *   - the AI-letter switch (CTO notes 058 and 061, build/ai-letter.ts): the AI letter from Access,
 *     Readable and Signals, Quotable shown and not in the score.
 *
 * Both off is GRADE_VERSION, graded exactly as before. Each other setting names a version of its own,
 * so a check records how it was graded, and the diff writes one baseline row, not a grade delta,
 * between two checks graded differently (diff/diff.ts). The grade files (`grade/`) are not changed:
 * `grade/expected.json` holds.
 */
import { GRADE_VERSION } from '../grade/weights.js';

/** Readable as a point, the AI letter from four parts. */
export const READABLE_POINT_GRADE_VERSION = '2.1.0';
/** Readable as today, the AI letter from Access, Readable and Signals. */
export const AI_LETTER_GRADE_VERSION = '2.2.0';
/** Readable as a point, the AI letter from Access, Readable and Signals. */
export const READABLE_POINT_AI_LETTER_GRADE_VERSION = '2.3.0';

/** How a check is graded: which of the two grading switches were on when it was created. */
export interface GradeSwitches {
  readablePoint: boolean;
  aiLetter: boolean;
}

/** Each setting and the version it names, both off first. */
const VERSIONS: readonly (readonly [GradeSwitches, string])[] = [
  [{ readablePoint: false, aiLetter: false }, GRADE_VERSION],
  [{ readablePoint: true, aiLetter: false }, READABLE_POINT_GRADE_VERSION],
  [{ readablePoint: false, aiLetter: true }, AI_LETTER_GRADE_VERSION],
  [{ readablePoint: true, aiLetter: true }, READABLE_POINT_AI_LETTER_GRADE_VERSION],
];

/** The grade versions this engine builds, both switches off first. */
export const GRADE_VERSIONS: readonly string[] = VERSIONS.map(([, v]) => v);

/** The version a new check is created at under `switches`. */
export function gradeVersionOf(switches: GradeSwitches): string {
  return VERSIONS.find(
    ([s]) => s.readablePoint === switches.readablePoint && s.aiLetter === switches.aiLetter,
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
