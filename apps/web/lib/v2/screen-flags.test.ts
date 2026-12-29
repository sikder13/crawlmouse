import { describe, expect, it } from 'vitest';
import { agencyTodayOn, proofReportsOn } from './screen-flags';

/** Issue #647: a deploy that carries the screens shows neither until its variable is `1`. */
describe('the switches of the Today board and the proof reports', () => {
  it.each([
    [undefined, false],
    ['', false],
    ['0', false],
    ['true', false],
    ['1', true],
    [' 1 ', true],
  ])('%j reads as %s', (value, on) => {
    expect(agencyTodayOn({ V2_AGENCY_TODAY: value })).toBe(on);
    expect(proofReportsOn({ V2_PROOF_REPORTS_V1: value })).toBe(on);
  });

  it('each switch turns on its own screens and not the other’s', () => {
    expect(proofReportsOn({ V2_AGENCY_TODAY: '1' })).toBe(false);
    expect(agencyTodayOn({ V2_PROOF_REPORTS_V1: '1' })).toBe(false);
  });
});
