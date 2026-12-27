/** `aiEstimate` (issue #594, A1): three stored records, and every check that must stay withheld. */
import { describe, expect, it } from 'vitest';
import { AiReadabilitySchema, type WithheldReason } from '@crawlmouse/types/v2';
import { fixture } from '../fixtures';
import { aiEstimate, aiEstimateSentence } from './ai-estimate';
import { estimateRecord, PARTS } from './ai-estimate-records';

describe('aiEstimate on the stored records', () => {
  it.each([
    ['developer.mozilla.org', PARTS.MDN, ['A-', 87.5], ['A-', 87.5], ['A', 93.75]],
    ['angular.dev', PARTS.ANGULAR, ['B+', 83.99], ['B-', 70.45], ['A-', 86.05]],
    ['www.visitdenmark.com', PARTS.VISIT_DENMARK, ['C', 61.76], ['C-', 56.43], ['A', 92.73]],
  ] as const)('%s', (_, parts, shown, low, high) => {
    const record = estimateRecord(parts);
    // The record is one the engine could have stored.
    expect(AiReadabilitySchema.safeParse(record.ai_readability).success).toBe(true);
    const e = aiEstimate(record)!;
    expect([e.letter, e.score]).toEqual(shown);
    expect([e.low.letter, e.low.score]).toEqual(low);
    expect([e.high.letter, e.high.score]).toEqual(high);
    expect(e.estimated).toBe(true);
  });

  it('words the range, the pages and what an unscored Readable rests on', () => {
    expect(aiEstimateSentence(aiEstimate(estimateRecord(PARTS.MDN))!)).toBe(
      'Between A- and A. Measured on 25 of 480 pages; Pro measures every page.',
    );
    expect(aiEstimateSentence(aiEstimate(estimateRecord(PARTS.VISIT_DENMARK))!)).toBe(
      'Between C- and A. Measured on 14 of 480 pages; Pro measures every page. About 15% of the text is readable without JavaScript.',
    );
  });

  it('offers no Pro to a paid plan', () => {
    const e = aiEstimate(estimateRecord(PARTS.MDN))!;
    expect(aiEstimateSentence(e, true)).toBe('Between A- and A. Measured on 25 of 480 pages.');
  });

  it('is a normal grade when the lowest and the highest total give one letter', () => {
    const e = aiEstimate(estimateRecord({ ...PARTS.MDN, signals: { min: 0, max: 0.5 } }))!;
    expect(e).toMatchObject({ letter: 'A-', score: 87.5, estimated: false });
    expect(aiEstimateSentence(e)).toBe('Measured on 25 of 480 pages.');
  });
});

describe('what stays withheld', () => {
  it.each(['too_few_pages_read', 'too_few_crawlers_measured', 'blocked_by_choice'] as const)(
    '%s, alone or beside a reason that could be estimated',
    (reason: WithheldReason) => {
      expect(aiEstimate(estimateRecord({ ...PARTS.ANGULAR, reasons: [reason] }))).toBeNull();
      expect(
        aiEstimate(estimateRecord({ ...PARTS.ANGULAR, reasons: ['readable_unmeasured', reason] })),
      ).toBeNull();
    },
  );

  it('a check whose crawler access has no score', () => {
    expect(aiEstimate(estimateRecord({ ...PARTS.ANGULAR, access: null }))).toBeNull();
  });

  it('a check measured on fewer than five pages; five is enough', () => {
    expect(aiEstimate(estimateRecord({ ...PARTS.ANGULAR, measured: 4 }))).toBeNull();
    expect(aiEstimate(estimateRecord({ ...PARTS.ANGULAR, measured: 5 }))).not.toBeNull();
  });

  it('a check with no record of its text', () => {
    expect(aiEstimate({ ...estimateRecord(PARTS.ANGULAR), without_js: null })).toBeNull();
  });
});

it('gives no estimate for a grade the check gave', () => {
  for (const c of fixture('bad-site').checks) {
    if (c.ai_readability?.withheld === false) expect(aiEstimate(c)).toBeNull();
  }
});
