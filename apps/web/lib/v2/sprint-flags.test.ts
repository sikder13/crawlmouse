import { describe, expect, it } from 'vitest';
import { monitoringEngine, runningFirstResultsFor, sprintPreviewUsers } from './sprint-flags';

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

describe('sprintPreviewUsers', () => {
  it('names the listed users, and nobody when unset', () => {
    expect(sprintPreviewUsers({})).toEqual([]);
    expect(sprintPreviewUsers({ V2_SPRINT_PREVIEW_USERS: ' a, b,,' })).toEqual(['a', 'b']);
  });
});

const LAB = 'f2b0a6de-3a57-4f0e-9c55-0a1b2c3d4e5f';
const users = { V2_SPRINT_PREVIEW_USERS: `other, ${LAB} ,` };

describe('V2_RUNNING_FIRST_RESULTS', () => {
  it.each([undefined, '', '0', 'true', 'on', 'PREVIEW'])('is off for %j', (value) => {
    const env = { ...users, V2_RUNNING_FIRST_RESULTS: value };
    expect(runningFirstResultsFor(LAB, env)).toBe(false);
    expect(runningFirstResultsFor(null, env)).toBe(false);
  });

  it('is on for everyone at 1', () => {
    expect(runningFirstResultsFor(null, { V2_RUNNING_FIRST_RESULTS: ' 1 ' })).toBe(true);
  });

  it('at preview, is on for a listed account alone', () => {
    const env = { ...users, V2_RUNNING_FIRST_RESULTS: 'preview' };
    expect(runningFirstResultsFor(LAB, env)).toBe(true);
    expect(runningFirstResultsFor('someone-else', env)).toBe(false);
    expect(runningFirstResultsFor('', env)).toBe(false);
    expect(runningFirstResultsFor(null, env)).toBe(false);
    expect(runningFirstResultsFor(LAB, { V2_RUNNING_FIRST_RESULTS: 'preview' })).toBe(false);
  });
});
