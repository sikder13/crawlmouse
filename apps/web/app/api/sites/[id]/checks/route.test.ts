import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import {
  addSeat,
  adminOver,
  keptSite,
  makePaid,
  person,
  sessionOver,
  type Person,
} from '@/lib/v2/account/sites-test-support';
import { globalSlot } from '@/lib/v2/account/sites-store';
import { GLOBAL_AUDITS_PER_DAY } from '@/lib/limits';
import { GATES } from '@/lib/entitlement-v2';

const GATES_AGENCY_MANUAL = GATES.agency.manualChecksPerSiteDay;

// POST /api/sites/[id]/checks, the re-check (CC-26b D4). The session and service-role clients are the
// PostgREST stand-in over PGlite with every migration applied, so membership, row security and
// request_capped_check run for real; Inngest's send and the event capture are fakes.

const h = vi.hoisted(() => ({
  log: [] as string[],
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  send: vi.fn(async (_e: unknown) => undefined),
  capture: vi.fn(async (..._a: unknown[]) => undefined),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => {
    h.log.push('supabaseServer');
    return sessionOver(h.db, h.user);
  },
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    h.log.push('supabaseAdmin');
    return adminOver(h.db);
  },
}));
vi.mock('../../../../../../../inngest/client', () => ({ inngest: { send: h.send } }));
vi.mock('@/lib/v2/account/events', async (original) => ({
  ...(await original<typeof import('@/lib/v2/account/events')>()),
  captureFor: () => h.capture,
}));

import { checkStarted } from '@/lib/v2/account/events';
import { POST } from './route';

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});

beforeEach(() => {
  h.log.length = 0;
  h.user = null;
  h.send.mockClear();
  h.capture.mockClear();
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_PIPELINE', '1');
  vi.stubEnv('CRAWL_PAUSED', '');
});
afterEach(() => vi.unstubAllEnvs());

/** Holds Date.now inside one 2-minute bucket, so two requests cannot fall either side of its edge. */
let pinned: { mockRestore(): void } | null = null;
const pinBucket = () => {
  pinned = vi
    .spyOn(Date, 'now')
    .mockReturnValue(Math.floor(Date.now() / 120_000) * 120_000 + 1_000);
};
afterEach(() => {
  pinned?.mockRestore();
  pinned = null;
});

const as = (p: Person | null) => {
  h.user = p && { id: p.id, email: p.email };
};

function recheck(id: string, type = 'application/json', body = '{}') {
  return POST(
    new Request(`https://crawlmouse.com/api/sites/${id}/checks`, {
      method: 'POST',
      headers: { origin: 'https://crawlmouse.com', 'content-type': type },
      body,
    }),
    { params: Promise.resolve({ id }) },
  );
}

const queued = async (siteId: string) =>
  (
    await h.db.query<{ id: string; trigger: string }>(
      `select id, trigger from public.checks where site_id = $1 and status = 'queued'`,
      [siteId],
    )
  ).rows;

/** A past re-check of the site, queued `hoursAgo` hours ago and since ended. */
const pastRecheck = (siteId: string, hoursAgo: number) =>
  h.db.query(
    `insert into public.checks (id, site_id, status, trigger, grade_version, queued_at, started_at,
                                finished_at, failure_reason)
     values ($1, $2, 'failed', 'manual', '2.0.0', now() - make_interval(hours => $3),
             now() - make_interval(hours => $3), now() - make_interval(hours => $3), 'internal')`,
    [randomUUID(), siteId, hoursAgo],
  );

describe('POST /api/sites/[id]/checks', () => {
  it('with V2_CHECKS_PUBLIC unset: 404 before anything else runs', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    const p = await person(h.db, 'off');
    const s = await keptSite(h.db, p.accountId);
    as(p);
    expect((await recheck(s.id)).status).toBe(404);
    expect(h.log).toEqual([]);
    expect(await queued(s.id)).toEqual([]);
  });

  it('CRAWL_PAUSED and V2_PIPELINE unset: 503 before the session is read', async () => {
    const p = await person(h.db, 'paused');
    const s = await keptSite(h.db, p.accountId);
    as(p);
    vi.stubEnv('CRAWL_PAUSED', '1');
    const paused = await recheck(s.id);
    expect([paused.status, await paused.json()]).toEqual([503, { code: 'paused' }]);
    vi.stubEnv('CRAWL_PAUSED', '');
    vi.stubEnv('V2_PIPELINE', '');
    const off = await recheck(s.id);
    expect([off.status, await off.json()]).toEqual([503, { code: 'unavailable' }]);
    expect(h.log).toEqual([]);
  });

  it('signed out: 401, and no service-role client', async () => {
    const res = await recheck(randomUUID());
    expect([res.status, await res.json()]).toEqual([401, { code: 'auth_required' }]);
    expect(h.log).toEqual(['supabaseServer']);
  });

  it('a stranger, a malformed id and an unknown id are the same 404, with no service-role client', async () => {
    const owner = await person(h.db, 'owner');
    const s = await keptSite(h.db, owner.accountId);
    as(await person(h.db, 'stranger'));
    for (const id of [s.id, 'not-an-id', randomUUID(), s.id.toUpperCase()]) {
      const res = await recheck(id);
      expect([res.status, await res.json()], id).toEqual([404, { code: 'not_found' }]);
    }
    expect(h.log).not.toContain('supabaseAdmin');
    expect(await queued(s.id)).toEqual([]);
  });

  it('a member queues a manual re-check, sent once, check_started once; a repeat in the bucket is not new', async () => {
    pinBucket();
    const p = await person(h.db, 'member');
    const s = await keptSite(h.db, p.accountId);
    as(p);
    const res = await recheck(s.id);
    expect(res.status).toBe(202);
    const body = (await res.json()) as { checkId: string; created: boolean };
    expect(body).toEqual({ checkId: expect.any(String), created: true });
    expect(await queued(s.id)).toEqual([{ id: body.checkId, trigger: 'manual' }]);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.capture.mock.calls).toEqual([
      [
        'check_started',
        { accountId: p.accountId, userId: p.id },
        checkStarted('manual', body.checkId),
      ],
    ]);

    const again = await recheck(s.id);
    expect(await again.json()).toEqual({ checkId: body.checkId, created: false });
    expect(h.capture).toHaveBeenCalledTimes(1);
    expect(await queued(s.id)).toHaveLength(1);
  });

  it('a form post is answered with a 303 to the site’s page', async () => {
    const p = await person(h.db, 'form');
    const s = await keptSite(h.db, p.accountId);
    as(p);
    const res = await recheck(s.id, 'application/x-www-form-urlencoded', '');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/sites/${s.id}?notice=check_asked`);
  });

  describe('the button, while a check of the site is under way', () => {
    /** A check of the site in this state, queued and last heard from this many minutes ago. */
    const under = (
      siteId: string,
      trigger: string,
      status: 'queued' | 'running' | 'deferred',
      queuedMin: number,
      heardMin = 0,
    ) =>
      h.db.query(
        `insert into public.checks (id, site_id, status, trigger, grade_version, queued_at,
                                    heartbeat_at, started_at, deferred_until, progress)
         values ($1, $2, $3, $4, '2.0.0', now() - make_interval(mins => $5),
                 now() - make_interval(mins => $6),
                 case when $3 = 'queued' then null else now() - make_interval(mins => $5) end,
                 case when $3 = 'deferred' then now() + interval '20 minutes' end,
                 case when $3 = 'running' then '{"phase":"crawl"}'::jsonb end)`,
        [randomUUID(), siteId, status, trigger, queuedMin, heardMin],
      );
    const press = async (siteId: string) => {
      const res = await recheck(siteId, 'application/x-www-form-urlencoded', '');
      expect(res.status).toBe(303);
      return new URL(res.headers.get('location')!, 'https://crawlmouse.com').searchParams.get(
        'notice',
      );
    };

    it.each([
      ['a scheduled one runs', 'scheduled', 'running', 30, 0, 'check_running'],
      ['a scheduled one is queued', 'scheduled', 'queued', 1, 0, 'check_queued'],
      ['a re-check waits in line', 'manual', 'queued', 20, 1, 'check_queued'],
      ['a fix’s re-check is queued', 'fix_recheck', 'queued', 1, 0, 'check_queued'],
    ] as const)(
      '%s: it says so, and asks for nothing',
      async (_n, trigger, status, q, hb, code) => {
        const p = await person(h.db, `press-${trigger}-${status}`);
        const s = await keptSite(h.db, p.accountId);
        as(p);
        await under(s.id, trigger, status, q, hb);
        const before = (await queued(s.id)).length;
        expect(await press(s.id)).toBe(code);
        expect(await queued(s.id)).toHaveLength(before);
        expect(h.send).not.toHaveBeenCalled();
        expect(h.capture).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['the scheduled one is deferred', 'scheduled', 'deferred', 150, 30],
      ['a queued one’s run never came', 'manual', 'queued', 20, 20],
    ] as const)('%s: a new one is asked for', async (_n, trigger, status, q, hb) => {
      const p = await person(h.db, `past-${trigger}-${status}`);
      const s = await keptSite(h.db, p.accountId);
      as(p);
      await under(s.id, trigger, status, q, hb);
      expect(await press(s.id)).toBe('check_asked');
      expect(h.send).toHaveBeenCalledTimes(1);
    });

    it('a second press finds the first one’s check, sends its event again and says it waits', async () => {
      pinBucket();
      const p = await person(h.db, 'press-twice');
      const s = await keptSite(h.db, p.accountId);
      as(p);
      expect(await press(s.id)).toBe('check_asked');
      expect(await press(s.id)).toBe('check_queued');
      expect(await queued(s.id)).toHaveLength(1);
      expect(h.send).toHaveBeenCalledTimes(2);
    });
  });

  it('a body with any field is 400', async () => {
    const p = await person(h.db, 'fields');
    const s = await keptSite(h.db, p.accountId);
    as(p);
    expect((await recheck(s.id, 'application/json', '{"trigger":"scheduled"}')).status).toBe(400);
    expect(await queued(s.id)).toEqual([]);
  });

  it('the third Free re-check in 24 hours is 429 with Retry-After; nothing sent, no event', async () => {
    const p = await person(h.db, 'capped');
    const s = await keptSite(h.db, p.accountId);
    await pastRecheck(s.id, 3);
    await pastRecheck(s.id, 2);
    as(p);
    const res = await recheck(s.id);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ code: 'capped', nextAllowedAt: expect.any(String) });
    const retry = Number(res.headers.get('retry-after'));
    expect(retry).toBeGreaterThan(20.9 * 3600);
    expect(retry).toBeLessThanOrEqual(21 * 3600);
    expect(h.send).not.toHaveBeenCalled();
    expect(h.capture).not.toHaveBeenCalled();
  });

  it('the third Free re-check from the page goes back to it with the notice and the next time', async () => {
    const p = await person(h.db, 'cappedform');
    const s = await keptSite(h.db, p.accountId);
    await pastRecheck(s.id, 3);
    await pastRecheck(s.id, 2);
    as(p);
    const res = await recheck(s.id, 'application/x-www-form-urlencoded', '');
    expect(res.status).toBe(303);
    const to = new URL(res.headers.get('location')!, 'https://crawlmouse.com');
    expect(to.pathname).toBe(`/sites/${s.id}`);
    expect(to.searchParams.get('notice')).toBe('capped');
    expect(Date.parse(to.searchParams.get('next')!)).toBeGreaterThan(Date.now() + 20.9 * 3600_000);
    expect([...to.searchParams.keys()]).toEqual(['notice', 'next']);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('a user on a Free and a Pro account gets each account’s own cap (R3)', async () => {
    const u = await person(h.db, 'both');
    const proOwner = await person(h.db, 'pro-owner');
    await makePaid(h.db, proOwner.accountId, 'pro');
    await addSeat(h.db, proOwner.accountId, u, 'developer');
    // The user acts in the Pro account by default; the Free site still has the Free cap.
    await h.db.query(`update public.users set default_account_id = $2 where id = $1`, [
      u.id,
      proOwner.accountId,
    ]);
    const freeSite = await keptSite(h.db, u.accountId);
    const proSite = await keptSite(h.db, proOwner.accountId);
    for (const s of [freeSite, proSite]) {
      await pastRecheck(s.id, 3);
      await pastRecheck(s.id, 2);
    }
    as(u);
    expect((await recheck(freeSite.id)).status).toBe(429);
    expect((await recheck(proSite.id)).status).toBe(202);
  });

  it('a developer may re-check; a scoped seat outside the site is 404', async () => {
    const owner = await person(h.db, 'agency');
    await makePaid(h.db, owner.accountId, 'agency');
    const mine = await keptSite(h.db, owner.accountId);
    const other = await keptSite(h.db, owner.accountId);
    const dev = await person(h.db, 'dev');
    await addSeat(h.db, owner.accountId, dev, 'developer', [mine.id]);
    as(dev);
    expect((await recheck(mine.id)).status).toBe(202);
    expect((await recheck(other.id)).status).toBe(404);
    expect(await queued(other.id)).toEqual([]);
  });

  it('a removed site is 404 and a paused one 409 with its reason; nothing queued or sent', async () => {
    const p = await person(h.db, 'gone');
    const removed = await keptSite(h.db, p.accountId, { removed_at: new Date().toISOString() });
    const paused = await keptSite(h.db, p.accountId, { paused_reason: 'trial_ended' });
    as(p);
    const r = await recheck(removed.id);
    expect([r.status, await r.json()]).toEqual([404, { code: 'not_found' }]);
    const q = await recheck(paused.id);
    expect([q.status, await q.json()]).toEqual([
      409,
      { code: 'site_paused', pausedReason: 'trial_ended' },
    ]);
    expect(h.send).not.toHaveBeenCalled();
    expect(await queued(paused.id)).toEqual([]);
  });

  it('a bucket check that has started gives way to the next bucket: 202 with a new check (CC-28 D11)', async () => {
    pinBucket();
    const p = await person(h.db, 'running');
    const s = await keptSite(h.db, p.accountId);
    as(p);
    const first = (await (await recheck(s.id)).json()) as { checkId: string };
    await h.db.query(`select public.claim_check($1, 'run-1', '{"phase":"crawl"}'::jsonb)`, [
      first.checkId,
    ]);
    h.send.mockClear();
    const res = await recheck(s.id);
    const body = (await res.json()) as { checkId: string };
    expect(res.status).toBe(202);
    expect(body.checkId).not.toBe(first.checkId);
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('a next bucket whose check has also started is 409 check_running, nothing sent', async () => {
    pinBucket();
    const p = await person(h.db, 'running2');
    const s = await keptSite(h.db, p.accountId);
    as(p);
    const first = (await (await recheck(s.id)).json()) as { checkId: string };
    await h.db.query(`select public.claim_check($1, 'run-1', '{"phase":"crawl"}'::jsonb)`, [
      first.checkId,
    ]);
    await h.db.query(`select public.fail_check($1, 'internal')`, [first.checkId]);
    const second = (await (await recheck(s.id)).json()) as { checkId: string };
    await h.db.query(`select public.claim_check($1, 'run-2', '{"phase":"crawl"}'::jsonb)`, [
      second.checkId,
    ]);
    h.send.mockClear();
    h.capture.mockClear();
    const res = await recheck(s.id);
    expect([res.status, await res.json()]).toEqual([
      409,
      { code: 'check_running', checkId: second.checkId },
    ]);
    expect(h.send).not.toHaveBeenCalled();
    expect(h.capture).not.toHaveBeenCalled();
  });

  it('when the next bucket’s check has also ended: 429 recently_checked with Retry-After; a form gets its notice', async () => {
    pinBucket();
    const p = await person(h.db, 'ended');
    const s = await keptSite(h.db, p.accountId);
    as(p);
    for (const run of ['run-1', 'run-2']) {
      const c = (await (await recheck(s.id)).json()) as { checkId: string };
      await h.db.query(`select public.claim_check($1, $2, '{"phase":"crawl"}'::jsonb)`, [
        c.checkId,
        run,
      ]);
      await h.db.query(`select public.fail_check($1, 'internal')`, [c.checkId]);
    }
    h.send.mockClear();
    h.capture.mockClear();
    const bucketEnd = new Date((Math.floor(Date.now() / 120_000) + 1) * 120_000).toISOString();
    const res = await recheck(s.id);
    expect([res.status, await res.json()]).toEqual([
      429,
      { code: 'recently_checked', nextAllowedAt: bucketEnd },
    ]);
    const retry = Number(res.headers.get('retry-after'));
    expect(retry).toBeGreaterThanOrEqual(1);
    expect(retry).toBeLessThanOrEqual(120);
    const form = await recheck(s.id, 'application/x-www-form-urlencoded', '');
    expect([form.status, form.headers.get('location')]).toEqual([
      303,
      `/sites/${s.id}?notice=recently_checked&next=${encodeURIComponent(bucketEnd)}`,
    ]);
    expect(h.send).not.toHaveBeenCalled();
    expect(h.capture).not.toHaveBeenCalled();
  });

  it('at the day’s global:audits:day ceiling: 503 capacity, nothing queued or sent, the count unchanged', async () => {
    const p = await person(h.db, 'ceiling');
    const s = await keptSite(h.db, p.accountId);
    as(p);
    const g = globalSlot(Date.now());
    const read = async () =>
      (
        await h.db.query<{ request_count: number }>(
          `select request_count from public.rate_limits where bucket_key = $1 and window_start = $2`,
          [g.bucket, g.window_start],
        )
      ).rows[0]?.request_count ?? 0;
    const before = await read();
    const put = (n: number) =>
      h.db.query(
        `insert into public.rate_limits (bucket_key, window_start, request_count) values ($1, $2, $3)
         on conflict (bucket_key, window_start) do update set request_count = excluded.request_count`,
        [g.bucket, g.window_start, n],
      );
    await put(GLOBAL_AUDITS_PER_DAY);
    try {
      const res = await recheck(s.id);
      expect([res.status, await res.json()]).toEqual([503, { code: 'capacity' }]);
      expect(await read()).toBe(GLOBAL_AUDITS_PER_DAY);
    } finally {
      await put(before);
    }
    expect(await queued(s.id)).toEqual([]);
    expect(h.send).not.toHaveBeenCalled();
    expect(h.capture).not.toHaveBeenCalled();
  });
});

// Row 17 (CTO notes 064, 065): a full render, asked for with `full_render` by a Pro or Agency member.
describe('POST /api/sites/[id]/checks with full_render', () => {
  const READY = {
    V2_READABLE_POINT: '1',
    CLOUDFLARE_ACCOUNT_ID: 'acct',
    CLOUDFLARE_BROWSER_RENDERING_TOKEN: 'tok',
    RENDER_MAX_BROWSER_SECONDS_PER_CHECK: '900',
    RENDER_MAX_BROWSER_SECONDS_PER_DAY: '36000',
  };
  beforeEach(() => {
    for (const [k, v] of Object.entries(READY)) vi.stubEnv(k, v);
    vi.stubEnv('V2_HIDE_FEATURES', '');
  });
  const full = (id: string, form = false) =>
    form
      ? recheck(id, 'application/x-www-form-urlencoded', 'full_render=1')
      : recheck(id, 'application/json', '{"full_render":true}');
  const uses = async (accountId: string) =>
    (
      await h.db.query<{ check_id: string }>(
        `select check_id from public.full_render_uses where account_id = $1 order by taken_at`,
        [accountId],
      )
    ).rows.map((r) => r.check_id);
  const paid = async (tag: string, tier: 'pro' | 'agency' = 'pro') => {
    const p = await person(h.db, tag);
    await makePaid(h.db, p.accountId, tier);
    const s = await keptSite(h.db, p.accountId);
    as(p);
    return { p, s };
  };

  it('Pro: takes one of the month’s under a new check, queues it, and sends fullRender', async () => {
    const { p, s } = await paid('full-pro');
    const res = await full(s.id);
    expect(res.status).toBe(202);
    const { checkId } = (await res.json()) as { checkId: string };
    expect(await queued(s.id)).toEqual([{ id: checkId, trigger: 'manual' }]);
    expect(await uses(p.accountId)).toEqual([checkId]);
    expect(h.send).toHaveBeenCalledTimes(1);
    const sent = h.send.mock.calls[0]![0] as { data: { checkId: string; fullRender?: boolean } };
    expect(sent.data).toMatchObject({ checkId, fullRender: true });
  });

  it('a form post from the page asks the same and goes back to the site', async () => {
    const { p, s } = await paid('full-form');
    const res = await full(s.id, true);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/sites/${s.id}?notice=check_asked`);
    expect(await uses(p.accountId)).toHaveLength(1);
  });

  it('Free: 402, nothing taken, queued or sent', async () => {
    const p = await person(h.db, 'full-free');
    const s = await keptSite(h.db, p.accountId);
    as(p);
    const res = await full(s.id);
    expect([res.status, await res.json()]).toEqual([
      402,
      { code: 'upgrade_required', gate: 'fullRendersPerMonth' },
    ]);
    expect(await uses(p.accountId)).toEqual([]);
    expect(await queued(s.id)).toEqual([]);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('the month spent: 409 full_renders_used, nothing queued', async () => {
    const { p, s } = await paid('full-spent');
    for (let i = 0; i < 10; i++) {
      await h.db.query(`select public.take_full_render($1, $2, 10)`, [p.accountId, randomUUID()]);
    }
    const res = await full(s.id);
    expect([res.status, await res.json()]).toEqual([409, { code: 'full_renders_used' }]);
    expect(await queued(s.id)).toEqual([]);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('a check of the site already running: 409 check_running, nothing taken', async () => {
    const { p, s } = await paid('full-busy');
    expect((await recheck(s.id)).status).toBe(202);
    h.send.mockClear();
    const res = await full(s.id);
    expect([res.status, (await res.json()).code]).toEqual([409, 'check_running']);
    expect(await uses(p.accountId)).toEqual([]);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('today’s render time cannot hold one: 503 render_day_full until 00:00 UTC, nothing taken', async () => {
    const { p, s } = await paid('full-day');
    const day = new Date().toISOString().slice(0, 10);
    await h.db.query(
      `insert into public.render_budget_days (day, committed_ms) values ($1, 33000000)
       on conflict (day) do update set committed_ms = 33000000`,
      [day],
    );
    try {
      const res = await full(s.id);
      expect([res.status, (await res.json()).code]).toEqual([503, 'render_day_full']);
      expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(Number(res.headers.get('retry-after'))).toBeLessThanOrEqual(86_400);
      expect(await uses(p.accountId)).toEqual([]);
    } finally {
      await h.db.query(`delete from public.render_budget_days where day = $1`, [day]);
    }
  });

  it('not ready here (the Readable-point switch off): 503 full_render_unavailable, nothing taken', async () => {
    vi.stubEnv('V2_READABLE_POINT', '');
    const { p, s } = await paid('full-off');
    const res = await full(s.id);
    expect([res.status, (await res.json()).code]).toEqual([503, 'full_render_unavailable']);
    expect(await uses(p.accountId)).toEqual([]);
  });

  it('refused by the re-check cap after the take: 429, and the use given back', async () => {
    const { p, s } = await paid('full-capped', 'agency');
    for (let i = 0; i < GATES_AGENCY_MANUAL; i++) await pastRecheck(s.id, 1);
    const res = await full(s.id);
    expect(res.status).toBe(429);
    expect(await uses(p.accountId)).toEqual([]);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('any other field, or full_render with another value, is 400', async () => {
    const { s } = await paid('full-bad');
    expect((await recheck(s.id, 'application/json', '{"full_render":"yes"}')).status).toBe(400);
    expect((await recheck(s.id, 'application/json', '{"full_render":true,"x":1}')).status).toBe(
      400,
    );
    expect(await queued(s.id)).toEqual([]);
  });
});
