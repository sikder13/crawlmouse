import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// POST /api/hooks/deploy/[hook] for a kept site (issue #763), over PGlite with every migration applied.
// Inngest's send and the rate limiter are fakes; the staging site's own cases are in route.test.ts.

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  rpcs: [] as string[],
  send: vi.fn(async (_e: unknown): Promise<unknown> => undefined),
  counts: new Map<string, number>(),
  captured: [] as unknown[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@sentry/nextjs', () => ({ captureException: (e: unknown) => h.captured.push(e) }));
vi.mock('@/lib/supabase/admin', async () => {
  const { adminOver } = await import('@/lib/v2/account/sites-test-support');
  return {
    supabaseAdmin: () => {
      const admin = adminOver(h.db);
      const rpc = admin.rpc.bind(admin);
      return Object.assign(admin, {
        rpc: (fn: string, args?: Record<string, unknown>) => {
          h.rpcs.push(fn);
          return rpc(fn, args);
        },
      });
    },
  };
});
vi.mock('../../../../../../../inngest/client', () => ({ inngest: { send: h.send } }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async (key: string, limit: number) => {
    const n = (h.counts.get(key) ?? 0) + 1;
    h.counts.set(key, n);
    return { allowed: n <= limit, remaining: 0, resetAt: new Date(Date.now() + 90_000) };
  },
}));

import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import { deployHookPath } from '@/lib/v2/account/deploy-hook';
import {
  createSiteHook,
  revokeSiteHook,
  siteHook,
  siteHookPath,
} from '@/lib/v2/account/site-deploy-hook';
import { adminOver, keptSite, makePaid, person } from '@/lib/v2/account/sites-test-support';
import { POST } from './route';

const SECRET = 'a-test-secret-that-is-at-least-32-characters';
const IP = '76.76.21.21';
const FAILED = `deploy-hook:fail:ip:${IP}`;
const NOT_FOUND = [404, { code: 'not_found' }];
const T0 = Date.parse('2026-12-30T10:00:00.000Z');

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: T0 });
  h.rpcs.length = 0;
  h.captured.length = 0;
  h.send.mockReset();
  h.counts.clear();
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_PIPELINE', '1');
  vi.stubEnv('CRAWL_PAUSED', '');
  vi.stubEnv('DEPLOY_HOOK_SECRET', SECRET);
  vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', '1');
  vi.stubEnv('V2_MONITORING_ENGINE', '1');
  vi.stubEnv('V2_SPRINT_PREVIEW_USERS', '');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const run = async (sql: string, params: unknown[] = []) =>
  (await h.db.query<Record<string, unknown>>(sql, params)).rows;

/** A paid account with one kept site and its hook. */
async function kept(tier: 'pro' | 'free' = 'pro') {
  const p = await person(h.db, 'kept');
  if (tier === 'pro') await makePaid(h.db, p.accountId, tier);
  const site = await keptSite(h.db, p.accountId);
  return { p, site, token: await newHook(site.id) };
}
const newHook = async (siteId: string) =>
  (await createSiteHook(adminOver(h.db), siteId, { provider: 'generic', label: null }))!;
const endHook = async (siteId: string) => {
  const hook = await siteHook(adminOver(h.db), siteId);
  await revokeSiteHook(adminOver(h.db), hook!.id, new Date());
};

const call = async (hook: string, body?: unknown, query = '', ip = IP) => {
  const res = await POST(
    new Request(`https://crawlmouse.com/api/hooks/deploy/${hook}${query}`, {
      method: 'POST',
      headers: { 'x-forwarded-for': ip, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve({ hook }) },
  );
  return { res, said: [res.status, await res.json()] as const };
};
const addressOf = (siteId: string, token: string) => siteHookPath(siteId, token).split('/').at(-1)!;
const unknown = () => addressOf(randomUUID(), 'x'.repeat(43));

type Event = { id: string; name: string; data: { siteId: string; deployRef: unknown; at: string } };
const events = () => h.send.mock.calls.map(([e]) => e as Event);
/** The looks asked for, each event id once, as Inngest runs them. */
const looks = () => [...new Map(events().map((e) => [e.id, e])).values()];
const nothingScheduled = async (siteId?: string) => {
  expect(h.send).not.toHaveBeenCalled();
  if (siteId)
    expect(await run(`select 1 from public.looks where site_id = $1`, [siteId])).toEqual([]);
};
const row = async (siteId: string) =>
  (
    await run(
      `select fire_count, last_deploy_ref from public.deploy_hooks where site_id = $1 and revoked_at is null`,
      [siteId],
    )
  )[0];

describe('a kept site’s hook', () => {
  it('answers 202 and asks for one look two minutes later, with no audit', async () => {
    const { site, token } = await kept();
    const { said } = await call(addressOf(site.id, token), { deploy_ref: 'dpl_1' });
    expect(said).toEqual([202, { lookAt: '2026-12-30T10:02:00.000Z' }]);
    expect(events()).toEqual([
      {
        id: expect.stringMatching(/^look-deploy:/),
        name: 'look.deploy.requested',
        data: { siteId: site.id, deployRef: 'dpl_1', at: '2026-12-30T10:02:00.000Z' },
      },
    ]);
    expect(h.rpcs).not.toContain('request_capped_check');
    expect(await run(`select 1 from public.checks where site_id = $1`, [site.id])).toEqual([]);
    expect(JSON.stringify(events())).not.toContain(token);
  });

  it('works with no body and with DEPLOY_HOOK_SECRET unset, which signs staging hooks alone', async () => {
    vi.stubEnv('DEPLOY_HOOK_SECRET', '');
    const { site, token } = await kept();
    expect((await call(addressOf(site.id, token))).said[0]).toBe(202);
    expect(events()[0]!.data.deployRef).toBeNull();
  });

  it('answers the same call again within the window as the first, and asks for no second look', async () => {
    const { site, token } = await kept();
    const address = addressOf(site.id, token);
    const first = (await call(address, { deploy_ref: 'dpl_1' })).said;
    for (const later of [1_000, 119_000, 599_000]) {
      vi.setSystemTime(T0 + later);
      expect((await call(address, { deploy_ref: 'dpl_1' })).said).toEqual(first);
    }
    expect(looks()).toHaveLength(1);
    expect((await row(site.id))!.fire_count).toBe(1);

    vi.setSystemTime(T0 + 599_500);
    await call(address, { deploy_ref: 'dpl_2' });
    expect(looks().map((e) => e.data.deployRef)).toEqual(['dpl_1', 'dpl_2']);
  });

  it('takes calls that name no deploy as one until its look starts, and the next as a new one', async () => {
    const { site, token } = await kept();
    const address = addressOf(site.id, token);
    const first = (await call(address)).said;
    vi.setSystemTime(T0 + 119_999);
    expect((await call(address)).said).toEqual(first);
    expect(looks()).toHaveLength(1);
    vi.setSystemTime(T0 + 120_000);
    await call(address);
    expect(looks()).toHaveLength(2);
  });

  it('asks for one look when the same call arrives many times at once', async () => {
    const { site, token } = await kept();
    const address = addressOf(site.id, token);
    const all = await Promise.all(
      Array.from({ length: 6 }, () => call(address, { deploy_ref: 'dpl_1' })),
    );
    expect(new Set(all.map((a) => JSON.stringify(a.said))).size).toBe(1);
    expect(all[0]!.said[0]).toBe(202);
    expect(looks()).toHaveLength(1);
    expect((await row(site.id))!.fire_count).toBe(1);
  });

  it('answers 503 when the look could not be asked for, and a repeat asks for the same look', async () => {
    const { site, token } = await kept();
    const address = addressOf(site.id, token);
    h.send.mockRejectedValueOnce(new Error('inngest down'));
    expect((await call(address, { deploy_ref: 'a' })).said).toEqual([503, { code: 'unavailable' }]);
    expect(JSON.stringify(h.captured.map(String))).not.toContain(token);
    expect((await call(address, { deploy_ref: 'a' })).said[0]).toBe(202);
    expect(looks()).toHaveLength(1);
  });

  it.each([
    ['over 200 characters', 'r'.repeat(201)],
    ['a number', 7],
    ['an object', { a: 1 }],
    ['empty', ''],
    ['a NUL', 'a\u0000b'],
    ['a lone surrogate', '\ud800'],
  ])('ignores a deploy_ref that is %s, and stores none of it', async (_what, deploy_ref) => {
    const { site, token } = await kept();
    expect((await call(addressOf(site.id, token), { deploy_ref })).said[0]).toBe(202);
    expect(events()[0]!.data.deployRef).toBeNull();
    expect(await row(site.id)).toEqual({ fire_count: 1, last_deploy_ref: null });
  });

  it('stores one of 200 characters whole', async () => {
    const { site, token } = await kept();
    await call(addressOf(site.id, token), { deploy_ref: 'r'.repeat(200) });
    expect((await row(site.id))!.last_deploy_ref).toBe('r'.repeat(200));
  });
});

describe('a call that opens no hook', () => {
  it('a wrong token, another site’s id, a bad shape and an empty hook are one 404, each counted', async () => {
    const a = await kept();
    const b = await kept();
    const wrong = [
      addressOf(a.site.id, 'x'.repeat(43)),
      addressOf(b.site.id, a.token),
      addressOf(randomUUID(), a.token),
      'nope',
      `${a.site.id}.`,
      `${a.site.id}.${a.token}x`,
      a.token,
      '',
    ];
    for (const [i, hook] of wrong.entries()) {
      expect((await call(hook)).said, `call ${i}`).toEqual(NOT_FOUND);
      expect(h.counts.get(FAILED)).toBe(i + 1);
    }
    // The staging shape is counted too, with a signature that is not the site's.
    expect((await call(`${a.site.id}.${'a'.repeat(32)}`)).said).toEqual(NOT_FOUND);
    expect(h.counts.get(FAILED)).toBe(wrong.length + 1);
    await nothingScheduled(a.site.id);
  });

  it('one account’s token never schedules a look at another account’s site', async () => {
    const a = await kept();
    const b = await kept();
    expect((await call(addressOf(b.site.id, a.token))).said).toEqual(NOT_FOUND);
    await nothingScheduled(b.site.id);

    const theirs = {
      site: b.site.id,
      siteId: b.site.id,
      site_id: b.site.id,
      account: b.p.accountId,
      accountId: b.p.accountId,
      account_id: b.p.accountId,
      host: b.site.host,
      data: { siteId: b.site.id },
    };
    const query = `?siteId=${b.site.id}&site_id=${b.site.id}&account_id=${b.p.accountId}`;
    const { said } = await call(addressOf(a.site.id, a.token), theirs, query);
    expect(said[0]).toBe(202);
    expect(events().map((e) => e.data.siteId)).toEqual([a.site.id]);
    expect(JSON.stringify(events())).not.toContain(b.site.id);
    expect(await row(b.site.id)).toEqual({ fire_count: 0, last_deploy_ref: null });
  });

  it('a deleted hook answers as an unknown one, and neither schedules anything', async () => {
    const { site, token } = await kept();
    await endHook(site.id);
    const deleted = await call(addressOf(site.id, token));
    const never = await call(unknown());
    expect(deleted.said).toEqual(never.said);
    expect(deleted.said).toEqual(NOT_FOUND);
    expect([...deleted.res.headers]).toEqual([...never.res.headers]);
    await nothingScheduled(site.id);
  });

  it('after a rotation the old address is a 404, a replayed call too, and the new one works', async () => {
    const { site, token } = await kept();
    const old = addressOf(site.id, token);
    expect((await call(old, { deploy_ref: 'dpl_1' })).said[0]).toBe(202);
    await endHook(site.id);
    const next = await newHook(site.id);
    h.send.mockClear();
    expect((await call(old, { deploy_ref: 'dpl_1' })).said).toEqual(NOT_FOUND);
    await nothingScheduled();
    expect((await call(addressOf(site.id, next))).said[0]).toBe(202);
    expect(
      await run(
        `select count(*)::int as n from public.deploy_hooks where site_id = $1 and revoked_at is null`,
        [site.id],
      ),
    ).toEqual([{ n: 1 }]);
    expect(
      await createSiteHook(adminOver(h.db), site.id, { provider: 'generic', label: null }),
    ).toBeNull();
  });

  it('a removed site, and an account whose deletion is confirmed, are the 404', async () => {
    const a = await kept();
    await run(`update public.sites set removed_at = now() where id = $1`, [a.site.id]);
    expect((await call(addressOf(a.site.id, a.token))).said).toEqual(NOT_FOUND);
    const b = await kept();
    await run(
      `update public.accounts set deletion_confirmed_at = now(), purge_after = now() + interval '7 days' where id = $1`,
      [b.p.accountId],
    );
    expect((await call(addressOf(b.site.id, b.token))).said).toEqual(NOT_FOUND);
    await nothingScheduled();
  });
});

describe('a hook that may not start a look', () => {
  it('is 402 upgrade_required on a plan without deploy hooks', async () => {
    const { site, token } = await kept('free');
    expect((await call(addressOf(site.id, token))).said).toEqual([
      402,
      { code: 'upgrade_required' },
    ]);
    await nothingScheduled(site.id);
  });

  it('is 409 for a paused site, and 503 while crawling, the pipeline or the engine is off', async () => {
    const { site, token } = await kept();
    const address = addressOf(site.id, token);
    for (const [name, value, code] of [
      ['CRAWL_PAUSED', '1', 'paused'],
      ['V2_PIPELINE', '', 'unavailable'],
      ['V2_MONITORING_ENGINE', '', 'unavailable'],
    ] as const) {
      const was = process.env[name];
      vi.stubEnv(name, value);
      expect((await call(address)).said, name).toEqual([503, { code }]);
      vi.stubEnv(name, was ?? '');
    }
    await run(`update public.sites set paused_reason = 'user' where id = $1`, [site.id]);
    expect((await call(address)).said).toEqual([409, { code: 'site_paused' }]);
    await nothingScheduled(site.id);
    expect((await row(site.id))!.fire_count).toBe(0);
  });
});

describe('the hour limits', () => {
  it('a site’s 61st signed call is 429 with retry-after, and another site is not held', async () => {
    const a = await kept();
    const b = await kept();
    const address = addressOf(a.site.id, a.token);
    for (let i = 0; i < 60; i++) expect((await call(address)).said[0]).toBe(202);
    const { res, said } = await call(address);
    expect(said).toEqual([429, { code: 'rate_limited' }]);
    expect(res.headers.get('retry-after')).toBe('90');
    expect(h.counts.has(FAILED)).toBe(false);
    expect((await call(addressOf(b.site.id, b.token))).said[0]).toBe(202);
  });

  it('an address’s 61st failed call is 429, and forged calls spend none of the site’s hour', async () => {
    const { site, token } = await kept();
    const forged = addressOf(site.id, 'x'.repeat(43));
    for (let i = 0; i < 60; i++) expect((await call(forged)).said).toEqual(NOT_FOUND);
    expect((await call(forged)).said).toEqual([429, { code: 'rate_limited' }]);
    expect(h.counts.has(`deploy-hook:site:${site.id}`)).toBe(false);
    await nothingScheduled(site.id);
    expect((await call(addressOf(site.id, token))).said[0]).toBe(202);
  });
});

describe('the switch', () => {
  it.each(['', '0', 'on', 'true'])('at %j a kept site’s hook opens nothing', async (value) => {
    vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', value);
    const { site, token } = await kept();
    expect((await call(addressOf(site.id, token))).said).toEqual(NOT_FOUND);
    await nothingScheduled(site.id);
    expect((await row(site.id))!.fire_count).toBe(0);
  });

  it('in preview it is on for a listed user id’s account, and not for a listed email', async () => {
    const listed = await kept();
    const other = await kept();
    vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', `${listed.p.id},${other.p.email}`);
    expect((await call(addressOf(other.site.id, other.token))).said).toEqual(NOT_FOUND);
    await nothingScheduled(other.site.id);
    expect((await call(addressOf(listed.site.id, listed.token))).said[0]).toBe(202);
  });

  it.each(['', '1', 'preview'])(
    'at %j a staging site’s hook queues its check as before',
    async (value) => {
      vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', value);
      const { p, site } = await kept();
      const staging = await keptSite(h.db, p.accountId, { staging_of_site_id: site.id });
      const [{ created_at }] = (await run(`select created_at from public.sites where id = $1`, [
        staging.id,
      ])) as [{ created_at: Date }];
      const hook = deployHookPath(staging.id, created_at.toISOString(), SECRET).split('/').at(-1)!;
      expect((await call(hook)).said).toEqual([
        202,
        { checkId: expect.any(String), created: true },
      ]);
      expect(h.rpcs).toContain('request_capped_check');
      expect(
        await run(`select trigger from public.checks where site_id = $1`, [staging.id]),
      ).toEqual([{ trigger: 'deploy' }]);
      expect(events().map((e) => e.name)).not.toContain('look.deploy.requested');
    },
  );
});
