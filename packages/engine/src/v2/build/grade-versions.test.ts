/**
 * The grade versions this engine builds: one per valid setting of the three switches (CTO notes 058 and
 * 061, issue #595), so a check names how it was graded and monitoring compares only checks graded
 * alike. The fair-rules switch is valid only with both of the others on.
 */
import { describe, expect, it } from 'vitest';
import { GRADE_VERSION } from '../grade/weights.js';
import {
  AI_LETTER_GRADE_VERSION,
  FAIR_RULES_GRADE_VERSION,
  GRADE_VERSIONS,
  gradeVersionOf,
  isAiLetter,
  isFairRules,
  isReadablePoint,
  READABLE_POINT_AI_LETTER_GRADE_VERSION,
  READABLE_POINT_GRADE_VERSION,
  switchesOf,
} from './grade-versions.js';
import { gradeVersionFor } from './readable-point.js';

const SETTINGS = [
  { readablePoint: false, aiLetter: false, fairRules: false },
  { readablePoint: true, aiLetter: false, fairRules: false },
  { readablePoint: false, aiLetter: true, fairRules: false },
  { readablePoint: true, aiLetter: true, fairRules: false },
  { readablePoint: true, aiLetter: true, fairRules: true },
] as const;

describe('the grade version of each switch setting', () => {
  it('is the version it had before the fair-rules switch with that switch off, and 2.4.0 with all three on', () => {
    expect(SETTINGS.map((s) => gradeVersionOf(s))).toEqual([
      GRADE_VERSION,
      READABLE_POINT_GRADE_VERSION,
      AI_LETTER_GRADE_VERSION,
      READABLE_POINT_AI_LETTER_GRADE_VERSION,
      FAIR_RULES_GRADE_VERSION,
    ]);
    expect(SETTINGS.map((s) => gradeVersionOf(s))).toEqual([
      '2.0.0',
      '2.1.0',
      '2.2.0',
      '2.3.0',
      '2.4.0',
    ]);
  });

  it('reads the fair-rules switch as off unless both of the others are on', () => {
    for (const s of SETTINGS.slice(0, 3))
      expect(gradeVersionOf({ ...s, fairRules: true })).toBe(gradeVersionOf(s));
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
    for (const s of SETTINGS) {
      const v = gradeVersionOf(s);
      expect([isReadablePoint(v), isAiLetter(v), isFairRules(v)], v).toEqual([
        s.readablePoint,
        s.aiLetter,
        s.fairRules,
      ]);
    }
    for (const is of [isReadablePoint, isAiLetter, isFairRules]) expect(is('9.9.9')).toBe(false);
  });

  it('keeps PR A’s gradeVersionFor: the Readable-point switch alone', () => {
    expect(gradeVersionFor(false)).toBe(GRADE_VERSION);
    expect(gradeVersionFor(true)).toBe(READABLE_POINT_GRADE_VERSION);
  });
});
