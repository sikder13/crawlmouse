import { describe, expect, it } from 'vitest';
import { GRADE_VERSION } from '@crawlmouse/engine/v2/pipeline';
import { checkGradeVersion, readablePointEnabled } from './readable-point';

describe('the Readable-point switch, V2_READABLE_POINT (CTO note 058)', () => {
  it('is off unset, and a check is then created at today’s grade version', () => {
    expect(readablePointEnabled({})).toBe(false);
    expect(checkGradeVersion({})).toBe(GRADE_VERSION);
    expect(GRADE_VERSION).toBe('2.0.0');
  });

  it.each(['1', ' 1\n'])('is on for %j, and a check is then created at 2.1.0', (v) => {
    expect(readablePointEnabled({ V2_READABLE_POINT: v })).toBe(true);
    expect(checkGradeVersion({ V2_READABLE_POINT: v })).toBe('2.1.0');
  });

  it.each(['', '0', 'true', 'yes', 'on', '2'])('is off for %j', (v) => {
    expect(readablePointEnabled({ V2_READABLE_POINT: v })).toBe(false);
    expect(checkGradeVersion({ V2_READABLE_POINT: v })).toBe(GRADE_VERSION);
  });

  it('reads the process environment by default, where the test runner leaves it unset', () => {
    expect(process.env.V2_READABLE_POINT).toBeUndefined();
    expect(checkGradeVersion()).toBe(GRADE_VERSION);
  });
});
