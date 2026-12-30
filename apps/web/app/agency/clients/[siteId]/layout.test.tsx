/**
 * /agency/clients/[siteId]'s layout (issue #733), on PGlite with every migration applied, as the
 * people of `scopeWorld`: it refuses a client the caller may not open, above the folder's loading
 * boundary, and what it read is not read again by the page. Where the boundaries stand is
 * `__tests__/v2/detail-loading-boundaries.test.ts`'s.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import type { ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '../../../../__tests__/helpers/pglite-migrations';
import type { Call } from '../../../../__tests__/helpers/postgrest-pglite';
import { newRequest } from '../../../../__tests__/helpers/request-cache';
import {
  adminOver,
  keptSite,
  makePaid,
  person,
  scopeWorld,
  sessionOver,
  type Person,
  type ScopeWorld,
} from '../../../../lib/v2/account/sites-test-support';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  /** Each request sent to the database, by the caller's client or the service role's. */
  calls: [] as Call[][],
}));

vi.mock('server-only', () => ({}));
vi.mock('react', async (original) =>
  (await import('../../../../__tests__/helpers/request-cache')).withRequestCache(await original()),
);
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => sessionOver(h.db, h.user, h.calls),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => adminOver(h.db, h.calls) }));

import { MatrixScreen } from '@/components/v2/screens/agency/MatrixScreen';
import BeforeAfterPage from './before-after/page';
import ClientLayout from './layout';
import ClientPage from './page';

const CHILD = 'the page';
const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const WRITES = ['insert', 'update', 'upsert', 'delete'];

let w: ScopeWorld;
beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  w = await scopeWorld(h.db);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
afterEach(() => vi.unstubAllEnvs());

/** A new request from `p`, or from a signed-out caller. */
function request(p: Person | null, flag = '1') {
  vi.stubEnv('V2_CHECKS_PUBLIC', flag);
  h.user = p && { id: p.id, email: p.email };
  h.calls.length = 0;
  newRequest();
}
const layout = (siteId: string) =>
  ClientLayout({ children: CHILD, params: Promise.resolve({ siteId }) });
const PAGES = {
  '': (siteId: string) =>
    ClientPage({ params: Promise.resolve({ siteId }), searchParams: Promise.resolve({}) }),
  '/before-after': (siteId: string) =>
    BeforeAfterPage({ params: Promise.resolve({ siteId }), searchParams: Promise.resolve({}) }),
};
const tables = () => h.calls.map((r) => r[0]![1]);

describe('/agency/clients/[siteId] layout', () => {
  it('is a 404 with V2_CHECKS_PUBLIC off, even for the owner, before any read', async () => {
    request(w.owner, '');
    await expect(layout(w.site1.id)).rejects.toMatchObject(NOT_FOUND);
    expect(h.calls).toEqual([]);
  });

  it('is a 404 for a malformed id, with no read', async () => {
    request(w.owner);
    await expect(layout('not-an-id')).rejects.toMatchObject(NOT_FOUND);
    expect(h.calls).toEqual([]);
  });

  it('a client that is not the caller’s to open is the same 404 as one that does not exist', async () => {
    const gone = await keptSite(h.db, w.accountId, { removed_at: new Date().toISOString() });
    const cases: [string, Person, string][] = [
      ['no such site', w.owner, randomUUID()],
      ['a removed site', w.owner, gone.id],
      ['a client the seat does not cover', w.developer, w.site2.id],
      ['another account’s client', w.stranger, w.site1.id],
      ['a removed seat’s client', w.removed, w.site1.id],
    ];
    for (const [what, p, id] of cases) {
      request(p);
      await expect(layout(id), what).rejects.toMatchObject(NOT_FOUND);
      // Refused at the first read, made as the caller, so nothing tells the cases apart.
      expect(tables(), what).toEqual(['sites']);
    }
    await h.db.query(`delete from public.sites where id = $1`, [gone.id]);
  });

  it('lets through the owner and a developer whose seat covers the client', async () => {
    for (const p of [w.owner, w.developer]) {
      request(p);
      await expect(layout(w.site1.id)).resolves.toBe(CHILD);
    }
  });

  it('leaves a signed-out caller to the page, which sends them back to its own address', async () => {
    for (const [tail, page] of Object.entries(PAGES)) {
      request(null);
      await expect(layout(w.site1.id)).resolves.toBe(CHILD);
      await expect(page(w.site1.id)).rejects.toMatchObject({
        digest: expect.stringContaining(
          `;/login?next=${encodeURIComponent(`/agency/clients/${w.site1.id}${tail}`)};`,
        ),
      });
      expect(h.calls).toEqual([]);
    }
  });

  it('a staging copy is a 404 on an Agency account, and below Agency the page’s gate', async () => {
    const copy = await keptSite(h.db, w.accountId, { staging_of_site_id: w.site1.id });
    request(w.owner);
    await expect(layout(copy.id)).rejects.toMatchObject(NOT_FOUND);
    await h.db.query(`delete from public.sites where id = $1`, [copy.id]);

    const pro = await person(h.db, 'pro');
    await makePaid(h.db, pro.accountId, 'pro');
    const site = await keptSite(h.db, pro.accountId);
    const proCopy = await keptSite(h.db, pro.accountId, { staging_of_site_id: site.id });
    for (const id of [site.id, proCopy.id]) {
      for (const page of Object.values(PAGES)) {
        request(pro);
        await expect(layout(id)).resolves.toBe(CHILD);
        const el = (await page(id)) as ReactElement<{ children: ReactElement }>;
        expect(el.props.children.type).toBe(MatrixScreen);
      }
    }
  });
});

describe('what one request asks of the database', () => {
  it.each(Object.entries(PAGES))(
    'client page %j: the layout adds no call to the page’s own, and nothing is written',
    async (_tail, page) => {
      request(w.owner);
      await page(w.site1.id);
      const alone = tables();

      request(w.owner);
      await layout(w.site1.id);
      // The site, its account and the caller's seat there.
      expect(tables()).toEqual(['sites', 'accounts', 'seats']);
      await page(w.site1.id);
      expect([...tables()].sort()).toEqual([...alone].sort());
      expect(h.calls.flat().filter((c) => WRITES.includes(c[0]))).toEqual([]);
    },
  );
});
