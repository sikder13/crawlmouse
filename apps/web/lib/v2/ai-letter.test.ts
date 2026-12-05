import { describe, expect, it } from 'vitest';
import { GRADE_VERSION } from '@crawlmouse/engine/v2/pipeline';
import { aiLetterEnabled } from './ai-letter';
import { checkGradeVersion } from './readable-point';

describe('the AI-letter switch, V2_AI_LETTER_THREE_PARTS (CTO notes 058 and 061)', () => {
  it('is off unset, and a check is then created at today’s grade version', () => {
    expect(aiLetterEnabled({})).toBe(false);
    expect(checkGradeVersion({})).toBe(GRADE_VERSION);
  });

  it.each(['1', ' 1\n'])('is on for %j, and a check is then created at 2.2.0', (v) => {
    expect(aiLetterEnabled({ V2_AI_LETTER_THREE_PARTS: v })).toBe(true);
    expect(checkGradeVersion({ V2_AI_LETTER_THREE_PARTS: v })).toBe('2.2.0');
  });

  it.each(['', '0', 'true', 'yes', 'on', '2'])('is off for %j', (v) => {
    expect(aiLetterEnabled({ V2_AI_LETTER_THREE_PARTS: v })).toBe(false);
    expect(checkGradeVersion({ V2_AI_LETTER_THREE_PARTS: v })).toBe(GRADE_VERSION);
  });

  it('with the Readable-point switch on too, a check is created at 2.3.0', () => {
    expect(checkGradeVersion({ V2_AI_LETTER_THREE_PARTS: '1', V2_READABLE_POINT: '1' })).toBe(
      '2.3.0',
    );
    expect(checkGradeVersion({ V2_READABLE_POINT: '1' })).toBe('2.1.0');
  });

  it('reads the process environment by default, where the test runner leaves it unset', () => {
    expect(process.env.V2_AI_LETTER_THREE_PARTS).toBeUndefined();
    expect(aiLetterEnabled()).toBe(false);
  });
});
