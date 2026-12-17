import { describe, expect, it } from 'vitest';
import { resultViewedProps, type resultOf } from './CheckPage';
import type { ReadyCheck } from './page-data';

/**
 * A-2 — `result_viewed {variant, check_ref, grade, is_first_check}`: the headline's letter (AI
 * readability) or null when it is withheld, and whether the site had a check before this one.
 */
const CHECK = '0b8c6f8e-3c55-4d1b-9a7a-2f0c4f9d6c11';
const EARLIER = '1c9d7f9f-4d66-4e2c-8b8b-3f1d5fae7d22';

const read = (previous: string | null) =>
  ({
    checkId: CHECK,
    dataset: { checks: [{ id: CHECK, previous_check_id: previous }] },
  }) as unknown as ReadyCheck;

const grade = (letter: string | null, withheld: boolean) => ({ letter, withheld });
const data = (seo: string, ai: string | null, withheld = false) =>
  ({
    variant: withheld ? 'withheld' : 'issues',
    grades: [grade(seo, false), grade(ai, withheld)],
  }) as unknown as ReturnType<typeof resultOf>;

describe('resultViewedProps (A-2)', () => {
  it('sends the AI readability letter, not the Technical SEO one', () => {
    expect(resultViewedProps(read(null), data('B', 'D'), 'ref-1')).toEqual({
      variant: 'issues',
      check_ref: 'ref-1',
      grade: 'D',
      is_first_check: true,
    });
  });

  it('sends null for a withheld grade', () => {
    expect(resultViewedProps(read(null), data('B', 'C', true), 'ref-1').grade).toBeNull();
  });

  it('is a first check only when the site had no check before it', () => {
    expect(resultViewedProps(read(EARLIER), data('A', 'A'), 'ref-1').is_first_check).toBe(false);
    expect(resultViewedProps(read(null), data('A', 'A'), 'ref-1').is_first_check).toBe(true);
  });

  it('carries neither check id', () => {
    const s = JSON.stringify(resultViewedProps(read(EARLIER), data('A', 'A'), 'ref-1'));
    expect(s).not.toContain(CHECK);
    expect(s).not.toContain(EARLIER);
  });
});
