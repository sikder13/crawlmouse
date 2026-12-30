import { describe, expect, it } from 'vitest';
import {
  incidentAlerts,
  incidentSwitches,
  monitoringEngine,
  sprintPreviewUsers,
  webhooksAndDeployHooks,
} from './sprint-flags';

describe('webhooksAndDeployHooks (issue #754)', () => {
  it.each([
    [undefined, 'off'],
    ['', 'off'],
    ['true', 'off'],
    ['preview', 'preview'],
    [' 1 ', 'on'],
  ])('reads %j as %s, from its own variable', (value, is) => {
    expect(webhooksAndDeployHooks({ V2_WEBHOOKS_AND_DEPLOY_HOOKS: value })).toBe(is);
    expect(webhooksAndDeployHooks({ V2_INCIDENT_ALERTS: value })).toBe('off');
  });
});

describe('monitoringEngine (issue #641) and incidentAlerts (issue #662)', () => {
  it.each([
    [undefined, 'off'],
    ['', 'off'],
    ['0', 'off'],
    ['true', 'off'],
    ['PREVIEW', 'off'],
    ['preview', 'preview'],
    [' preview ', 'preview'],
    ['1', 'on'],
    [' 1\n', 'on'],
  ])('read %j as %s, each from its own variable', (value, is) => {
    expect(monitoringEngine({ V2_MONITORING_ENGINE: value })).toBe(is);
    expect(incidentAlerts({ V2_INCIDENT_ALERTS: value })).toBe(is);
    expect(monitoringEngine({ V2_INCIDENT_ALERTS: value })).toBe('off');
    expect(incidentAlerts({ V2_MONITORING_ENGINE: value })).toBe('off');
  });
});

describe('incidentSwitches (issue #662)', () => {
  it.each([
    ['1', '1', 'on'],
    ['1', 'preview', 'preview'],
    ['preview', '1', 'preview'],
    ['preview', 'preview', 'preview'],
    ...[undefined, '0', 'yes'].flatMap((off) => [
      [off, '1', 'off'],
      ['1', off, 'off'],
      [off, 'preview', 'off'],
      ['preview', off, 'off'],
      [off, off, 'off'],
    ]),
  ])('reads the engine at %j and the alerts at %j as %s', (engine, alerts, is) => {
    expect(incidentSwitches({ V2_MONITORING_ENGINE: engine, V2_INCIDENT_ALERTS: alerts })).toBe(is);
  });
});

describe('incidentSwitches', () => {
  it.each([
    ['1', '1', 'on'],
    ['1', 'preview', 'preview'],
    ['preview', '1', 'preview'],
    ['', '1', 'off'],
    ['1', '', 'off'],
  ])('the engine at %j and incidents at %j are %s together', (engine, incidents, is) => {
    expect(incidentSwitches({ V2_MONITORING_ENGINE: engine, V2_INCIDENT_ALERTS: incidents })).toBe(
      is,
    );
  });
});

describe('sprintPreviewUsers', () => {
  it('names the listed users, and nobody when unset', () => {
    expect(sprintPreviewUsers({})).toEqual([]);
    expect(sprintPreviewUsers({ V2_SPRINT_PREVIEW_USERS: ' a, b,,' })).toEqual(['a', 'b']);
  });
});
