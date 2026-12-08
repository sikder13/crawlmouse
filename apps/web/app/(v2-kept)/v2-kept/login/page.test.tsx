/**
 * D-38 (QA's production dashboard walk): `/login` showed the sign-in form to a person already signed
 * in. A signed-in person is sent on, to a safe `next` target or to their dashboard; anyone else gets
 * the form as before.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ user: null as { id: string } | null }));

vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/layout/Footer', () => ({ Footer: () => null }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({ auth: { getUser: async () => ({ data: { user: h.user } }) } }),
}));

import KeptLoginPage from './page';
import { LOGIN_COPY } from '@/components/v2/screens/login/login-copy';

const props = (next?: string, more: Record<string, string> = {}) =>
  ({ searchParams: Promise.resolve(next === undefined ? more : { next, ...more }) }) as never;

async function redirectOf(next?: string): Promise<string | null> {
  try {
    await KeptLoginPage(props(next));
    return null;
  } catch (error) {
    const digest = String((error as { digest?: unknown }).digest);
    return digest.startsWith('NEXT_REDIRECT') ? digest.split(';')[2]! : digest;
  }
}

beforeEach(() => {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  h.user = null;
});
afterEach(() => vi.unstubAllEnvs());

describe('/login for a person already signed in (D-38)', () => {
  it('sends them to their dashboard', async () => {
    h.user = { id: 'user-1' };
    expect(await redirectOf()).toBe('/dashboard');
  });

  it('sends them to a same-origin next target, as signing in would have', async () => {
    h.user = { id: 'user-1' };
    expect(await redirectOf('/r/some-report')).toBe('/r/some-report');
  });

  it('never to another origin: an unsafe next goes to the dashboard', async () => {
    h.user = { id: 'user-1' };
    expect(await redirectOf('https://evil.example/')).toBe('/dashboard');
    expect(await redirectOf('//evil.example/')).toBe('/dashboard');
  });

  it('shows anyone signed out the sign-in form, as before', async () => {
    expect(await redirectOf()).toBeNull();
    const html = renderToStaticMarkup(<>{await KeptLoginPage(props())}</>);
    expect(html).toContain('<form');
  });
});

const page = async (next?: string, more?: Record<string, string>) =>
  renderToStaticMarkup(<>{await KeptLoginPage(props(next, more))}</>);

describe('/login on v2 (lane e)', () => {
  it('is the v2 log-in screen, not v1 in the v2 shell', async () => {
    const html = await page();
    expect(html).toContain(`>${LOGIN_COPY.heading}</h1>`);
    expect(html).not.toContain('data-v1-content');
  });

  it('?signed_out=1 says the reader is logged out on this browser', async () => {
    expect(await page(undefined, { signed_out: '1' })).toContain(LOGIN_COPY.signedOut.title);
    expect(await page()).not.toContain(LOGIN_COPY.signedOut.title);
  });

  it.each(['0', 'x', '', 'true', '1 '])(
    '?signed_out=%j is not where logging out lands, so it says nothing',
    async (value) => {
      expect(await page(undefined, { signed_out: value })).not.toContain(
        LOGIN_COPY.signedOut.title,
      );
    },
  );

  it('a same-origin next says a page sent the reader; another origin is not a next', async () => {
    expect(await page('/sites/a.example')).toContain(LOGIN_COPY.next.title);
    expect(await page('//evil.example/')).not.toContain(LOGIN_COPY.next.title);
    expect(await page('https://evil.example/')).not.toContain(LOGIN_COPY.next.title);
  });

  it('links to /signup only while V2_ACCOUNT_DOOR is on', async () => {
    expect(await page()).not.toContain('href="/signup"');
    vi.stubEnv('V2_ACCOUNT_DOOR', '1');
    expect(await page()).toContain('href="/signup"');
  });

  it('keeps v1 /login’s title, robots and canonical (§13)', async () => {
    const { metadata } = await import('./page');
    expect(metadata).toEqual({
      title: 'Sign in',
      robots: { index: false, follow: true },
      alternates: { canonical: '/login' },
    });
  });
});
