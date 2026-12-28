/**
 * /agency/clients/[siteId]/before-after (issue #541), on PGlite with every migration applied: who
 * opens it, as the client's own page is opened, and what each is drawn.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import type { ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '../../../../../__tests__/helpers/pglite-migrations';
import type { Call } from '../../../../../__tests__/helpers/postgrest-pglite';
import {
  adminOver,
  keptSite,
  makePaid,
  person,
  scopeWorld,
  sessionOver,
  type Person,
  type ScopeWorld,
} from '../../../../../lib/v2/account/sites-test-support';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  calls: [] as Call[][],
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => sessionOver(h.db, h.user, h.calls),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => adminOver(h.db) }));

import { BeforeAfterScreen } from '@/components/v2/screens/agency/BeforeAfterScreen';
import { MatrixScreen } from '@/components/v2/screens/agency/MatrixScreen';
import { FirstCheckScreen } from '@/components/v2/screens/site/FirstCheckScreen';
import type { BeforeAfterView } from '@/lib/v2/view/client-before-after';
import BeforeAfterPage from './page';

let w: ScopeWorld;

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  w = await scopeWorld(h.db);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

async function open(siteId: string, p: Person | null, flag = '1') {
  vi.stubEnv('V2_CHECKS_PUBLIC', flag);
  h.user = p && { id: p.id, email: p.email };
  h.calls.length = 0;
  const el = (await BeforeAfterPage({
    params: Promise.resolve({ siteId }),
    searchParams: Promise.resolve({}),
  })) as ReactElement<{ children: ReactElement<{ data: BeforeAfterView }> }>;
  return el.props.children;
}

const notFound = { digest: expect.stringMatching(/404/) };

describe('/agency/clients/[siteId]/before-after', () => {
  it('stays out of search results', async () => {
    const { metadata } = await import('./page');
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it('is a 404 while V2_CHECKS_PUBLIC is off, even for the owner', async () => {
    await expect(open(w.site1.id, w.owner, '')).rejects.toMatchObject(notFound);
  });

  it('sends a signed-out caller to sign in, and back here', async () => {
    await expect(open(w.site1.id, null)).rejects.toMatchObject({
      digest: expect.stringContaining(
        `;/login?next=${encodeURIComponent(`/agency/clients/${w.site1.id}/before-after`)};`,
      ),
    });
  });

  it('opens for the owner and for a developer whose seat covers the client', async () => {
    for (const p of [w.owner, w.developer]) {
      const screen = await open(w.site1.id, p);
      expect(screen.type).toBe(BeforeAfterScreen);
      expect(screen.props.data.header.line).toContain(w.site1.host);
    }
  });

  it('a client the caller’s seat does not cover is a 404, refused at the first read', async () => {
    await expect(open(w.site2.id, w.developer)).rejects.toMatchObject(notFound);
    // One request: the site, read with the caller's own client, whose row policy hid it.
    expect(h.calls.map((request) => request[0])).toEqual([['from', 'sites']]);
    for (const p of [w.removed, w.stranger]) {
      await expect(open(w.site1.id, p)).rejects.toMatchObject(notFound);
    }
    await expect(open(randomUUID(), w.owner)).rejects.toMatchObject(notFound);
    await expect(open('not-an-id', w.owner)).rejects.toMatchObject(notFound);
  });

  it('a client with no result yet is shown as its first check', async () => {
    const fresh = await keptSite(h.db, w.accountId);
    expect((await open(fresh.id, w.owner)).type).toBe(FirstCheckScreen);
    await h.db.query(`delete from public.sites where id = $1`, [fresh.id]);
  });

  it('a site of an account below Agency is the gate', async () => {
    const pro = await person(h.db, 'pro');
    await makePaid(h.db, pro.accountId, 'pro');
    const site = await keptSite(h.db, pro.accountId);
    expect((await open(site.id, pro)).type).toBe(MatrixScreen);
  });
});
