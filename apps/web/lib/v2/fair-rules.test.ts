import { describe, expect, it } from 'vitest';
import { GRADE_VERSION } from '@crawlmouse/engine/v2/pipeline';
import { fairRulesEnabled } from './fair-rules';
import { checkGradeVersion } from './readable-point';

const BOTH = { V2_READABLE_POINT: '1', V2_AI_LETTER_THREE_PARTS: '1' };

describe('the fair-rules switch, V2_FAIR_RULES (issue #595)', () => {
  it('is off unset, and a check is then created at the version it was before', () => {
    expect(fairRulesEnabled({})).toBe(false);
    expect(checkGradeVersion({})).toBe(GRADE_VERSION);
    expect(checkGradeVersion(BOTH)).toBe('2.3.0');
  });

  it.each(['1', ' 1\n'])('is on for %j, and a check is then created at 2.4.0', (v) => {
    expect(fairRulesEnabled({ V2_FAIR_RULES: v })).toBe(true);
    expect(checkGradeVersion({ ...BOTH, V2_FAIR_RULES: v })).toBe('2.4.0');
  });

  it.each(['', '0', 'true', 'yes', 'on', '2'])('is off for %j', (v) => {
    expect(fairRulesEnabled({ V2_FAIR_RULES: v })).toBe(false);
    expect(checkGradeVersion({ ...BOTH, V2_FAIR_RULES: v })).toBe('2.3.0');
  });

  it('counts only with both of the other switches on', () => {
    const on = { V2_FAIR_RULES: '1' };
    expect(checkGradeVersion(on)).toBe(GRADE_VERSION);
    expect(checkGradeVersion({ ...on, V2_READABLE_POINT: '1' })).toBe('2.1.0');
    expect(checkGradeVersion({ ...on, V2_AI_LETTER_THREE_PARTS: '1' })).toBe('2.2.0');
  });

  it('reads the process environment by default, where the test runner leaves it unset', () => {
    expect(process.env.V2_FAIR_RULES).toBeUndefined();
    expect(fairRulesEnabled()).toBe(false);
  });
});
