/**
 * GET /api/sites/[id]/status (issue #582), over PGlite with every migration applied: the session is
 * the PostgREST stand-in as the signed-in user, so row security and column grants apply.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Call } from '../../../../../__tests__/helpers/postgrest-pglite';

const h = vi.hoisted(() => ({
  db: null as unknown,
  user: null as { id: string; email: string } | null,
  log: [] as unknown[],
  sessions: 0,
  admins: 0,
  adminLog: [] as unknown[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', async () => {
  const { sessionOver } = await import('@/lib/v2/account/sites-test-support');
  return {
    supabaseServer: async () => {
      h.sessions++;
      return sessionOver(h.db as PGlite, h.user, h.log as Call[][]);
    },
  };
});
vi.mock('@/lib/supabase/admin', async () => {
  const { adminOver } = await import('@/lib/v2/account/sites-test-support');
  return {
    supabaseAdmin: () => {
      h.admins++;
      return adminOver(h.db as PGlite, h.adminLog as Call[][]);
    },
  };
});

import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import {
  keptSite,
  makePaid,
  person,
  scopeWorld,
  type ScopeWorld,
} from '@/lib/v2/account/sites-test-support';
import type { SiteCheckStatus } from '@/lib/v2/view/first-check';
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
beforeEach(async () => {
  process.env.V2_CHECKS_PUBLIC = '1';
  h.user = w.owner;
  h.log.length = 0;
  h.sessions = 0;
  h.admins = 0;
  h.adminLog.length = 0;
  // The world's own checks have ended, so these are the ones a test put under way.
  await db.query(`delete from public.checks where status in ('queued', 'running', 'deferred')`);
});

const get = (id: string) =>
  GET(new Request(`https://crawlmouse.com/api/sites/${id}/status`), {
    params: Promise.resolve({ id }),
  });
const answer = async (id: string) => {
  const res = await get(id);
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  return (await res.json()) as SiteCheckStatus;
};

const PROGRESS = {
  steps: [
    { phase: 'robots_and_sitemap', state: 'done' },
    { phase: 'crawl', state: 'now' },
    { phase: 'grading', state: 'next' },
  ],
  pages_crawled: 1240,
  pages_estimated: 2000,
  links_found: 9,
  elapsed_ms: 5,
  recent_fetches: [{ url: 'https://a.example/x', status: 200, links: 3 }],
};

/** A check of site1, or of another site, queued this many seconds ago. */
async function check(
  status: 'queued' | 'running' | 'deferred',
  ago = 60,
  siteId = w.site1.id,
): Promise<string> {
  const id = randomUUID();
  await db.query(
    `insert into public.checks (id, site_id, status, trigger, grade_version, queued_at, started_at,
                                deferred_until, progress, inngest_run_id, heartbeat_at, expires_at)
     select $1, $2, $3::text, 'manual', max(grade_version), now() - make_interval(secs => $4),
            case when $3::text = 'running' then now() end,
            case when $3::text = 'deferred' then '2027-01-01T00:00:00Z'::timestamptz end,
            case when $3::text = 'running' then $5::jsonb end,
            case when $3::text = 'running' then 'test-run' end,
            case when $3::text <> 'deferred' then now() end, null
       from public.checks`,
    [id, siteId, status, ago, JSON.stringify(PROGRESS)],
  );
  return id;
}

/** A large audit of another paid account's site; the ids and host the answer must not name. */
async function another(status: 'queued' | 'running', ago: number): Promise<string[]> {
  const p = await person(db, 'other');
  await makePaid(db, p.accountId, 'pro');
  const site = await keptSite(db, p.accountId);
  return [await check(status, ago, site.id), site.id, site.host, p.accountId];
}

describe('GET /api/sites/[id]/status', () => {
  it('404 with V2_CHECKS_PUBLIC unset, before anything else runs', async () => {
    delete process.env.V2_CHECKS_PUBLIC;
    expect((await get(w.site1.id)).status).toBe(404);
    expect(h.sessions).toBe(0);
  });

  it('404 signed out, with no database request', async () => {
    h.user = null;
    const res = await get(w.site1.id);
    expect([res.status, await res.json()]).toEqual([404, { code: 'not_found' }]);
    expect(h.log).toEqual([]);
  });

  it('the same 404 for a site the caller has no seat on, one outside a scoped seat, a removed seat, a removed site, no such site and a malformed id', async () => {
    const gone = await keptSite(db, w.accountId, { removed_at: new Date().toISOString() });
    await check('queued');
    for (const [who, user, site] of [
      ['another account’s owner', w.stranger, w.site1.id],
      ['a developer whose seat covers site1', w.developer, w.site2.id],
      ['a removed seat', w.removed, w.site1.id],
      ['the owner, a removed site', w.owner, gone.id],
      ['the owner, no such site', w.owner, randomUUID()],
      ['the owner, a malformed id', w.owner, 'not-an-id'],
    ] as const) {
      h.user = user;
      const res = await get(site);
      expect([res.status, await res.json()], who).toEqual([404, { code: 'not_found' }]);
    }
    // A refused caller costs no service-role client, though site1's check is queued.
    expect(h.admins).toBe(0);
  });

  it('404 for a site of a deleted account, whose seat and site rows remain', async () => {
    const p = await person(db, 'deleted');
    const site = await keptSite(db, p.accountId);
    h.user = p;
    expect((await answer(site.id)).check).toBeNull();
    await db.query(`update public.accounts set deleted_at = now() where id = $1`, [p.accountId]);
    expect((await get(site.id)).status).toBe(404);
  });

  it('a queued large audit: its own place in line, and nothing of the others in it (issue #588)', async () => {
    const others: string[] = [];
    const running: string[] = [];
    for (let i = 0; i < 4; i++) {
      const o = await another('running', 600 + i);
      running.push(o[0]!);
      others.push(...o);
    }
    others.push(...(await another('queued', 300)));
    const own = await check('queued', 60);
    others.push(...(await another('queued', 30)));

    const text = async () => {
      const res = await get(w.site1.id);
      expect(res.status).toBe(200);
      return res.text();
    };
    const body = await text();
    const said = JSON.parse(body) as SiteCheckStatus;
    expect(Object.keys(said).sort()).toEqual(['check', 'now', 'place']);
    expect([said.check!.id, said.place]).toEqual([own, 2]);
    for (const x of others) expect(body).not.toContain(x);

    // The reads name no fixes: the session's one, then the open checks with the service role.
    expect(h.log).toHaveLength(1);
    expect(h.admins).toBe(1);
    expect(JSON.stringify([h.log, h.adminLog])).not.toMatch(/fix/i);

    // The one ahead goes: this one is next. A running audit ends: it is in no line.
    await db.query(`delete from public.checks where id = $1`, [others[16]]);
    expect((await answer(w.site1.id)).place).toBe(1);
    await db.query(`delete from public.checks where id = $1`, [running[0]]);
    expect(await answer(w.site1.id)).not.toHaveProperty('place');
  });

  it('a queued small audit has no place, with four large ones running', async () => {
    for (let i = 0; i < 4; i++) await another('running', 600 + i);
    const p = await person(db, 'free');
    const site = await keptSite(db, p.accountId);
    await check('queued', 60, site.id);
    h.user = p;
    const said = await answer(site.id);
    expect(said.check?.status).toBe('queued');
    expect(said).not.toHaveProperty('place');
  });

  it('reads nothing with the service role for a check that is running, deferred or ended', async () => {
    for (const status of ['running', 'deferred', null] as const) {
      const id = status && (await check(status));
      expect(await answer(w.site1.id)).not.toHaveProperty('place');
      await db.query(`delete from public.checks where id = $1`, [id]);
    }
    expect(h.admins).toBe(0);
  });

  it('makes one database request a call for a running check, of the site and its checks and nothing else', async () => {
    await check('running');
    for (const user of [w.owner, w.manager, w.developer]) {
      h.user = user;
      h.log.length = 0;
      expect((await answer(w.site1.id)).check?.status).toBe('running');
      expect(h.log).toHaveLength(1);
      const [from, select] = h.log[0] as Call[];
      expect(from).toEqual(['from', 'sites']);
      // The tables the one request names: the site it is from, and the embed.
      expect(String(select![1]).match(/\w+(?=!)/g)).toEqual(['checks']);
    }
  });

  it('says where a queued, a running and a deferred check is, and null once none is under way', async () => {
    const queued = await check('queued');
    expect((await answer(w.site1.id)).check).toMatchObject({
      id: queued,
      status: 'queued',
      started_at: null,
      progress: null,
    });
    await db.query(`delete from public.checks where id = $1`, [queued]);

    const running = await check('running');
    const now = await answer(w.site1.id);
    expect(Math.abs(Date.parse(now.now) - Date.now())).toBeLessThan(60_000);
    expect(now.check).toMatchObject({ id: running, status: 'running', finished_at: null });
    // The rest of the record (the pages just read among it) is not sent.
    expect(now.check!.progress).toEqual({ steps: PROGRESS.steps, pages_crawled: 1240 });
    await db.query(`delete from public.checks where id = $1`, [running]);

    const deferred = await check('deferred');
    const waits = (await answer(w.site1.id)).check!;
    expect(waits).toMatchObject({ id: deferred, status: 'deferred' });
    expect(Date.parse(waits.deferred_until!)).toBe(Date.parse('2027-01-01T00:00:00Z'));
    await db.query(`delete from public.checks where id = $1`, [deferred]);

    // The site's finished check stays, and is not under way.
    expect((await answer(w.site1.id)).check).toBeNull();
  });

  it('of two under way, answers the one queued first, as the page does', async () => {
    await check('queued', 30);
    const first = await check('running', 90);
    await check('queued', 60);
    expect((await answer(w.site1.id)).check?.id).toBe(first);
  });
});
