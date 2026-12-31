import { describe, expect, it } from 'vitest';
import {
  agencyTodayOn,
  incidentsOnFor,
  looksRunFor,
  manualLooksFor,
  proofReportsOn,
} from './screen-flags';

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

describe('whether a caller’s account has incidents', () => {
  it('needs both switches, and a listed user at `preview`', () => {
    const env = { V2_MONITORING_ENGINE: '1', V2_INCIDENT_ALERTS: 'preview' };
    expect(incidentsOnFor(ME, { ...env, V2_SPRINT_PREVIEW_USERS: ME })).toBe(true);
    expect(incidentsOnFor(OTHER, { ...env, V2_SPRINT_PREVIEW_USERS: ME })).toBe(false);
    expect(incidentsOnFor(ME, { ...env, V2_INCIDENT_ALERTS: '1' })).toBe(true);
    expect(incidentsOnFor(ME, { V2_INCIDENT_ALERTS: '1' })).toBe(false);
  });
});

describe('whether looks run for a caller’s account', () => {
  it.each([
    [{}, false],
    [{ V2_MONITORING_ENGINE: '1' }, true],
    [{ V2_MONITORING_ENGINE: '1', CRAWL_PAUSED: '1' }, false],
    [{ V2_MONITORING_ENGINE: 'preview', V2_SPRINT_PREVIEW_USERS: ME }, true],
    [{ V2_MONITORING_ENGINE: 'preview', V2_SPRINT_PREVIEW_USERS: OTHER }, false],
    // The board's own switch does not run a look.
    [{ V2_AGENCY_TODAY: '1' }, false],
  ])('%j answers %s', (env, on) => {
    expect(looksRunFor(ME, env)).toBe(on);
  });
});

describe('whether the Today board offers a look', () => {
  const env = { V2_MONITORING_UI: '1', V2_MONITORING_ENGINE: '1' };
  it.each([
    ['agency', env, true],
    ['pro', env, true],
    ['free', env, false],
    ['agency', { ...env, V2_MONITORING_UI: '' }, false],
    ['agency', { ...env, V2_MONITORING_ENGINE: '' }, false],
    ['agency', { ...env, CRAWL_PAUSED: '1' }, false],
    ['agency', { ...env, V2_MONITORING_ENGINE: 'preview' }, false],
    ['agency', { ...env, V2_MONITORING_ENGINE: 'preview', V2_SPRINT_PREVIEW_USERS: ME }, true],
    // Issue #786: the monitoring screens' own switch at `preview` is on for a listed user alone.
    ['agency', { ...env, V2_MONITORING_UI: 'preview' }, false],
    ['agency', { ...env, V2_MONITORING_UI: 'preview', V2_SPRINT_PREVIEW_USERS: OTHER }, false],
    ['agency', { ...env, V2_MONITORING_UI: 'preview', V2_SPRINT_PREVIEW_USERS: ME }, true],
    ['free', { ...env, V2_MONITORING_UI: 'preview', V2_SPRINT_PREVIEW_USERS: ME }, false],
  ] as const)('%s with %j answers %s', (tier, vars, on) => {
    expect(manualLooksFor({ userId: ME, tier }, vars)).toBe(on);
  });
});
