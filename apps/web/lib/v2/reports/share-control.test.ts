import { describe, expect, it } from 'vitest';
import { cookieIn, decodeShareRef, encodeShareRef, refOf, SHARE_REF_COOKIE } from './share-events';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  expiryFrom,
  isMissingObject,
  NO_CONTROL,
  shareControlPath,
  shareStateOf,
  supabaseShareControlStore,
} from './share-control';

const storeAnswering = (error: object) =>
  supabaseShareControlStore({
    storage: { from: () => ({ download: async () => ({ data: null, error }) }) },
  } as unknown as SupabaseClient);

describe('S-13 share control read: only a missing object is "no control"', () => {
  it('reads an object-not-found answer as none', async () => {
    const missing = { message: 'Object not found', statusCode: '404', error: 'not_found' };
    expect(isMissingObject(missing)).toBe(true);
    expect(await storeAnswering(missing).read('slug')).toEqual({ state: 'none' });
  });

  it('fails closed on a missing bucket and on any other storage error, even with a 404', async () => {
    for (const error of [
      { message: 'Bucket not found', statusCode: '404', error: 'Bucket not found' },
      { message: 'not found', statusCode: '404' },
      { message: 'Not Found', statusCode: '404' },
      { message: 'new row violates row-level security policy', statusCode: '403' },
      { message: 'Internal Server Error', statusCode: '500' },
      { statusCode: '404' },
    ]) {
      expect(isMissingObject(error), JSON.stringify(error)).toBe(false);
      expect(await storeAnswering(error).read('slug')).toEqual({ state: 'unavailable' });
    }
  });
});

// S-13: the referral cookie and the share link control, as pure functions.
describe('S-13 share referral', () => {
  it('keeps a referral code, lowercased and cleaned, and never a slug-shaped or overlong value', () => {
    expect(refOf('?ref=News-Letter')).toBe('news-letter');
    expect(refOf('?ref=<script>')).toBe('script');
    expect(refOf('')).toBe('none');
    expect(refOf('?ref=' + 'a'.repeat(33))).toBe('none');
    expect(refOf('?ref=none')).toBe('none');
  });

  it('round-trips the cookie value, and refuses anything else', () => {
    const v = encodeShareRef({ ref: 'abc', kind: 'public_link' });
    expect(decodeShareRef(v)).toEqual({ ref: 'abc', kind: 'public_link' });
    expect(decodeShareRef('abc.other')).toBeNull();
    expect(decodeShareRef('a.b.public_link')).toBeNull();
    expect(decodeShareRef(undefined)).toBeNull();
    expect(cookieIn('a=1; ' + SHARE_REF_COOKIE + '=abc.share_link; b=2', SHARE_REF_COOKIE)).toBe(
      'abc.share_link',
    );
  });

  it('answers null for a referral cookie that is not valid percent-encoding, never throws', () => {
    expect(() => cookieIn(`${SHARE_REF_COOKIE}=%E0%A4%A`, SHARE_REF_COOKIE)).not.toThrow();
    expect(cookieIn(`${SHARE_REF_COOKIE}=%`, SHARE_REF_COOKIE)).toBeNull();
    expect(decodeShareRef(cookieIn(`${SHARE_REF_COOKIE}=%`, SHARE_REF_COOKIE))).toBeNull();
  });
});

describe('S-13 share link control', () => {
  const now = new Date('2026-12-18T12:00:00.000Z');
  it('names the object by the sha256 of the slug, never the slug', () => {
    const path = shareControlPath('my-public-slug');
    expect(path).toMatch(/^share-control\/[0-9a-f]{64}\.json$/);
    expect(path).not.toContain('my-public-slug');
  });

  it('opens a link with no control, and one whose expiry is ahead', () => {
    expect(shareStateOf({ state: 'none' }, false, now)).toEqual({ open: true });
    expect(
      shareStateOf(
        { state: 'set', control: { expiresAt: expiryFrom(7, now), revokedAt: null } },
        false,
        now,
      ),
    ).toEqual({ open: true });
  });

  it('closes an expired link, a revoked link, and a hidden or taken-down row', () => {
    expect(
      shareStateOf(
        { state: 'set', control: { expiresAt: now.toISOString(), revokedAt: null } },
        false,
        now,
      ),
    ).toMatchObject({ open: false, reason: 'expired', expired: true });
    expect(
      shareStateOf(
        { state: 'set', control: { ...NO_CONTROL, revokedAt: now.toISOString() } },
        false,
        now,
      ),
    ).toMatchObject({ open: false, reason: 'revoked', revoked: true });
    expect(shareStateOf({ state: 'none' }, true, now)).toMatchObject({
      open: false,
      reason: 'revoked',
    });
  });

  it('fails closed when the control cannot be read', () => {
    expect(shareStateOf({ state: 'unavailable' }, false, now)).toMatchObject({
      open: false,
      reason: 'unavailable',
    });
  });

  it('counts the expiry from now, and null clears it', () => {
    expect(expiryFrom(1, now)).toBe('2026-12-19T12:00:00.000Z');
    expect(expiryFrom(null, now)).toBeNull();
  });
});
