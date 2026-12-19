/**
 * /sites/[id]'s layout refuses a site the caller may not open before anything is streamed, so the
 * response's status is a 404 and not the 200 of the loading skeleton (R-1, the e2e walk's
 * `tests/e2e/4-agency.spec.ts` developer step). Next wraps a segment's page in its `loading.tsx` and
 * each child segment in its parent's; a `notFound()` thrown inside such a boundary comes after the
 * 200 has been sent. So the refusal sits in this layout, and no folder above it has a `loading.tsx`.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  userId: null as string | null,
  site: null as { accountId: string; seatId: string } | null,
  asked: [] as string[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({
    auth: {
      getUser: async () => ({ data: { user: h.userId ? { id: h.userId } : null }, error: null }),
    },
  }),
}));
vi.mock('@/lib/v2/account/pages', () => ({
  siteOfCaller: async (_session: unknown, userId: string, siteId: string) => {
    h.asked.push(`${userId}:${siteId}`);
    return h.site;
  },
}));

import SiteLayout from './layout';

const APP = join(__dirname, '..', '..');
const SITE = '9ae84950-0f9c-4a0c-b8be-306780028e20';
const USER = '11111111-1111-4111-8111-111111111111';
const CHILD = 'the page';
const notFoundError = { digest: expect.stringMatching(/404/) };

const open = (id: string) =>
  SiteLayout({ children: CHILD, params: Promise.resolve({ id }) }) as Promise<unknown>;

afterEach(() => {
  vi.unstubAllEnvs();
  h.userId = null;
  h.site = null;
  h.asked = [];
});

describe('/sites/[id] layout', () => {
  it('is a 404 with V2_CHECKS_PUBLIC off, even for the site’s own seat', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    h.userId = USER;
    h.site = { accountId: 'a', seatId: 's' };
    await expect(open(SITE)).rejects.toMatchObject(notFoundError);
  });

  it('sends a signed-out caller to sign in', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    await expect(open(SITE)).rejects.toMatchObject({
      digest: expect.stringContaining(`;/login?next=${encodeURIComponent(`/sites/${SITE}`)};`),
    });
  });

  it('is a 404 for a malformed id, without reading a site', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    h.userId = USER;
    await expect(open('not-an-id')).rejects.toMatchObject(notFoundError);
    expect(h.asked).toEqual([]);
  });

  it('is a 404 for a site the caller’s seat does not cover, read as the caller', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    h.userId = USER;
    h.site = null;
    await expect(open(SITE)).rejects.toMatchObject(notFoundError);
    expect(h.asked).toEqual([`${USER}:${SITE}`]);
  });

  it('renders the page for a site the caller’s seat covers', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    h.userId = USER;
    h.site = { accountId: 'a', seatId: 's' };
    await expect(open(SITE)).resolves.toBe(CHILD);
  });
});

describe('the refusal comes before any loading boundary', () => {
  it('no folder from app/ down to sites/[id] has a loading.tsx, and sites/[id] has its layout', () => {
    const above = [APP, join(APP, 'sites')];
    for (const dir of above) {
      expect(existsSync(join(dir, 'loading.tsx')), dir).toBe(false);
    }
    // The folder's own loading.tsx wraps the page only, inside this layout.
    expect(existsSync(join(APP, 'sites', '[id]', 'layout.tsx'))).toBe(true);
    expect(existsSync(join(APP, 'sites', '[id]', 'loading.tsx'))).toBe(true);
  });

  it('no route group at the app root wraps sites/ in a loading boundary', () => {
    // A group folder `(x)` holding `sites/` would put its own loading.tsx above this layout.
    const groups = readdirSync(APP, { withFileTypes: true }).filter(
      (e) => e.isDirectory() && e.name.startsWith('('),
    );
    for (const g of groups) {
      expect(existsSync(join(APP, g.name, 'sites')), g.name).toBe(false);
    }
  });
});
