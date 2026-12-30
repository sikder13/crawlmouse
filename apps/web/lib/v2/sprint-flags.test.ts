import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  monitoringEngine,
  sprintOnForAccount,
  sprintOnForUser,
  sprintPreviewUsers,
  sprintSwitch,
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

describe('sprintPreviewUsers', () => {
  it('names the listed users, and nobody when unset', () => {
    expect(sprintPreviewUsers({})).toEqual([]);
    expect(sprintPreviewUsers({ V2_SPRINT_PREVIEW_USERS: ' a, b,,' })).toEqual(['a', 'b']);
  });
});

// Issue #669. sprint-preview-sweep.test.ts runs each switch's own code over the same rule.
describe('sprintOnForUser', () => {
  const env = { V2_SPRINT_PREVIEW_USERS: 'a, b' };
  it.each([
    [undefined, 'a', false],
    ['0', 'a', false],
    ['1', 'a', true],
    ['1', 'c', true],
    ['1', null, true],
    [' preview ', 'b', true],
    ['preview', 'c', false],
    ['preview', 'A', false],
    ['preview', '', false],
    ['preview', null, false],
    ['preview', undefined, false],
  ])('at %j is, for the user %j, %s', (value, userId, on) => {
    expect(sprintOnForUser(sprintSwitch(value), userId, env)).toBe(on);
  });

  it('is on for nobody in preview with no list', () => {
    expect(sprintOnForUser('preview', 'a', {})).toBe(false);
    expect(sprintOnForUser('preview', '', { V2_SPRINT_PREVIEW_USERS: ' , ' })).toBe(false);
  });
});

describe('sprintOnForAccount', () => {
  /** A client whose one query ends in `answer`; it throws when asked and there is none. */
  const client = (answer?: { data: unknown[] | null; error: { code?: string } | null }) => {
    const query: Record<string, unknown> = {};
    for (const step of ['select', 'eq', 'in']) query[step] = () => query;
    query.limit = async () => answer;
    return {
      from: () => {
        if (!answer) throw new Error('asked the database');
        return query;
      },
    } as unknown as SupabaseClient;
  };
  const env = { V2_SPRINT_PREVIEW_USERS: 'a' };

  it('asks for no seat when it is off, on for everyone, or in preview with no list', async () => {
    expect(await sprintOnForAccount('off', client(), 'acc', env)).toBe(false);
    expect(await sprintOnForAccount('on', client(), 'acc', env)).toBe(true);
    expect(await sprintOnForAccount('preview', client(), 'acc', {})).toBe(false);
  });

  it('is on in preview with a seat found, off with none, and throws when seats cannot be read', async () => {
    const seat = client({ data: [{ id: 's' }], error: null });
    expect(await sprintOnForAccount('preview', seat, 'acc', env)).toBe(true);
    expect(await sprintOnForAccount('preview', client({ data: [], error: null }), 'acc', env)).toBe(
      false,
    );
    await expect(
      sprintOnForAccount('preview', client({ data: null, error: { code: '42501' } }), 'acc', env),
    ).rejects.toThrow('sprint preview: reading seats: 42501');
  });
});
