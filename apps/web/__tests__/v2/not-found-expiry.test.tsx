import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The 404s say how long an unkept audit lasts from the product's own number, never a typed one
 * (page gate steps 9 and 11). The number is given other values here, and every sentence that names a
 * duration has to follow it; a sentence that typed "24" stays at 24 and goes red.
 */

const EXPIRY = '../../lib/v2/pipeline/anonymous-expiry';
const COPY = '../../lib/v2/copy/not-found';

async function copyWith(hours: number) {
  vi.resetModules();
  vi.doMock(EXPIRY, () => ({ ANONYMOUS_EXPIRY_HOURS: hours }));
  return import(COPY);
}

/** Every string the two pages' copy holds, however deep. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

afterEach(() => {
  vi.doUnmock(EXPIRY);
  vi.resetModules();
});

describe('how long an unkept audit lasts, on the 404s', () => {
  it('follows ANONYMOUS_EXPIRY_HOURS in both pages, counted from the request', async () => {
    const { NOT_FOUND_COPY, AUDIT_NOT_FOUND_COPY } = await copyWith(37);
    expect(NOT_FOUND_COPY.reasons.email.before).toBe(
      'An audit nobody keeps can be read for 37 hours after it was requested. A kept one is in your account:',
    );
    expect(AUDIT_NOT_FOUND_COPY.reasons.rows[0].text).toBe(
      'An audit nobody keeps can be read for 37 hours after it was requested; the daily cleanup deletes it after that.',
    );
  });

  it('names no other duration: no string in either page holds a number of hours the constant did not give', async () => {
    const mod = await copyWith(37);
    const all = strings([mod.NOT_FOUND_COPY, mod.AUDIT_NOT_FOUND_COPY]);
    const hours = all.flatMap((s) => [...s.matchAll(/(\d+)\s*hours?\b/g)].map((m) => m[1]));
    expect(hours).toEqual(['37', '37']);
  });

  it('says "1 hour", not "1 hours"', async () => {
    const { NOT_FOUND_COPY } = await copyWith(1);
    expect(NOT_FOUND_COPY.reasons.email.before).toContain('can be read for 1 hour after');
  });

  it('is the number the pipeline uses: limits.ts re-exports this module, it does not keep its own', async () => {
    vi.resetModules();
    vi.doMock(EXPIRY, () => ({ ANONYMOUS_EXPIRY_HOURS: 37 }));
    const limits = await import('../../lib/v2/pipeline/limits');
    expect(limits.ANONYMOUS_EXPIRY_HOURS).toBe(37);
  });
});
