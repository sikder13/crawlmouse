/**
 * POST /api/agency/import (issue #542), as app/api/sites/route.test.ts tests the single add: the
 * session and service-role clients are the PostgREST stand-in over PGlite with every migration
 * applied, so membership, row security and `add_site` run for real; Inngest's send, the engine's DNS
 * check and the event capture are fakes.
 */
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

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  chosen: null as string | null,
  send: vi.fn(async (_e: unknown) => undefined),
  capture: vi.fn(async (..._a: unknown[]) => undefined),
  agencyCapture: vi.fn(async (..._a: unknown[]) => undefined),
  refused: new Set<string>(),
  looked: [] as string[],
  after: [] as (() => unknown)[],
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (fn: () => unknown) => void h.after.push(fn),
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'cm_account' && h.chosen !== null ? { name, value: h.chosen } : undefined,
  }),
}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => sessionOver(h.db, h.user),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => adminOver(h.db) }));
vi.mock('../../../../../../inngest/client', () => ({ inngest: { send: h.send } }));
vi.mock('@/lib/auth/admit-site', () => ({
  admitSiteHost: async (host: string) => {
    h.looked.push(host);
    return !h.refused.has(host);
  },
}));
vi.mock('@/lib/v2/account/events', async (original) => ({
  ...(await original<typeof import('@/lib/v2/account/events')>()),
  captureFor: () => h.capture,
}));
vi.mock('@/lib/v2/agency/events', async (original) => ({
  ...(await original<typeof import('@/lib/v2/agency/events')>()),
  agencyCaptureFor: () => h.agencyCapture,
}));

import { sitesFullMessage } from '@/lib/v2/agency/gates';
import type { ImportAnswer } from '@/lib/v2/agency/import-list';
import { agencyAccount } from '@/lib/v2/agency/test-support';
import { POST } from './route';

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
beforeEach(() => {
  h.user = null;
  h.chosen = null;
  h.after.length = 0;
  h.looked.length = 0;
  h.refused = new Set(['private.example']);
  h.send.mockClear();
  h.capture.mockClear();
  h.agencyCapture.mockClear();
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_PIPELINE', '1');
  vi.stubEnv('CRAWL_PAUSED', '');
});
afterEach(() => vi.unstubAllEnvs());

const post = (body: unknown) =>
  POST(
    new Request('https://crawlmouse.com/api/agency/import', {
      method: 'POST',
      headers: { origin: 'https://crawlmouse.com', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
/** An import of `domains`, with the work it deferred run afterwards. */
async function importing(domains: string) {
  const res = await post({ domains });
  for (const work of h.after.splice(0)) await work();
  return res;
}
const answered = async (domains: string) => {
  const res = await importing(domains);
  expect(res.status).toBe(200);
  return (await res.json()) as ImportAnswer;
};
const outcomes = (a: ImportAnswer) => a.results.map((r) => [r.input, r.outcome]);

const as = (p: Person, accountId: string) => {
  h.user = { id: p.id, email: p.email };
  h.chosen = accountId;
};
/** An agency account, signed in as its owner. */
async function agency(name: string) {
  const owner = await person(h.db, name);
  const { accountId, seatId } = await agencyAccount(h.db, owner);
  as(owner, accountId);
  return { owner, accountId, seatId };
}
const sitesOf = async (accountId: string) =>
  (
    await h.db.query<{ id: string; host: string; schedule_cadence: string; owner_seat_id: string }>(
      `select id, host, schedule_cadence, owner_seat_id from public.sites
        where account_id = $1 and removed_at is null order by host`,
      [accountId],
    )
  ).rows;
const hostsOf = async (accountId: string) => (await sitesOf(accountId)).map((s) => s.host);
const many = (tag: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${tag}-${String(i + 1).padStart(2, '0')}.example`);

describe('POST /api/agency/import', () => {
  it('imports several domains from a list: each is a site of the account with its first check queued and sent', async () => {
    const { owner, accountId, seatId } = await agency('list');
    const a = await answered('https://One.example/shop\ntwo.example\nthree.example');
    expect(a).toEqual({
      added: 3,
      results: ['https://One.example/shop', 'two.example', 'three.example'].map((input) => ({
        input,
        outcome: 'added',
        message: 'Its first check is queued.',
      })),
    });
    const sites = await sitesOf(accountId);
    expect(sites.map((s) => [s.host, s.schedule_cadence, s.owner_seat_id])).toEqual([
      ['one.example', 'weekly', seatId],
      ['three.example', 'weekly', seatId],
      ['two.example', 'weekly', seatId],
    ]);
    const checks = await h.db.query<{ site_id: string; status: string; trigger: string }>(
      `select c.site_id, c.status, c.trigger from public.checks c
         join public.sites s on s.id = c.site_id where s.account_id = $1 order by s.host`,
      [accountId],
    );
    expect(checks.rows).toEqual(
      sites.map((s) => ({ site_id: s.id, status: 'queued', trigger: 'first_audit' })),
    );
    expect(h.send.mock.calls.map(([e]) => (e as { data: { host: string } }).data.host)).toEqual([
      'one.example',
      'two.example',
      'three.example',
    ]);
    const key = { accountId, userId: owner.id };
    expect(h.capture.mock.calls.filter(([e]) => e === 'site_added')).toEqual(
      [1, 2, 3].map((n) => ['site_added', key, { n }]),
    );
    expect(h.agencyCapture.mock.calls).toEqual([['first_client_added', key, {}]]);
  });

  it('imports the address column of a CSV', async () => {
    const { accountId } = await agency('csv');
    const a = await answered(
      'Client,Website\r\n"Acme, Inc.",acme.example\r\nBeta,beta.example\r\n',
    );
    expect(a.added).toBe(2);
    expect(await hostsOf(accountId)).toEqual(['acme.example', 'beta.example']);
  });

  it('imports 25 domains in one go', async () => {
    const { accountId } = await agency('full25');
    const list = many('full', 25);
    expect((await answered(list.join('\n'))).added).toBe(25);
    expect(await hostsOf(accountId)).toEqual(list);
    expect(h.send).toHaveBeenCalledTimes(25);
  });

  it('refuses a list with a 26th domain, naming the limit, the count and the 26th; nothing is looked up or written', async () => {
    const { accountId } = await agency('over');
    const res = await importing(many('over', 26).join('\n'));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      code: 'too_many_domains',
      limit: 25,
      count: 26,
      message:
        'One import takes up to 25 domains and this list has 26, so nothing was added. Number 26 is over-26.example. Remove 1 and import the rest after.',
    });
    expect(await sitesOf(accountId)).toEqual([]);
    expect(h.looked).toEqual([]);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('refuses the 26th site of a plan that keeps 25, by name, and adds the one that fits', async () => {
    const { accountId } = await agency('slots');
    for (let i = 0; i < 24; i++) await keptSite(h.db, accountId);
    const a = await answered('fits.example\nbeyond.example');
    expect(outcomes(a)).toEqual([
      ['fits.example', 'added'],
      ['beyond.example', 'upgrade_required'],
    ]);
    expect(a.results[1]!.message).toBe(sitesFullMessage('agency'));
    expect(await sitesOf(accountId)).toHaveLength(25);
  });

  it('reports an invalid domain, a refused one and a repeat by name, and adds the valid ones around them', async () => {
    const { accountId } = await agency('mixed');
    const a = await answered(
      'good-1.example\nnot a site\nprivate.example\ngood-1.example\ngood-2.example',
    );
    expect(a.added).toBe(2);
    expect(outcomes(a)).toEqual([
      ['good-1.example', 'added'],
      ['not a site', 'invalid_host'],
      ['private.example', 'host_refused'],
      ['good-1.example', 'repeated'],
      ['good-2.example', 'added'],
    ]);
    expect(a.results[1]!.message).toContain('That is not a site address.');
    expect(await hostsOf(accountId)).toEqual(['good-1.example', 'good-2.example']);
  });

  it('says a site the account keeps is there, and adds the rest', async () => {
    const { accountId } = await agency('kept');
    const kept = await keptSite(h.db, accountId);
    const a = await answered(`${kept.host}\nnew.example`);
    expect(outcomes(a)).toEqual([
      [kept.host, 'site_exists'],
      ['new.example', 'added'],
    ]);
  });

  it('one address whose send fails does not stop the others, and importing the list again re-sends its check', async () => {
    const { accountId } = await agency('sendfail');
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    h.send.mockRejectedValueOnce(new Error('inngest down'));
    const first = await answered('lost.example\nsent.example');
    error.mockRestore();
    expect(outcomes(first)).toEqual([
      ['lost.example', 'failed'],
      ['sent.example', 'added'],
    ]);
    expect(await hostsOf(accountId)).toEqual(['lost.example', 'sent.example']);
    const lost = h.send.mock.calls[0]![0] as { id: string };
    h.send.mockClear();
    expect(outcomes(await answered('lost.example'))).toEqual([['lost.example', 'site_exists']]);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.send.mock.calls[0]![0]).toMatchObject({ id: lost.id });
  });

  it('a developer seat, and a seat that covers some clients, may not import (403), and nothing is written', async () => {
    const { accountId } = await agency('roles');
    const client = await keptSite(h.db, accountId);
    const dev = await person(h.db, 'import-dev');
    await addSeat(h.db, accountId, dev, 'developer');
    const scoped = await person(h.db, 'import-scoped');
    await addSeat(h.db, accountId, scoped, 'account_manager', [client.id]);
    for (const [p, code] of [
      [dev, 'role_refused'],
      [scoped, 'scoped_seat'],
    ] as const) {
      as(p, accountId);
      const res = await importing('nope.example');
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ code, message: expect.any(String) });
    }
    expect(await hostsOf(accountId)).toEqual([client.host]);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('an account below Agency is 402, and nothing is written', async () => {
    const p = await person(h.db, 'import-pro');
    await makePaid(h.db, p.accountId, 'pro');
    as(p, p.accountId);
    const res = await importing('pro.example');
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ code: 'upgrade_required' });
    expect(await sitesOf(p.accountId)).toEqual([]);
  });

  it('refuses an empty list, one that is too long, and a body that is not {domains}', async () => {
    await agency('bodies');
    for (const [body, status, code] of [
      [{ domains: ' \n ' }, 400, 'empty_list'],
      [{ domains: 'a'.repeat(64_001) }, 413, 'too_long'],
      [{ domains: ['a.example'] }, 400, 'invalid'],
      [{}, 400, 'invalid'],
    ] as const) {
      const res = await post(body);
      expect([res.status, ((await res.json()) as { code: string }).code]).toEqual([status, code]);
    }
  });

  it('is a 404 while V2_CHECKS_PUBLIC is off, 503 while checks are paused or off, and 401 signed out', async () => {
    expect((await post({ domains: 'a.example' })).status).toBe(401);
    vi.stubEnv('CRAWL_PAUSED', '1');
    expect((await post({ domains: 'a.example' })).status).toBe(503);
    vi.stubEnv('CRAWL_PAUSED', '');
    vi.stubEnv('V2_PIPELINE', '');
    expect((await post({ domains: 'a.example' })).status).toBe(503);
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    expect((await post({ domains: 'a.example' })).status).toBe(404);
  });
});
