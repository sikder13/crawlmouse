/**
 * /competitors (issue #500): the rail's link opens a page of its own, with the reader's sites, the
 * competitors named for each and the stored comparisons. It does not redirect to a check's Signals
 * page, an audit or a site page.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  viewer: { kind: 'signed_out' } as Record<string, unknown>,
  dataset: null as unknown,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/v2/account/viewer', () => ({ loadViewer: async () => h.viewer }));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => ({}) }));
vi.mock('@/lib/v2/account/pages', () => ({
  readAccount: async (_s: unknown, accountId: string, seatId: string) => ({
    d: h.dataset,
    viewer: { accountId, seatId, now: '2026-10-30T12:00:00.000Z' },
  }),
}));

import { fixture } from '@/lib/v2/fixtures';
import CompetitorsPage from './page';

const BAD = 'a0000000-0000-4000-8000-000000000001';
const OWNER = 'e0000000-0000-4000-8000-000000000001';
const signedIn = () => ({
  kind: 'viewer',
  viewer: { account: { id: BAD }, seat: { id: OWNER }, accounts: [] },
});
/** The URL of the redirect the page throws, '404', or 'rendered' when it stays on /competitors. */
const target = async () => {
  try {
    await CompetitorsPage();
  } catch (e) {
    const digest = String((e as { digest?: string }).digest ?? '');
    if (digest.startsWith('NEXT_REDIRECT')) return digest.split(';')[2];
    if (digest.includes('404')) return '404';
    throw e;
  }
  return 'rendered';
};
const html = async () => renderToStaticMarkup(await CompetitorsPage());

beforeEach(() => {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_HIDE_FEATURES', '');
  h.viewer = signedIn();
  h.dataset = fixture('bad-site');
});
afterEach(() => vi.unstubAllEnvs());

describe('/competitors', () => {
  it('renders the reader’s sites and their competitors, and redirects to no Signals page', async () => {
    expect(await target()).toBe('rendered');
    const page = await html();
    expect(page).toContain('data-v2-account-shell');
    for (const host of ['example-outfitter.com', 'nahltech.com', 'summitgear.co'])
      expect(page).toContain(host);
    expect(page).not.toContain('/signals');
  });

  it('with no competitor named, says so and links to each site’s settings', async () => {
    const d = fixture('bad-site');
    h.dataset = { ...d, sites: d.sites.map((s) => ({ ...s, competitor_hosts: [] })) };
    expect(await target()).toBe('rendered');
    const page = await html();
    expect(page).toContain('You have not named a competitor yet');
    expect(page).toContain('href="/sites/50000000-0000-4000-8000-000000000001#settings"');
    expect(page).not.toContain('summitgear.co');
  });

  it('with no ended check, still renders', async () => {
    h.dataset = { ...fixture('bad-site'), checks: [] };
    expect(await target()).toBe('rendered');
    expect(await html()).toContain('Not compared yet');
  });

  it('a reader with no site goes to the dashboard', async () => {
    h.dataset = { ...fixture('bad-site'), sites: [], checks: [] };
    expect(await target()).toBe('/dashboard');
  });

  it('signed out goes to sign in; with the flag off it is a 404', async () => {
    h.viewer = { kind: 'signed_out' };
    expect(await target()).toBe('/login?next=%2Fcompetitors');
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    expect(await target()).toBe('404');
  });

  it('while the RISK switch hides competitors, goes to the dashboard', async () => {
    vi.stubEnv('V2_HIDE_FEATURES', 'competitors');
    expect(await target()).toBe('/dashboard');
  });
});
