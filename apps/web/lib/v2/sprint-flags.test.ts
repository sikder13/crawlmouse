import { describe, expect, it } from 'vitest';
import {
  directBuyFor,
  directBuyPublic,
  renewalEmailFor,
  renewalEmailRegistered,
  sprintPreviewUsers,
} from './sprint-flags';

const LAB = '0e6b8f2a-3c1d-4f5e-9a7b-2c8d1e0f3a4b';
const OTHER = '1e6b8f2a-3c1d-4f5e-9a7b-2c8d1e0f3a4b';
const USERS = { V2_SPRINT_PREVIEW_USERS: ` ${LAB} , 2e6b8f2a-3c1d-4f5e-9a7b-2c8d1e0f3a4b\n` };

describe('the sprint switches', () => {
  it.each([undefined, '', '0', 'true', 'on', 'PREVIEW'])('%j is off for everyone', (value) => {
    const env = { ...USERS, V2_DIRECT_BUY: value, V2_YEARLY_RENEWAL_EMAIL: value };
    expect(directBuyPublic(env)).toBe(false);
    expect(renewalEmailRegistered(env)).toBe(false);
    for (const user of [null, LAB, OTHER]) {
      expect(directBuyFor(user, env)).toBe(false);
      expect(renewalEmailFor(user, env)).toBe(false);
    }
  });

  it.each(['1', ' 1\n'])('%j is on for everyone', (value) => {
    const env = { V2_DIRECT_BUY: value, V2_YEARLY_RENEWAL_EMAIL: value };
    expect(directBuyPublic(env)).toBe(true);
    expect(renewalEmailRegistered(env)).toBe(true);
    for (const user of [null, LAB, OTHER]) {
      expect(directBuyFor(user, env)).toBe(true);
      expect(renewalEmailFor(user, env)).toBe(true);
    }
  });

  it('`preview` is on for the listed users alone, and never public', () => {
    const env = { ...USERS, V2_DIRECT_BUY: 'preview', V2_YEARLY_RENEWAL_EMAIL: 'preview' };
    expect(directBuyPublic(env)).toBe(false);
    expect(renewalEmailRegistered(env)).toBe(true);
    for (const read of [directBuyFor, renewalEmailFor]) {
      expect([null, LAB, OTHER].map((u) => read(u, env))).toEqual([false, true, false]);
    }
  });

  it('`preview` with no list is on for nobody', () => {
    expect(sprintPreviewUsers({}).size).toBe(0);
    expect(directBuyFor(LAB, { V2_DIRECT_BUY: 'preview' })).toBe(false);
    expect(directBuyFor('', { V2_DIRECT_BUY: 'preview', V2_SPRINT_PREVIEW_USERS: ', ,' })).toBe(
      false,
    );
  });

  it('each switch reads its own name', () => {
    expect(renewalEmailRegistered({ V2_DIRECT_BUY: '1' })).toBe(false);
    expect(directBuyPublic({ V2_YEARLY_RENEWAL_EMAIL: '1' })).toBe(false);
  });
});
