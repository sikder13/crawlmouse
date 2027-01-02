/**
 * GET /api/me/shell (issue #642), over PGlite with every migration applied: the session is the
 * PostgREST stand-in as the signed-in user, so row security and column grants apply.
 */
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  db: null as unknown,
  user: null as { id: string; email: string } | null,
  sessions: 0,
}));

vi.mock('server-only', () => ({}));
// No switcher cookie: the reader acts in the account `readViewer` picks for them.
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/lib/supabase/server', async () => {
  const { sessionOver } = await import('@/lib/v2/account/sites-test-support');
  return {
    supabaseServer: async () => {
      h.sessions++;
      return sessionOver(h.db as PGlite, h.user);
    },
  };
});

vi.mock('@/lib/supabase/admin', async () => {
  const { adminOver } = await import('@/lib/v2/account/sites-test-support');
  return { supabaseAdmin: () => adminOver(h.db as PGlite) };
});

import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import { keptSite, person, scopeWorld, type ScopeWorld } from '@/lib/v2/account/sites-test-support';
import type { ShellView } from '@/lib/v2/view/account-shell';
import { GET } from './route';

let db: PGlite;
let w: ScopeWorld;

beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
  h.db = db;
  w = await scopeWorld(db);
}, 300_000);
afterAll(async () => {
  await db?.close();
});
beforeEach(() => {
  process.env.V2_CHECKS_PUBLIC = '1';
  h.user = w.owner;
  h.sessions = 0;
});

const shell = async (): Promise<ShellView> => {
  const res = await GET();
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  return (await res.json()) as ShellView;
};
const labels = (s: ShellView) => s.nav.map((n) => n.label);

describe('GET /api/me/shell', () => {
  it('is a 404 with V2_CHECKS_PUBLIC unset, and opens no session', async () => {
    delete process.env.V2_CHECKS_PUBLIC;
    expect((await GET()).status).toBe(404);
    expect(h.sessions).toBe(0);
  });

  it('is a 404 for a caller who is not signed in', async () => {
    h.user = null;
    expect((await GET()).status).toBe(404);
  });

  it('gives each person their own account’s frame and no account they hold no seat on', async () => {
    const own = await shell();
    expect(own.badge).toBe('Agency');
    expect(own.me.email).toBe(w.owner.email);
    expect(labels(own)[0]).toBe('Clients');

    h.user = w.stranger;
    const res = await GET();
    const text = await res.text();
    const theirs = JSON.parse(text) as ShellView;
    expect(theirs.badge).toBeNull();
    expect(theirs.me.email).toBe(w.stranger.email);
    expect(labels(theirs)[0]).toBe('Sites');
    expect(theirs.switcher).toBeNull();
    for (const secret of [w.accountId, w.owner.email, w.site1.host, w.site2.host]) {
      expect(text).not.toContain(secret);
    }
  });

  it('names an unnamed account by its oldest live site, as its other pages do', async () => {
    const p = await person(db, 'unnamed');
    h.user = p;
    expect((await shell()).me.account).toBe('Personal account');
    const newer = await keptSite(db, p.accountId);
    const older = await keptSite(db, p.accountId);
    const staging = await keptSite(db, p.accountId, { staging_of_site_id: older.id });
    const at = (id: string, when: string) =>
      db.query(`update public.sites set created_at = $2 where id = $1`, [id, when]);
    await at(newer.id, '2026-06-02T00:00:00Z');
    await at(older.id, '2026-06-01T00:00:00Z');
    await at(staging.id, '2026-05-01T00:00:00Z');
    expect((await shell()).me.account).toBe(older.host);
  });

  it('offers a person with two seats the switch between those two accounts only', async () => {
    h.user = w.manager;
    const { switcher } = await shell();
    const ids = switcher!.others.map((o) => o.fields.accountId);
    expect(ids).toHaveLength(1);
    expect([w.accountId, w.manager.accountId]).toContain(ids[0]);
    expect(switcher!.others[0]!.href).toBe('/api/seats/switch');
  });

  it('no longer names an account whose seat was removed', async () => {
    h.user = w.removed;
    const res = await GET();
    expect(await res.text()).not.toContain(w.accountId);
  });
});
