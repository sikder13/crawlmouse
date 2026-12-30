import { describe, expect, it } from 'vitest';
import { incidentSwitches, monitoringEngine, sprintPreviewUsers } from './sprint-flags';

describe('monitoringEngine (issue #641)', () => {
  it.each([
    [undefined, 'off'],
    ['', 'off'],
    ['0', 'off'],
    ['true', 'off'],
    ['PREVIEW', 'off'],
    ['preview', 'preview'],
    ['1', 'on'],
    [' 1\n', 'on'],
  ])('reads %j as %s', (value, is) => {
    expect(monitoringEngine({ V2_MONITORING_ENGINE: value })).toBe(is);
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
