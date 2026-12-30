import { describe, expect, it } from 'vitest';
import { agencyTodayOn, proofReportsOn } from './screen-flags';

const ME = '6f1c2a8e-0000-4000-8000-000000000001';
const OTHER = '6f1c2a8e-0000-4000-8000-000000000002';

/** Issue #647: a deploy that carries the screens shows neither until its variable is set. */
describe('the switches of the Today board and the proof reports', () => {
  it.each([
    [undefined, false],
    ['', false],
    ['0', false],
    ['true', false],
    ['1', true],
    [' 1 ', true],
  ])('%j reads as %s', (value, on) => {
    expect(agencyTodayOn(ME, { V2_AGENCY_TODAY: value })).toBe(on);
    expect(proofReportsOn({ V2_PROOF_REPORTS_V1: value })).toBe(on);
  });

  it('each switch turns on its own screens and not the other’s', () => {
    expect(proofReportsOn({ V2_AGENCY_TODAY: '1' })).toBe(false);
    expect(agencyTodayOn(ME, { V2_PROOF_REPORTS_V1: '1' })).toBe(false);
  });

  it('`preview` is on for a caller whose user id is listed, and for no one else (X9)', () => {
    const env = { V2_AGENCY_TODAY: 'preview', V2_SPRINT_PREVIEW_USERS: ` ${ME} ,x` };
    expect(agencyTodayOn(ME, env)).toBe(true);
    expect(agencyTodayOn(OTHER, env)).toBe(false);
    expect(agencyTodayOn(ME.slice(0, 8), env)).toBe(false);
    expect(agencyTodayOn(ME, { V2_AGENCY_TODAY: 'preview' })).toBe(false);
  });
});
