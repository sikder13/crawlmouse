import { describe, expect, it } from 'vitest';
import { cookieIn, decodeShareRef, encodeShareRef, refOf, SHARE_REF_COOKIE } from './share-events';
import { expiryFrom, NO_CONTROL, shareControlPath, shareStateOf } from './share-control';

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
