/**
 * POST /api/sites/[id]/manual-look (issue #696), over PGlite with every migration applied. The session
 * is the caller's, so row security decides its reads; `startManualLook` and its stores are the shipped
 * ones, over a service-role stand-in. The site's robots.txt, Inngest and Sentry are fakes. Each request
 * goes through the middleware first, as it does when served.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { NextRequest, NextResponse } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import type { Call } from '@/__tests__/helpers/postgrest-pglite';
import {
  addSeat,
  adminOver,
  keptSite,
  makePaid,
  person,
  removeSeat,
  sessionOver,
  type Person,
} from '@/lib/v2/account/sites-test-support';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  /** The account the switcher's cookie names. */
  chosen: undefined as string | undefined,
  /** Every database request, the session's and the service role's. */
  log: [] as unknown[][],
  /** A table whose reads fail. */
  broken: null as string | null,
  /** The hour's ceiling on looks over all sites is reached. */
  full: false,
  fetched: [] as string[],
  send: vi.fn(async (_event: unknown) => undefined),
  reported: vi.fn(),
}));

/** The client with one table's requests failing. */
const breakable = vi.hoisted(
  () =>
    <T extends { from(t: string): unknown }>(client: T): T => ({
      ...client,
      from: (table: string) => client.from(table === h.broken ? 'no_such_table' : table),
    }),
);

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (h.chosen ? { value: h.chosen } : undefined) }),
}));
vi.mock('@sentry/nextjs', () => ({ captureException: h.reported, flush: async () => true }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => breakable(sessionOver(h.db, h.user, h.log as Call[][])),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => breakable(adminOver(h.db, h.log as Call[][])),
}));
// `manualLookDeps` opens its own service-role client.
vi.mock('@supabase/supabase-js', async (original) => ({
  ...(await original<typeof import('@supabase/supabase-js')>()),
  createClient: () => breakable(adminOver(h.db, h.log as Call[][])),
}));
vi.mock('@/lib/inngest', () => ({ inngest: { send: h.send } }));
vi.mock('@/lib/rate-limit', async (original) => {
  const real = await original<typeof import('@/lib/rate-limit')>();
  return {
    checkRateLimit: async (...args: Parameters<typeof real.checkRateLimit>) =>
      h.full
        ? { allowed: false, remaining: 0, resetAt: new Date(0) }
        : real.checkRateLimit(...args),
  };
});
vi.mock('@crawlmouse/engine/v2/pipeline', async (original) => ({
  ...(await original<typeof import('@crawlmouse/engine/v2/pipeline')>()),
  safeFetch: async (url: string) => {
    h.fetched.push(url);
    return { status: 200, body: 'User-agent: *\nDisallow: /cart\n' };
  },
}));

import { handleEdge } from '@/middleware';
import * as route from './route';

const ORIGIN = 'https://crawlmouse.com';

interface Site {
  id: string;
  host: string;
}
interface Owner extends Person {
  site: Site;
}

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
beforeEach(() => {
  h.user = null;
  h.chosen = undefined;
  h.log.length = 0;
  h.broken = null;
  h.full = false;
  h.fetched.length = 0;
  h.send.mockClear();
  h.reported.mockClear();
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_MONITORING_UI', '1');
  vi.stubEnv('V2_MONITORING_ENGINE', '1');
  vi.stubEnv('V2_SPRINT_PREVIEW_USERS', '');
  vi.stubEnv('CRAWL_PAUSED', '');
});
afterEach(() => vi.unstubAllEnvs());

/** A signed-up person with one site, on the plan given, signed in. */
async function owner(tier: 'free' | 'pro' | 'agency' = 'pro'): Promise<Owner> {
  const p = await person(h.db, tier);
  if (tier !== 'free') await makePaid(h.db, p.accountId, tier);
  const site = await keptSite(h.db, p.accountId);
  as(p);
  return { ...p, site };
}
const as = (p: Person | null) => {
  h.user = p && { id: p.id, email: p.email };
};

interface Sent {
  body?: string;
  type?: string;
  headers?: Record<string, string>;
}

/** The request as served: the middleware's answer, or the route's where it lets the request on. */
async function press(id: string, { body, type, headers }: Sent = {}): Promise<Response> {
  const req = new Request(`${ORIGIN}/api/sites/${encodeURIComponent(id)}/manual-look`, {
    method: 'POST',
    headers: { ...(type ? { 'content-type': type } : {}), ...(headers ?? { origin: ORIGIN }) },
    ...(body === undefined ? {} : { body }),
  });
  const edge = await handleEdge(
    new NextRequest(req.clone()),
    async (r) => NextResponse.next({ request: r }),
    () => undefined,
  );
  if (edge.headers.get('x-middleware-next') !== '1') return edge;
  return route.POST(req, { params: Promise.resolve({ id }) });
}
const said = async (res: Response) => [res.status, await res.json()] as const;

const rows = async (sql: string, params: unknown[]) =>
  (await h.db.query<Record<string, unknown>>(sql, params)).rows;
const looks = (siteId: string) =>
  rows(`select id, kind, outcome, reason from public.looks where site_id = $1`, [siteId]);

/** Nothing was stored, fetched or sent for the site: no look, and no check. */
async function nothingStarted(siteId: string, held = 0) {
  expect(await looks(siteId)).toHaveLength(held);
  expect(await rows(`select id from public.checks where site_id = $1`, [siteId])).toEqual([]);
  expect(h.fetched).toEqual([]);
  expect(h.send).not.toHaveBeenCalled();
}

const watchPage = (o: Owner) =>
  h.db.query(
    `insert into public.watched_pages (site_id, account_id, url, path) values ($1, $2, $3, '/pricing')`,
    [o.site.id, o.accountId, `https://${o.site.host}/pricing`],
  );

const NOT_FOUND = [404, { code: 'not_found' }];
/** A refusal's body, whose message is one or more plain sentences with nothing internal in them. */
const refusal = (why: string) => ({
  started: false,
  why,
  message: expect.stringMatching(/^[A-Z][^_{}<>]+\.$/),
});

describe('a manual look, started', () => {
  it.each(['pro', 'agency'] as const)(
    'on %s with no watched page: one settled look, and no check',
    async (tier) => {
      const { site } = await owner(tier);
      const [status, body] = await said(await press(site.id));
      const [look, ...more] = await looks(site.id);
      expect(more).toEqual([]);
      expect(look).toMatchObject({ kind: 'manual_look', outcome: 'unchanged', reason: null });
      expect([status, body]).toEqual([200, { started: true, lookId: look!.id }]);
      expect(h.fetched).toEqual([`https://${site.host}/robots.txt`]);
      expect(h.send).not.toHaveBeenCalled();
      expect(await rows(`select id from public.checks where site_id = $1`, [site.id])).toEqual([]);
    },
  );

  it('with a watched page: asks for the pages of that look and for nothing else', async () => {
    const o = await owner();
    await watchPage(o);
    const [status, body] = await said(await press(o.site.id));
    const [look] = await looks(o.site.id);
    expect([status, body]).toEqual([200, { started: true, lookId: look!.id }]);
    expect(h.send.mock.calls).toEqual([
      [
        {
          id: `look-pages:${look!.id}`,
          name: 'look.pages.requested',
          data: { siteId: o.site.id, lookId: look!.id },
        },
      ],
    ]);
    expect(await rows(`select id from public.checks where site_id = $1`, [o.site.id])).toEqual([]);
  });

  it('takes an empty form and an empty JSON object as no fields', async () => {
    const { site } = await owner();
    const form = 'application/x-www-form-urlencoded';
    expect((await press(site.id, { type: form, body: '' })).status).toBe(200);
    expect((await press(site.id, { type: 'application/json', body: '{}' })).status).toBe(200);
    expect(await looks(site.id)).toHaveLength(2);
  });

  it('a developer may start one; a site outside the seat is a 404', async () => {
    const o = await owner('agency');
    const other = await keptSite(h.db, o.accountId);
    const dev = await person(h.db, 'dev');
    const seat = await addSeat(h.db, o.accountId, dev, 'developer', [o.site.id]);
    as(dev);
    h.chosen = o.accountId;
    expect(await said(await press(other.id))).toEqual(NOT_FOUND);
    await nothingStarted(other.id);
    expect((await press(o.site.id)).status).toBe(200);

    h.fetched.length = 0;
    await removeSeat(h.db, seat);
    expect(await said(await press(o.site.id))).toEqual(NOT_FOUND);
    await nothingStarted(o.site.id, 1);
  });

  it('is for the account the caller acts in: a site of another of their accounts is a 404', async () => {
    const o = await owner();
    const both = await person(h.db, 'both');
    await keptSite(h.db, both.accountId);
    await addSeat(h.db, o.accountId, both, 'account_manager');
    as(both);
    expect(await said(await press(o.site.id))).toEqual(NOT_FOUND);
    await nothingStarted(o.site.id);
    h.chosen = o.accountId;
    expect((await press(o.site.id)).status).toBe(200);
  });
});

describe('a manual look, refused by startManualLook', () => {
  it('the 7th in 24 hours: 429 with a plain message, and nothing started', async () => {
    const { site } = await owner();
    for (let n = 1; n <= 6; n += 1) expect((await press(site.id)).status, String(n)).toBe(200);
    h.fetched.length = 0;
    const [status, body] = await said(await press(site.id));
    expect([status, body]).toEqual([429, refusal('daily_limit')]);
    expect((body as { message: string }).message).toContain('6 times in any 24 hours');
    await nothingStarted(site.id, 6);

    // A look leaves the count 24 hours after it started.
    await h.db.query(
      `update public.looks set started_at = now() - interval '25 hours', day = day - 1
        where id = (select id from public.looks where site_id = $1 limit 1)`,
      [site.id],
    );
    expect((await press(site.id)).status).toBe(200);
  });

  it('while crawls are paused: 409 crawl_paused', async () => {
    const { site } = await owner();
    vi.stubEnv('CRAWL_PAUSED', '1');
    expect(await said(await press(site.id))).toEqual([409, refusal('crawl_paused')]);
    await nothingStarted(site.id);
  });

  it('on Free: 409 not_watched', async () => {
    const { site } = await owner('free');
    expect(await said(await press(site.id))).toEqual([409, refusal('not_watched')]);
    await nothingStarted(site.id);
  });

  it('with the monitoring engine off: 409 not_watched', async () => {
    const { site } = await owner();
    vi.stubEnv('V2_MONITORING_ENGINE', '');
    expect(await said(await press(site.id))).toEqual([409, refusal('not_watched')]);
    await nothingStarted(site.id);
  });

  it('over the hour’s ceiling: 503 capacity', async () => {
    const { site } = await owner();
    h.full = true;
    expect(await said(await press(site.id))).toEqual([503, refusal('capacity')]);
    await nothingStarted(site.id);
  });

  it.each(['looks', 'seats', 'sites'])(
    'when %s cannot be read: 500 error, reported, with nothing internal in the answer',
    async (table) => {
      const { site } = await owner();
      h.broken = table;
      const res = await press(site.id);
      const text = await res.clone().text();
      expect(await said(res)).toEqual([500, refusal('error')]);
      expect(text).not.toMatch(/42P01|no_such_table|relation|store|failed/i);
      expect(h.reported).toHaveBeenCalledTimes(1);
      await nothingStarted(site.id);
    },
  );
});

describe('a caller who may not start one', () => {
  it('signed out: 401, and nothing is read', async () => {
    const { site } = await owner();
    as(null);
    expect(await said(await press(site.id))).toEqual([401, { code: 'auth_required' }]);
    expect(h.log).toEqual([]);
    await nothingStarted(site.id);
  });

  it.each(['V2_CHECKS_PUBLIC', 'V2_MONITORING_UI'])(
    'with %s off: 404, and nothing is read',
    async (name) => {
      const { site } = await owner();
      vi.stubEnv(name, '');
      expect(await said(await press(site.id))).toEqual(NOT_FOUND);
      expect(h.log).toEqual([]);
      await nothingStarted(site.id);
    },
  );

  it('at preview: a listed user may, and one not listed is a 404', async () => {
    const unlisted = await owner();
    const listed = await owner();
    vi.stubEnv('V2_MONITORING_UI', 'preview');
    vi.stubEnv('V2_MONITORING_ENGINE', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', `${randomUUID()}, ${listed.id}`);
    as(unlisted);
    expect(await said(await press(unlisted.site.id))).toEqual(NOT_FOUND);
    await nothingStarted(unlisted.site.id);
    as(listed);
    expect((await press(listed.site.id)).status).toBe(200);
  });

  it('another account’s site, a removed one, no such site and a malformed id are the same 404', async () => {
    const stranger = await owner();
    const o = await owner();
    const removed = await keptSite(h.db, o.accountId, { removed_at: new Date().toISOString() });
    const ids = [
      stranger.site.id,
      removed.id,
      randomUUID(),
      'not-an-id',
      o.site.id.toUpperCase(),
      `${o.site.id}'--`,
    ];
    for (const id of ids) expect(await said(await press(id)), id).toEqual(NOT_FOUND);
    await nothingStarted(stranger.site.id);
    await nothingStarted(removed.id);
    await nothingStarted(o.site.id);
  });
});

describe('a request that is not the button’s', () => {
  it.each([
    ['another site', { origin: 'https://evil.example' }],
    ['a sibling subdomain', { origin: 'https://www.crawlmouse.com' }],
    ['no page at all', {}],
    ['a cross-site fetch', { 'sec-fetch-site': 'cross-site' }],
  ])('from %s: 403, and nothing is read', async (_from, headers) => {
    const { site } = await owner();
    expect((await press(site.id, { headers })).status).toBe(403);
    expect(h.log).toEqual([]);
    await nothingStarted(site.id);
  });

  it.each([
    ['a JSON field', 'application/json', '{"siteId":"x"}'],
    ['a form field', 'application/x-www-form-urlencoded', 'full_render=1'],
    ['a JSON list', 'application/json', '[]'],
    ['text of no known type', 'text/plain', 'now'],
    ['malformed JSON', 'application/json', '{'],
  ])('with %s: 400, and nothing started', async (_what, type, body) => {
    const { site } = await owner();
    expect(await said(await press(site.id, { type, body }))).toEqual([400, { code: 'invalid' }]);
    await nothingStarted(site.id);
  });

  it('by GET or HEAD has no handler', () => {
    const methods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
    expect(methods.filter((m) => m in route)).toEqual(['POST']);
  });
});

describe('its calls to the database', () => {
  const requests = () =>
    h.log.map((calls) => {
      const [first, second] = calls as Call[];
      return first![0] === 'rpc' ? String(first![1]) : `${String(first![1])} ${second![0]}`;
    });
  /** The route's own: the seat's cover, then the site and the viewer side by side. */
  const ACCESS = ['is_member_for_site', 'sites select', 'seats select', 'accounts select'];
  const sorted = (xs: string[]) => [...xs].sort();

  it('are 13 for an allowed request with no watched page', async () => {
    const { site } = await owner();
    expect((await press(site.id)).status).toBe(200);
    expect(sorted(requests().slice(0, 4))).toEqual(sorted(ACCESS));
    expect(requests().slice(4)).toEqual([
      'sites select',
      'accounts select',
      'looks select',
      'increment_rate_limit',
      'looks insert',
      'looks select',
      'looks select',
      'watched_pages select',
      'looks update',
    ]);
    expect(h.log).toHaveLength(13);
  });

  it('are 13 with watched pages: no settling, and one write of what robots.txt says to each crawler', async () => {
    const o = await owner();
    await watchPage(o);
    expect((await press(o.site.id)).status).toBe(200);
    expect(requests().slice(4)).toEqual([
      'sites select',
      'accounts select',
      'looks select',
      'increment_rate_limit',
      'looks insert',
      'looks select',
      'looks select',
      'watched_pages select',
      'looks update',
    ]);
    expect(h.log).toHaveLength(13);
    // The row is opened before robots.txt is read, so its insert cannot hold the answer. The pages'
    // look, a job of its own, settles the row.
    const { rows } = await h.db.query(
      'select outcome, reason, crawler_access from public.looks where site_id = $1',
      [o.site.id],
    );
    expect(rows).toEqual([
      {
        outcome: 'failed',
        reason: 'not_finished',
        crawler_access: expect.objectContaining({ GPTBot: { allowed: expect.any(Array) } }),
      },
    ]);
  });
});
