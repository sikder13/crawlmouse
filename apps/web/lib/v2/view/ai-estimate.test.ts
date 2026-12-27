/** `aiEstimate` (issue #594, A1): three stored records, and every check that must stay withheld. */
import { describe, expect, it } from 'vitest';
import { AiReadabilitySchema, type WithheldReason } from '@crawlmouse/types/v2';
import { fixture } from '../fixtures';
import { schemaOrg } from '../../../../../packages/engine/src/v2/grade/declarations';
import { aiEstimate, aiEstimateSentence, aiWithheldLine } from './ai-estimate';
import { estimateRecord, PARTS } from './ai-estimate-records';

describe('aiEstimate on the stored records', () => {
  it.each([
    ['developer.mozilla.org', PARTS.MDN, ['A-', 87.5], ['A-', 87.5], ['A', 93.75]],
    ['angular.dev', PARTS.ANGULAR, ['B+', 83.99], ['B-', 70.45], ['A-', 86.05]],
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

  it('www.visitdenmark.com: 56.43 to 92.73 is too wide, so the measured fact leads and no letter', () => {
    const r = estimateRecord(PARTS.VISIT_DENMARK);
    expect(aiEstimate(r)).toBeNull();
    const line = aiWithheldLine({ ...fixture('bad-site').checks[0]!, ...r });
    expect(line).toBe(
      'On the 14 pages measured, 15% of the text is readable without JavaScript. Too few pages were measured to grade the whole site.',
    );
  });

  it('is shown at 20 points of width and not above', () => {
    // A part's point is worth 100 / 80 = 1.25 of the total: 16 points are 20.
    const at = (max: number) =>
      aiEstimate(estimateRecord({ ...PARTS.ANGULAR, readable: { min: 10, max } }));
    expect(at(26)!.high.score - at(26)!.low.score).toBe(20);
    expect(at(26.01)).toBeNull();
  });

  it('words the range and the pages measured', () => {
    expect(aiEstimateSentence(aiEstimate(estimateRecord(PARTS.ANGULAR))!)).toBe(
      'Between B- and A-. Measured on 23 of 480 pages; Pro measures every page.',
    );
  });

  it('says what was not read when Signals alone is undecided', () => {
    const mdn = estimateRecord(PARTS.MDN);
    expect(aiEstimateSentence(aiEstimate(mdn)!)).toBe(
      'Between A- and A. schema.org could not be read on 11 of 484 pages.',
    );
    const robots = {
      ...mdn.signals[0]!,
      signal: 'content_signals' as const,
      evidence: 'robots.txt could not be read.',
    };
    expect(aiEstimateSentence(aiEstimate({ ...mdn, signals: [robots] })!)).toBe(
      'Between A- and A. robots.txt could not be read.',
    );
    // With nothing recorded of what was not read, still not the pages measured: that is Readable's sample.
    expect(aiEstimateSentence(aiEstimate({ ...mdn, signals: [] })!)).toBe(
      'Between A- and A. Some of the signals for AI could not be read.',
    );
  });

  it('reads the evidence the engine writes', () => {
    expect(schemaOrg([{ json_ld: [] } as never, { json_ld: [] } as never], 3)).toMatchObject({
      state: 'indeterminate',
      evidence: 'No JSON-LD on the 2 graded pages read; 3 not read.',
    });
  });

  it('offers no Pro to a paid plan', () => {
    const e = aiEstimate(estimateRecord(PARTS.ANGULAR))!;
    expect(aiEstimateSentence(e, true)).toBe('Between B- and A-. Measured on 23 of 480 pages.');
  });

  it('is a normal grade when the lowest and the highest total give one letter', () => {
    const parts = { ...PARTS.ANGULAR, readable: { min: 26, max: 27 }, share: 0.88 };
    const e = aiEstimate(estimateRecord(parts))!;
    expect(e).toMatchObject({ letter: 'B+', estimated: false });
    expect(aiEstimateSentence(e)).toBe('Measured on 23 of 480 pages.');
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
