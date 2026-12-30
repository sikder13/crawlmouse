import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// GET /api/fixes/[id]/state (note 023). The route's own guards, then lib/v2/account/fixes.ts
// `fixState` (its answers: lib/v2/account/fix-state.test.ts), over PGlite through the PostgREST
// stand-in, as the packet route's test.

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as string | null,
  log: [] as string[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', async () => {
  const { clients } = await import('@/lib/v2/account/test-support/fix-world');
  return {
    supabaseServer: async () => {
      h.log.push('supabaseServer');
      return clients(h.db, h.user).session;
    },
  };
});
vi.mock('@/lib/supabase/admin', async () => {
  const { clients } = await import('@/lib/v2/account/test-support/fix-world');
  return {
    supabaseAdmin: () => {
      h.log.push('supabaseAdmin');
      return clients(h.db, null).admin;
    },
  };
});

import { fixWorld, type FixWorld } from '@/lib/v2/account/test-support/fix-world';
import { GET } from './route';

let fw: FixWorld;
beforeAll(async () => {
  fw = await fixWorld();
  h.db = fw.db;
}, 120_000);
afterAll(async () => {
  await fw?.db.close();
});
beforeEach(() => {
  process.env.V2_CHECKS_PUBLIC = '1';
  h.log.length = 0;
  h.user = fw.w.ownerId;
});

const get = (id: string, query = '') =>
  GET(new Request(`https://crawlmouse.com/api/fixes/${id}/state${query}`), {
    params: Promise.resolve({ id }),
  });
const answer = async (res: Response) => [res.status, await res.json()];

describe('GET /api/fixes/[id]/state', () => {
  it('404 with V2_CHECKS_PUBLIC unset, before anything else runs', async () => {
    delete process.env.V2_CHECKS_PUBLIC;
    expect(await answer(await get(fw.ranked[0]!))).toEqual([404, { code: 'not_found' }]);
    expect(h.log).toEqual([]);
  });

  it('401 auth_required signed out, with no service-role client', async () => {
    h.user = null;
    expect(await answer(await get(fw.ranked[0]!))).toEqual([401, { code: 'auth_required' }]);
    expect(h.log).toEqual(['supabaseServer']);
  });

  it('the same 404 for another account’s fix, no such fix and a malformed id, with no service-role client', async () => {
    const theirs = fw.stranger.seeded.site_fixes[0]!.pk.id as string;
    for (const id of [theirs, '6f1c2a8e-0000-4000-8000-000000000000', 'not-an-id']) {
      h.log.length = 0;
      expect(await answer(await get(id))).toEqual([404, { code: 'not_found' }]);
      expect(h.log).toEqual(['supabaseServer']);
    }
  });

  it('a developer seat reads the state of a visible fix on its site; a malformed ?check= is ignored', async () => {
    h.user = fw.w.scopedUserId;
    for (const q of ['', '?check=not-an-id', `?check=${fw.ranked[0]}`]) {
      expect(await answer(await get(fw.ranked[0]!, q)), q).toEqual([
        200,
        { state: null, markable: true },
      ]);
    }
  });

  it('a developer seat scoped to another site gets the 404', async () => {
    h.user = fw.w.scopedUserId;
    const onSite2 = fw.w.seeded.site_fixes.find((r) => r.scope === 'site2')!.pk.id as string;
    expect(await answer(await get(onSite2))).toEqual([404, { code: 'not_found' }]);
  });

  it('402 fixesVisible for a fix Free does not open', async () => {
    expect(await answer(await get(fw.ranked[3]!))).toEqual([
      402,
      { code: 'upgrade_required', gate: 'fixesVisible' },
    ]);
  });

  // Last: it leaves the fix reopened.
  it('says a result’s time in the zone ?zone= names, and in UTC without one (#653)', async () => {
    const fix = fw.ranked[0]!;
    await h.db.query(`update public.site_fixes set status = 'reopened' where id = $1`, [fix]);
    await h.db.query(
      `insert into public.fix_events (fix_id, kind, check_id, at)
         select $1, 'reopened', id, '2026-12-02T03:26:24Z' from public.checks
          where site_id = $2 limit 1`,
      [fix, fw.w.site1],
    );
    const line = async (query: string) =>
      ((await (await get(fix, query)).json()) as { state: { line: string } }).state.line;
    expect(await line('')).toContain('of 2 Dec, 03:26 UTC');
    expect(await line('?zone=America%2FIndiana%2FIndianapolis')).toContain('of 1 Dec, 22:26 EST');
    expect(await line('?zone=nowhere')).toContain('of 2 Dec, 03:26 UTC');
  });
});
