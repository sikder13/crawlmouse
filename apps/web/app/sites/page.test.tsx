import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** /sites (issue #518): the dashboard for a signed-in reader, the sign-in page for anyone else. */
const h = vi.hoisted(() => ({ user: null as { id: string } | null }));

vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user }, error: null }) },
  }),
}));

import SitesPage from './page';

beforeEach(() => {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
});
afterEach(() => {
  vi.unstubAllEnvs();
  h.user = null;
});

describe('/sites', () => {
  it('sends a signed-in reader to the dashboard', async () => {
    h.user = { id: 'someone' };
    await expect(SitesPage()).rejects.toMatchObject({
      digest: expect.stringContaining(';/dashboard;'),
    });
  });

  it('sends a signed-out caller to sign in, and then to the dashboard', async () => {
    await expect(SitesPage()).rejects.toMatchObject({
      digest: expect.stringContaining(`;/login?next=${encodeURIComponent('/dashboard')};`),
    });
  });

  it('is a 404 with V2_CHECKS_PUBLIC off', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    h.user = { id: 'someone' };
    await expect(SitesPage()).rejects.toMatchObject({ digest: expect.stringMatching(/404/) });
  });
});
