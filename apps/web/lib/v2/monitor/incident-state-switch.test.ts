import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { incidentSwitch, incidentSwitches, incidentsOpenTo } from './incident-state-switch';

// Issue #663: the two switches read together. The account's half is in the route's db test, over a
// database.

const set = (engine?: string, alerts?: string, users?: string) => ({
  env: { V2_MONITORING_ENGINE: engine, V2_SPRINT_PREVIEW_USERS: users },
  alerts,
});

describe('incidentSwitch', () => {
  it.each([
    [undefined, undefined, 'off'],
    ['1', undefined, 'off'],
    [undefined, '1', 'off'],
    ['preview', undefined, 'off'],
    ['1', 'on', 'off'],
    ['true', '1', 'off'],
    ['1', '1', 'on'],
    [' 1 ', '1\n', 'on'],
    ['preview', '1', 'preview'],
    ['1', ' preview ', 'preview'],
    ['preview', 'preview', 'preview'],
  ])('engine %j and incidents %j: %s', (engine, alerts, is) => {
    expect(incidentSwitch(set(engine, alerts))).toBe(is);
  });
});

describe('incidentsOpenTo', () => {
  it('in preview takes a listed user id, and nothing else that names a person', () => {
    const s = set('1', 'preview', ' u-1, u-2 ');
    expect(incidentsOpenTo(s, 'u-2')).toBe(true);
    expect(incidentsOpenTo(s, 'u-3')).toBe(false);
    expect(incidentsOpenTo(s, 'owner@example.test')).toBe(false);
    expect(incidentsOpenTo(set('1', 'preview'), 'u-1')).toBe(false);
  });

  it('on is everyone, off is nobody, listed or not', () => {
    expect(incidentsOpenTo(set('1', '1'), 'u-3')).toBe(true);
    expect(incidentsOpenTo(set('1', '', 'u-1'), 'u-1')).toBe(false);
  });
});

describe('incidentSwitches', () => {
  it('reads V2_INCIDENT_ALERTS exactly when env-classes.ts lets the app read it', () => {
    const classes = readFileSync(
      resolve(__dirname, '../../../../../scripts/golive/env-classes.ts'),
      'utf8',
    );
    expect(classes).toContain('V2_MONITORING_ENGINE');
    const classed = classes.includes('V2_INCIDENT_ALERTS');
    const { alerts } = incidentSwitches({ V2_INCIDENT_ALERTS: '1' });
    expect(
      alerts,
      'V2_INCIDENT_ALERTS has its class now: in incidentSwitches, set `alerts` to `env.V2_INCIDENT_ALERTS`',
    ).toBe(classed ? '1' : undefined);
  });
});
