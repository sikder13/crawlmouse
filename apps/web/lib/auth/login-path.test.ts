import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { loginPath } from './login-path';
import { safeNextPath } from '../safe-next-path';

const nextOf = (href: string): string | null =>
  new URL(href, 'https://c.invalid').searchParams.get('next');

describe('loginPath: where a signed-out person is sent to sign in', () => {
  it('carries the page they asked for', () => {
    expect(loginPath('/alerts')).toBe('/login?next=%2Falerts');
    expect(nextOf(loginPath('/sites/abc?tab=links'))).toBe('/sites/abc?tab=links');
  });

  it('drops a target safeNextPath refuses, and never names a sign-in page', () => {
    for (const bad of [
      '',
      'https://evil.com',
      '//evil.com',
      '/\\evil.com',
      '/.//evil.com',
      '/a b',
    ]) {
      expect(loginPath(bad)).toBe('/login');
    }
    for (const self of ['/login', '/login?next=%2Falerts', '/login/verify?token_hash=x']) {
      expect(loginPath(self)).toBe('/login');
    }
    // A path that only begins with the same letters is not the sign-in page.
    expect(loginPath('/loginx')).toBe('/login?next=%2Floginx');
  });

  it('property: the target that arrives is exactly what safeNextPath returns, or nothing', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.webPath(), fc.webUrl()), (p) => {
        const href = loginPath(p);
        expect(href === '/login' || href.startsWith('/login?next=')).toBe(true);
        const carried = nextOf(href);
        if (carried === null) return;
        expect(carried).toBe(safeNextPath(p));
        expect(safeNextPath(carried)).toBe(carried);
        expect(/^\/login(?:[/?#]|$)/.test(carried)).toBe(false);
      }),
      { numRuns: 500 },
    );
  });
});
