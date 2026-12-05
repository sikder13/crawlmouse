/**
 * The grade versions this engine builds: one per setting of the two switches (CTO notes 058 and
 * 061), so a check names how it was graded and monitoring compares only checks graded alike.
 */
import { describe, expect, it } from 'vitest';
import { GRADE_VERSION } from '../grade/weights.js';
import {
  AI_LETTER_GRADE_VERSION,
  GRADE_VERSIONS,
  gradeVersionOf,
  isAiLetter,
  isReadablePoint,
  READABLE_POINT_AI_LETTER_GRADE_VERSION,
  READABLE_POINT_GRADE_VERSION,
  switchesOf,
} from './grade-versions.js';
import { gradeVersionFor } from './readable-point.js';

const SETTINGS = [
  { readablePoint: false, aiLetter: false },
  { readablePoint: true, aiLetter: false },
  { readablePoint: false, aiLetter: true },
  { readablePoint: true, aiLetter: true },
] as const;

describe('the grade version of each switch setting', () => {
  it('is today’s with both off, PR A’s with Readable as a point alone, and its own otherwise', () => {
    expect(SETTINGS.map((s) => gradeVersionOf(s))).toEqual([
      GRADE_VERSION,
      READABLE_POINT_GRADE_VERSION,
      AI_LETTER_GRADE_VERSION,
      READABLE_POINT_AI_LETTER_GRADE_VERSION,
    ]);
    expect(['2.0.0', '2.1.0', '2.2.0', '2.3.0']).toEqual(SETTINGS.map((s) => gradeVersionOf(s)));
  });

  it('differs for each setting, and the engine builds exactly those', () => {
    const versions = SETTINGS.map((s) => gradeVersionOf(s));
    expect(new Set(versions).size).toBe(SETTINGS.length);
    expect([...GRADE_VERSIONS]).toEqual(versions);
  });

  it('reads back the setting it was made from, and nothing for a version it does not build', () => {
    for (const s of SETTINGS) expect(switchesOf(gradeVersionOf(s))).toEqual(s);
    expect(switchesOf('9.9.9')).toBeNull();
    expect(switchesOf('2.0')).toBeNull();
  });

  it('says which switch a version was graded under', () => {
    expect(SETTINGS.map((s) => isReadablePoint(gradeVersionOf(s)))).toEqual([
      false,
      true,
      false,
      true,
    ]);
    expect(SETTINGS.map((s) => isAiLetter(gradeVersionOf(s)))).toEqual([false, false, true, true]);
    expect(isAiLetter('9.9.9')).toBe(false);
    expect(isReadablePoint('9.9.9')).toBe(false);
  });

  it('keeps PR A’s gradeVersionFor: the Readable-point switch alone', () => {
    expect(gradeVersionFor(false)).toBe(GRADE_VERSION);
    expect(gradeVersionFor(true)).toBe(READABLE_POINT_GRADE_VERSION);
  });
});
