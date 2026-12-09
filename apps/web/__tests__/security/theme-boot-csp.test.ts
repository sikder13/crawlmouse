import { createHash } from 'node:crypto';
import { unstable_getResponseFromNextConfig } from 'next/experimental/testing/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import nextConfig from '../../next.config.mjs';
import { THEME_BOOT } from '../../lib/theme-boot';

// The root layout writes THEME_BOOT into <head> as an inline script, with no nonce (app/layout.tsx).
// An enforced policy that governs inline scripts and does not allow this one stops it, and every
// visitor with a stored theme then sees a frame in the other theme first. This file ties the script
// to the enforced CSP. headers.test.ts also refuses script sources in the enforced policy, for
// PostHog's sake; this is the check that names the theme script.

const directives = (policy: string) =>
  new Map(
    policy
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter((d) => d[0])
      .map(([name, ...values]) => [name!.toLowerCase(), values] as const),
  );

const hashOf = (script: string) =>
  `'sha256-${createHash('sha256').update(script, 'utf8').digest('base64')}'`;

/**
 * Why `policy` would stop `script` written inline with no nonce, or null if it lets it run.
 * A `<script>` element is governed by script-src-elem, else script-src, else default-src. In that
 * directive the script runs if its sha256 is listed, or if 'unsafe-inline' is present and no hash,
 * nonce or 'strict-dynamic' is, because any of those makes browsers ignore 'unsafe-inline'.
 */
function blocksInline(policy: string, script: string): string | null {
  const all = directives(policy);
  const name = ['script-src-elem', 'script-src', 'default-src'].find((n) => all.has(n));
  if (!name) return null;
  const values = all.get(name)!;
  if (values.includes(hashOf(script))) return null;
  const overrides = values.filter(
    (v) => /^'(sha256|sha384|sha512|nonce)-/.test(v) || v === "'strict-dynamic'",
  );
  if (values.includes("'unsafe-inline'") && overrides.length === 0) return null;
  return overrides.length && values.includes("'unsafe-inline'")
    ? `${name} lists ${overrides.join(' ')}, so browsers ignore its 'unsafe-inline'`
    : `${name} is "${values.join(' ')}", which allows neither 'unsafe-inline' nor THEME_BOOT's hash ${hashOf(script)}`;
}

describe('blocksInline, the rule the enforced-CSP test applies', () => {
  // Hash computed outside this code: printf %s "alert(1)" | openssl dgst -sha256 -binary | base64
  const KNOWN = "'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI='";

  it.each([
    ["frame-ancestors 'none'; object-src 'none'", null],
    ["script-src 'unsafe-inline'", null],
    [`script-src 'self' ${KNOWN}`, null],
    ["script-src 'self'", 'blocked'],
    ["default-src 'self'", 'blocked'],
    ["script-src 'unsafe-inline'; script-src-elem 'self'", 'blocked'],
    ["script-src 'unsafe-inline' 'nonce-abc'", 'blocked'],
    ["script-src 'unsafe-inline' 'strict-dynamic'", 'blocked'],
    ["script-src 'unsafe-inline' 'sha256-AAAA'", 'blocked'],
    ["default-src 'self'; script-src 'unsafe-inline'", null],
  ])('%s → %s', (policy, expected) => {
    expect(blocksInline(policy, 'alert(1)') === null ? null : 'blocked').toBe(expected);
  });
});

async function enforcedCsp(path: string) {
  const res = await unstable_getResponseFromNextConfig({
    url: `https://crawlmouse.com${path}`,
    nextConfig,
  });
  return res.headers.get('content-security-policy');
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abcdefgh.supabase.co/');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', '');
});
afterEach(() => vi.unstubAllEnvs());

describe.each(['', 'https://abc123@o42.ingest.us.sentry.io/4507'])(
  'with Sentry DSN "%s"',
  (dsn) => {
    it.each(['/', '/pricing', '/embed/example.com'])(
      'THEME_BOOT, the pre-paint theme script, may run under the enforced CSP on %s',
      async (path) => {
        vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', dsn);
        const policy = await enforcedCsp(path);
        expect(policy, 'the enforced CSP header is missing').not.toBeNull();
        const why = blocksInline(policy!, THEME_BOOT);
        expect(
          why,
          `The enforced CSP on ${path} would stop THEME_BOOT (lib/theme-boot.ts, the inline script in ` +
            `app/layout.tsx <head>): ${why}. Visitors with a stored theme would see a frame in the ` +
            `other theme first. Allow it by hash (${hashOf(THEME_BOOT)}) or 'unsafe-inline'.`,
        ).toBeNull();
      },
    );
  },
);
