import { describe, expect, it } from 'vitest';
import { seesProPages } from './pro-pages';

describe('seesProPages', () => {
  it('is a personal account on the Pro tier only', () => {
    expect(seesProPages({ tier: 'pro', kind: 'personal' })).toBe(true);
    expect(seesProPages({ tier: 'free', kind: 'personal' })).toBe(false);
    expect(seesProPages({ tier: 'agency', kind: 'agency' })).toBe(false);
    expect(seesProPages({ tier: 'pro', kind: 'agency' })).toBe(false);
  });
});
