import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import { adminOver, keptSite, makePaid, person } from '@/lib/v2/account/sites-test-support';
import { deployHookPath } from '@/lib/v2/account/deploy-hook';

// POST /api/hooks/deploy/[hook] (Goal 1 row 20). The service-role client is the PostgREST stand-in
// over PGlite with every migration applied, so request_capped_check runs for real; Inngest's send
// and the rate limiter are fakes.

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  log: [] as string[],
  send: vi.fn(async (_e: unknown) => undefined),
  /** Each bucket's count in this case: the limiter counts for real, as increment_rate_limit does. */
  counts: new Map<string, number>(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    h.log.push('supabaseAdmin');
    // Each RPC is logged, so a case can tell the route's own refusal from the database's.
    const admin = adminOver(h.db);
    const rpc = admin.rpc.bind(admin);
    return Object.assign(admin, {
      rpc: (fn: string, args?: Record<string, unknown>) => {
        h.log.push(`rpc:${fn}`);
        return rpc(fn, args);
      },
    });
  },
}));
vi.mock('../../../../../../../inngest/client', () => ({ inngest: { send: h.send } }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async (key: string, limit: number) => {
    h.log.push(`rateLimit:${key}`);
    const n = (h.counts.get(key) ?? 0) + 1;
    h.counts.set(key, n);
    return { allowed: n <= limit, remaining: Math.max(0, limit - n), resetAt: new Date() };
  },
}));

import { POST } from './route';

const SECRET = 'a-test-secret-that-is-at-least-32-characters';

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
beforeEach(() => {
  h.log.length = 0;
  h.send.mockClear();
  h.counts.clear();
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_PIPELINE', '1');
  vi.stubEnv('CRAWL_PAUSED', '');
  vi.stubEnv('DEPLOY_HOOK_SECRET', SECRET);
});
afterEach(() => vi.unstubAllEnvs());

const hookOf = async (siteId: string) => {
  const { rows } = await h.db.query<{ created_at: Date }>(
    `select created_at from public.sites where id = $1`,
    [siteId],
  );
  return deployHookPath(siteId, rows[0]!.created_at.toISOString(), SECRET).split('/').at(-1)!;
};
/** A deploy provider's sending address: many of its customers' deploys arrive from it. */
const PROVIDER_IP = '76.76.21.21';
const post = (hook: string, ip = PROVIDER_IP) =>
  POST(
    new Request(`https://crawlmouse.com/api/hooks/deploy/${hook}`, {
      method: 'POST',
      headers: { 'x-forwarded-for': ip },
    }),
    { params: Promise.resolve({ hook }) },
  );
/** A signature that is not the site's: the hook with its last character changed. */
const forge = (hook: string) => `${hook.slice(0, -1)}${hook.endsWith('a') ? 'b' : 'a'}`;
/** The limit the route sets on one site's signed calls, and on one address's failed ones. */
const PER_HOUR = 60;
const answer = async (res: Response) => [res.status, await res.json()] as const;
const deploysOf = async (siteId: string) =>
  (
    await h.db.query<{ trigger: string }>(
      `select trigger from public.checks where site_id = $1 and trigger = 'deploy'`,
      [siteId],
    )
  ).rows.length;

/** A Pro account with a primary site and its staging site. */
async function staged() {
  const p = await person(h.db, 'deploy');
  await makePaid(h.db, p.accountId, 'pro');
  const primary = await keptSite(h.db, p.accountId);
  const staging = await keptSite(h.db, p.accountId, { staging_of_site_id: primary.id });
  return { p, primary, staging };
}

describe('POST /api/hooks/deploy/[hook]', () => {
  it('queues a deploy check of the staging site: 202 with its id, and the pipeline is told', async () => {
    const { staging } = await staged();
    const res = await post(await hookOf(staging.id));
    const [status, body] = await answer(res);
    expect(status).toBe(202);
    expect(body).toMatchObject({ checkId: expect.any(String), created: true });
    expect(await deploysOf(staging.id)).toBe(1);
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('a second deploy inside the bucket finds the same check, and queues no other', async () => {
    const { staging } = await staged();
    const hook = await hookOf(staging.id);
    const first = (await answer(await post(hook)))[1];
    const [status, again] = await answer(await post(hook));
    expect(status).toBe(202);
    expect(again).toEqual({ checkId: first.checkId, created: false });
    expect(await deploysOf(staging.id)).toBe(1);
  });

  // Finding f-deploy-hook-409-while-running (row 20): deploys in one window share one check, so a
  // repeat answers 202 with that check whatever state it is in; a CI step reads a 4xx as a failure.
  // The states a row can take here without a built check; finished and partial are the store's
  // (sites-store.test.ts), since request_capped_check answers every state the same way.
  const moveTo: Record<string, string> = {
    running: `status = 'running', started_at = queued_at, progress = '{}'::jsonb`,
    deferred: `status = 'deferred', started_at = queued_at, deferred_until = now() + interval '1 hour'`,
    failed: `status = 'failed', started_at = queued_at, finished_at = now(), failure_reason = 'internal'`,
  };
  for (const [state, set] of Object.entries(moveTo)) {
    it(`a second deploy inside the bucket shares the check while it is ${state}: 202, the same id`, async () => {
      const { staging } = await staged();
      const hook = await hookOf(staging.id);
      const first = (await answer(await post(hook)))[1];
      await h.db.query(`update public.checks set ${set} where id = $1`, [first.checkId]);
      h.send.mockClear();
      const [status, again] = await answer(await post(hook));
      expect(status).toBe(202);
      expect(again).toEqual({ checkId: first.checkId, created: false });
      expect(await deploysOf(staging.id)).toBe(1);
      // the check has left `queued`: no run is to start, so nothing is sent
      expect(h.send).not.toHaveBeenCalled();
    });
  }

  it('a wrong signature is the same 404 as no site, and queues nothing', async () => {
    const { staging } = await staged();
    const hook = await hookOf(staging.id);
    const forged = `${hook.slice(0, -1)}${hook.endsWith('a') ? 'b' : 'a'}`;
    expect(await answer(await post(forged))).toEqual([404, { code: 'not_found' }]);
    expect(await deploysOf(staging.id)).toBe(0);
  });

  it('a site that is not a staging site is a 404, even with its own signature', async () => {
    const { primary } = await staged();
    expect((await post(await hookOf(primary.id))).status).toBe(404);
  });

  it('a removed staging site is a 404', async () => {
    const { staging } = await staged();
    const hook = await hookOf(staging.id);
    await h.db.query(`update public.sites set removed_at = now() where id = $1`, [staging.id]);
    expect((await post(hook)).status).toBe(404);
    // Refused by the route itself, before it asks the database for a check.
    expect(h.log.filter((x) => x.startsWith('rpc:'))).toEqual([]);
  });

  it('an account whose deletion is confirmed: the same 404, and no check; restored, it queues again', async () => {
    const { p, staging } = await staged();
    const hook = await hookOf(staging.id);
    const mark = (confirmed: string, purge: string) =>
      h.db.query(
        `update public.accounts set deletion_confirmed_at = ${confirmed}, purge_after = ${purge} where id = $1`,
        [p.accountId],
      );
    await mark('now()', `now() + interval '7 days'`);
    const res = await post(hook);
    const unknown = await post(
      `${'1'.repeat(8)}-1111-4111-8111-${'1'.repeat(12)}.${'a'.repeat(32)}`,
    );
    expect(await answer(res)).toEqual(await answer(unknown));
    expect(res.status).toBe(404);
    // Refused by the route itself, before it asks the database for a check.
    expect(h.log.filter((x) => x.startsWith('rpc:'))).toEqual([]);
    expect(await deploysOf(staging.id)).toBe(0);
    expect(h.send).not.toHaveBeenCalled();

    await mark('null', 'null');
    expect((await post(hook)).status).toBe(202);
  });

  it('a marked account on a plan with no deploy hooks is the 404, not the 402', async () => {
    const p = await person(h.db, 'deploy-free-marked');
    const primary = await keptSite(h.db, p.accountId);
    const staging = await keptSite(h.db, p.accountId, { staging_of_site_id: primary.id });
    await h.db.query(
      `update public.accounts set deletion_confirmed_at = now(), purge_after = now() + interval '7 days' where id = $1`,
      [p.accountId],
    );
    expect((await post(await hookOf(staging.id))).status).toBe(404);
  });

  it('an account whose plan has no deploy hooks: 402, nothing queued', async () => {
    // A Free account holding a staging site, as one does after its Pro trial ends.
    const p = await person(h.db, 'deploy-free');
    const primary = await keptSite(h.db, p.accountId);
    const staging = await keptSite(h.db, p.accountId, { staging_of_site_id: primary.id });
    expect(await answer(await post(await hookOf(staging.id)))).toEqual([
      402,
      { code: 'upgrade_required' },
    ]);
    expect(await deploysOf(staging.id)).toBe(0);
  });

  it('with no secret configured: 503 before anything is read', async () => {
    vi.stubEnv('DEPLOY_HOOK_SECRET', '');
    expect(
      await answer(
        await post(`${'1'.repeat(8)}-1111-4111-8111-${'1'.repeat(12)}.${'a'.repeat(32)}`),
      ),
    ).toEqual([503, { code: 'not_configured' }]);
    expect(h.log).toEqual([]);
  });

  it('a malformed address is a 404 before any read', async () => {
    expect((await post('nope')).status).toBe(404);
    expect(h.log).not.toContain('supabaseAdmin');
  });

  describe('the hour limits (note 030: a provider sends many customers’ deploys from one address)', () => {
    it('two sites behind one address: one site over its hour does not stop the other', async () => {
      const a = await staged();
      const b = await staged();
      const hookA = await hookOf(a.staging.id);
      // Site A spends its hour from the provider's address (each finds the check it queued).
      for (let i = 0; i < PER_HOUR; i++) expect((await post(hookA)).status).toBe(202);
      expect(await answer(await post(hookA))).toEqual([429, { code: 'rate_limited' }]);
      const [status] = await answer(await post(await hookOf(b.staging.id)));
      expect(status).toBe(202);
      expect(await deploysOf(b.staging.id)).toBe(1);
      expect(await deploysOf(a.staging.id)).toBe(1);
    });

    it('signed calls are never counted against the sending address', async () => {
      const { staging } = await staged();
      const hook = await hookOf(staging.id);
      for (let i = 0; i < PER_HOUR + 5; i++) await post(hook);
      expect(h.counts.get(`deploy-hook:fail:ip:${PROVIDER_IP}`) ?? 0).toBe(0);
      expect(h.counts.get(`deploy-hook:site:${staging.id}`)).toBe(PER_HOUR + 5);
    });

    it('failed signatures are limited per address: 404s, then 429, and nothing is queued', async () => {
      const { staging } = await staged();
      const forged = forge(await hookOf(staging.id));
      for (let i = 0; i < PER_HOUR; i++) {
        expect((await post(forged, '203.0.113.9')).status).toBe(404);
      }
      expect(await answer(await post(forged, '203.0.113.9'))).toEqual([
        429,
        { code: 'rate_limited' },
      ]);
      // An unknown site is a failure too, counted the same way.
      expect(
        (
          await post(
            `${'1'.repeat(8)}-1111-4111-8111-${'1'.repeat(12)}.${'a'.repeat(32)}`,
            '203.0.113.9',
          )
        ).status,
      ).toBe(429);
      expect(await deploysOf(staging.id)).toBe(0);
    });

    it('an address over its failures still delivers a deploy whose signature is right', async () => {
      const { staging } = await staged();
      const hook = await hookOf(staging.id);
      h.counts.set(`deploy-hook:fail:ip:${PROVIDER_IP}`, PER_HOUR * 3);
      expect((await post(hook)).status).toBe(202);
      expect(await deploysOf(staging.id)).toBe(1);
    });

    it('forged calls naming a site do not spend that site’s hour', async () => {
      const { staging } = await staged();
      const hook = await hookOf(staging.id);
      for (let i = 0; i < PER_HOUR + 1; i++) await post(forge(hook), `198.51.100.${i % 250}`);
      expect(h.counts.get(`deploy-hook:site:${staging.id}`) ?? 0).toBe(0);
      expect((await post(hook)).status).toBe(202);
    });
  });

  it('with V2_CHECKS_PUBLIC unset: 404 before anything else runs', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    expect((await post('nope')).status).toBe(404);
    expect(h.log).toEqual([]);
  });
});
