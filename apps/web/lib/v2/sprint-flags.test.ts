import { describe, expect, it } from 'vitest';
import {
  directBuyFor,
  directBuyPublic,
  monitoringEngine,
  renewalEmailFor,
  renewalEmailRegistered,
  runningFirstResultsFor,
  sprintPreviewUsers,
} from './sprint-flags';

const BILLING_LAB = '0e6b8f2a-3c1d-4f5e-9a7b-2c8d1e0f3a4b';
const OTHER = '1e6b8f2a-3c1d-4f5e-9a7b-2c8d1e0f3a4b';
const USERS = {
  V2_SPRINT_PREVIEW_USERS: ` ${BILLING_LAB} , 2e6b8f2a-3c1d-4f5e-9a7b-2c8d1e0f3a4b\n`,
};

describe('the sprint switches', () => {
  it.each([undefined, '', '0', 'true', 'on', 'PREVIEW'])('%j is off for everyone', (value) => {
    const env = { ...USERS, V2_DIRECT_BUY: value, V2_YEARLY_RENEWAL_EMAIL: value };
    expect(directBuyPublic(env)).toBe(false);
    expect(renewalEmailRegistered(env)).toBe(false);
    for (const user of [null, BILLING_LAB, OTHER]) {
      expect(directBuyFor(user, env)).toBe(false);
      expect(renewalEmailFor(user, env)).toBe(false);
    }
  });

  it.each(['1', ' 1\n'])('%j is on for everyone', (value) => {
    const env = { V2_DIRECT_BUY: value, V2_YEARLY_RENEWAL_EMAIL: value };
    expect(directBuyPublic(env)).toBe(true);
    expect(renewalEmailRegistered(env)).toBe(true);
    for (const user of [null, BILLING_LAB, OTHER]) {
      expect(directBuyFor(user, env)).toBe(true);
      expect(renewalEmailFor(user, env)).toBe(true);
    }
  });

  it('`preview` is on for the listed users alone, and never public', () => {
    const env = { ...USERS, V2_DIRECT_BUY: 'preview', V2_YEARLY_RENEWAL_EMAIL: 'preview' };
    expect(directBuyPublic(env)).toBe(false);
    expect(renewalEmailRegistered(env)).toBe(true);
    for (const read of [directBuyFor, renewalEmailFor]) {
      expect([null, BILLING_LAB, OTHER].map((u) => read(u, env))).toEqual([false, true, false]);
    }
  });

  it('`preview` with no list is on for nobody', () => {
    expect(sprintPreviewUsers({})).toEqual([]);
    expect(directBuyFor(BILLING_LAB, { V2_DIRECT_BUY: 'preview' })).toBe(false);
    expect(directBuyFor('', { V2_DIRECT_BUY: 'preview', V2_SPRINT_PREVIEW_USERS: ', ,' })).toBe(
      false,
    );
  });

  it('each switch reads its own name', () => {
    expect(renewalEmailRegistered({ V2_DIRECT_BUY: '1' })).toBe(false);
    expect(directBuyPublic({ V2_YEARLY_RENEWAL_EMAIL: '1' })).toBe(false);
  });
});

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
