import { describe, expect, it } from 'vitest';
import { hostSegments } from './host-breaks';

describe('hostSegments', () => {
  it('ends each segment after a dot or a hyphen, and loses no character', () => {
    for (const host of [
      'fixme.lab.crawlmouse.com',
      'fixme-staging.lab-eu.crawlmouse.com',
      'fixmestaginglabcrawlmousecomxyz',
      'Rule',
      '',
      'a..b--c.',
      'ünï.cødé-😀.com',
    ]) {
      const segs = hostSegments(host);
      expect(segs.join('')).toBe(host);
      for (const s of segs.slice(0, -1)) expect(s).toMatch(/[.-]$/);
      for (const s of segs) expect(s.slice(0, -1)).not.toMatch(/[.-]/);
    }
  });

  it('splits production’s host at each dot', () => {
    expect(hostSegments('fixme.lab.crawlmouse.com')).toEqual([
      'fixme.',
      'lab.',
      'crawlmouse.',
      'com',
    ]);
  });
});
