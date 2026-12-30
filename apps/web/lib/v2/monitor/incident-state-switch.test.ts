import { describe, expect, it } from 'vitest';
import { incidentSwitches } from '../sprint-flags';
import { incidentsOpenTo } from './incident-state-switch';

// Issue #663: the two switches as a signed-in person meets them. The account's half is in the route's
// db test, over a database. They are read by the reader the senders use (issue #703).

const set = (engine?: string, alerts?: string, users?: string) => ({
  V2_MONITORING_ENGINE: engine,
  V2_INCIDENT_ALERTS: alerts,
  V2_SPRINT_PREVIEW_USERS: users,
});

describe('the two switches together', () => {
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
    const env = set(engine, alerts, 'u-1');
    expect(incidentSwitches(env)).toBe(is);
    // A person is let in as the senders' reader says, and in preview only when listed.
    expect(incidentsOpenTo(env, 'u-1')).toBe(is !== 'off');
    expect(incidentsOpenTo(env, 'u-2')).toBe(is === 'on');
  });
});

describe('incidentsOpenTo', () => {
  it('in preview takes a listed user id, and nothing else that names a person', () => {
    const env = set('1', 'preview', ' u-1, u-2 ');
    expect(incidentsOpenTo(env, 'u-2')).toBe(true);
    expect(incidentsOpenTo(env, 'u-3')).toBe(false);
    expect(incidentsOpenTo(env, 'owner@example.test')).toBe(false);
    expect(incidentsOpenTo(set('1', 'preview'), 'u-1')).toBe(false);
  });

  it('on is everyone, off is nobody, listed or not', () => {
    expect(incidentsOpenTo(set('1', '1'), 'u-3')).toBe(true);
    expect(incidentsOpenTo(set('1', '', 'u-1'), 'u-1')).toBe(false);
  });
});
