import { describe, expect, it } from 'vitest';
import {
  monitoringEngine,
  onForUser,
  sprintPreviewUsers,
  webhooksAndDeployHooks,
} from './sprint-flags';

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

describe('webhooksAndDeployHooks (issue #659)', () => {
  it.each([
    [undefined, 'off'],
    ['', 'off'],
    ['0', 'off'],
    ['on', 'off'],
    ['preview', 'preview'],
    ['1', 'on'],
  ])('reads %j as %s', (value, is) => {
    expect(webhooksAndDeployHooks({ V2_WEBHOOKS_AND_DEPLOY_HOOKS: value })).toBe(is);
  });

  it('is on in preview for a listed user id alone', () => {
    const env = { V2_SPRINT_PREVIEW_USERS: 'user-1, user-2' };
    expect(onForUser('preview', 'user-2', env)).toBe(true);
    expect(onForUser('preview', 'user-3', env)).toBe(false);
    expect(onForUser('preview', 'user-1', {})).toBe(false);
    expect(onForUser('on', 'user-3', {})).toBe(true);
    expect(onForUser('off', 'user-1', env)).toBe(false);
  });
});

describe('sprintPreviewUsers', () => {
  it('names the listed users, and nobody when unset', () => {
    expect(sprintPreviewUsers({})).toEqual([]);
    expect(sprintPreviewUsers({ V2_SPRINT_PREVIEW_USERS: ' a, b,,' })).toEqual(['a', 'b']);
  });
});
