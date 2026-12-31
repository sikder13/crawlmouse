/**
 * GET, POST and DELETE /api/sites/[id]/watched-pages (issue #696), over PGlite with every migration
 * applied. The session is the caller's, so row security and column grants decide its reads; the
 * writes go through a service-role stand-in. Each request goes through the middleware first, as it
 * does when served.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { NextRequest, NextResponse } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import type { Call } from '@/__tests__/helpers/postgrest-pglite';
import { insertRow, prepareMeasurement, ROWS } from '@/__tests__/helpers/v2-check-tables';
import { WATCHED_ADD_CHECKS_PER_SITE_PER_HOUR } from '@/lib/limits';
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
  /** A table whose requests fail. */
  broken: null as string | null,
  /** Runs when the service-role client is opened: another request's write, just before this one's. */
  meanwhile: null as null | (() => Promise<unknown>),
  reported: vi.fn(),
  /** What the site answers at each path: a status, or where it redirects. Unnamed: no answer. */
  site: {} as Record<string, number | string>,
  /** Each address asked of the site, and how. */
  asked: [] as [url: string, options: Record<string, unknown>][],
}));

vi.mock('@crawlmouse/engine/v2/pipeline', async (original) => ({
  ...(await original<typeof import('@crawlmouse/engine/v2/pipeline')>()),
  safeFetch: async (url: string, options: Record<string, unknown>) => {
    h.asked.push([url, options]);
    const { pathname, search } = new URL(url);
    const answer = h.site[pathname + search];
    if (answer === undefined) throw new Error('no answer');
    return typeof answer === 'number'
      ? { status: answer, body: '', headers: {}, finalUrl: url }
      : { status: 308, body: '', headers: { location: answer }, finalUrl: url };
  },
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (h.chosen ? { value: h.chosen } : undefined) }),
}));
vi.mock('@sentry/nextjs', () => ({ captureException: h.reported, flush: async () => true }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => {
    const client = sessionOver(h.db, h.user, h.log as Call[][]);
    return {
      ...client,
      from: (table: string) => client.from(table === h.broken ? 'no_such_table' : table),
    };
  },
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    // PGlite runs statements in the order they are given, so this one lands before the route's. Once:
    // the count of pages asked opens a client too.
    const write = h.meanwhile;
    h.meanwhile = null;
    void write?.();
    return adminOver(h.db, h.log as Call[][]);
  },
}));

import { handleEdge } from '@/middleware';
import * as route from './route';

const ORIGIN = 'https://crawlmouse.com';
const METHODS = ['GET', 'POST', 'DELETE'] as const;
type Method = (typeof METHODS)[number];

interface Owner extends Person {
  site: { id: string; host: string };
}

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  await prepareMeasurement(h.db);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
beforeEach(() => {
  h.user = null;
  h.chosen = undefined;
  h.log.length = 0;
  h.broken = null;
  h.meanwhile = null;
  h.site = {};
  h.asked = [];
  h.reported.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('the route fetches nothing');
    }),
  );
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_MONITORING_UI', '1');
  vi.stubEnv('V2_SPRINT_PREVIEW_USERS', '');
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const as = (p: Person | null) => {
  h.user = p && { id: p.id, email: p.email };
};
/** A signed-up person with one site, on the plan given, signed in. */
async function owner(tier: 'free' | 'pro' | 'agency' = 'pro'): Promise<Owner> {
  const p = await person(h.db, tier);
  if (tier !== 'free') await makePaid(h.db, p.accountId, tier);
  const site = await keptSite(h.db, p.accountId);
  as(p);
  return { ...p, site };
}

/** The request as served: the middleware's answer, or the route's where it lets the request on. */
async function call(
  method: Method,
  id: string,
  body?: unknown,
  headers: Record<string, string> = { origin: ORIGIN },
): Promise<Response> {
  const raw = typeof body === 'string' ? body : JSON.stringify(body ?? {});
  const req = new Request(`${ORIGIN}/api/sites/${encodeURIComponent(id)}/watched-pages`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    ...(method === 'GET' ? {} : { body: raw }),
  });
  const edge = await handleEdge(
    new NextRequest(req.clone()),
    async (r) => NextResponse.next({ request: r }),
    () => undefined,
  );
  if (edge.headers.get('x-middleware-next') !== '1') return edge;
  return route[method](req, { params: Promise.resolve({ id }) });
}
const said = async (res: Response) => [res.status, await res.json()] as const;
const add = async (id: string, url: string, label?: string) =>
  said(await call('POST', id, { url, label }));

interface Row {
  id: string;
  account_id: string;
  created_by: string | null;
  url: string;
  path: string;
  label: string | null;
}
const stored = async (siteId: string): Promise<Row[]> =>
  (
    await h.db.query<Row>(
      `select id, account_id, created_by, url, path, label from public.watched_pages
        where site_id = $1 order by path`,
      [siteId],
    )
  ).rows;
/** One page of the site, put there directly. */
async function kept(o: Owner, path = '/kept', site = o.site): Promise<string> {
  const id = randomUUID();
  await h.db.query(
    `insert into public.watched_pages (id, site_id, account_id, url, path)
     values ($1, $2, $3, $4, $5)`,
    [id, site.id, o.accountId, `https://${site.host}${path}`, path],
  );
  return id;
}
async function fill(o: Owner, n: number) {
  for (let i = 0; i < n; i += 1) await kept(o, `/p${i}`);
}

const NOT_FOUND = [404, { code: 'not_found' }];
/** A refusal's body, whose message is one or more plain sentences with nothing internal in them. */
const refusal = (code: string) => ({
  code,
  message: expect.stringMatching(/^[A-Z][^_{}<>]+\.$/),
});

/** Every method on the site answers `want`, and its pages stay as they are. */
async function refusesAll(siteId: string, pageId: string, want: unknown) {
  const before = await stored(siteId);
  expect(await said(await call('GET', siteId)), 'GET').toEqual(want);
  expect(await add(siteId, '/new'), 'POST').toEqual(want);
  expect(await said(await call('DELETE', siteId, { id: pageId })), 'DELETE').toEqual(want);
  expect(await stored(siteId)).toEqual(before);
}

describe('the owner', () => {
  it.each(['pro', 'agency'] as const)('on %s adds, lists and removes a page', async (tier) => {
    const o = await owner(tier);
    const [status, body] = await add(
      o.site.id,
      `https://${o.site.host.toUpperCase()}/Pricing/#x`,
      ' Prices ',
    );
    const [row, ...more] = await stored(o.site.id);
    expect(more).toEqual([]);
    const { rows: seats } = await h.db.query<{ id: string }>(
      `select id from public.seats where account_id = $1 and user_id = $2`,
      [o.accountId, o.id],
    );
    expect(row).toEqual({
      id: row!.id,
      account_id: o.accountId,
      created_by: seats[0]!.id,
      url: `https://${o.site.host}/Pricing/`,
      path: '/Pricing',
      label: 'Prices',
    });
    const page = {
      id: row!.id,
      url: row!.url,
      path: '/Pricing',
      label: 'Prices',
      last_status: null,
      last_checked_at: null,
      last_changed_at: null,
      last_state: null,
      created_at: expect.any(String),
    };
    expect([status, body]).toEqual([201, { added: true, page }]);
    expect(await said(await call('GET', o.site.id))).toEqual([200, { pages: [page], limit: 25 }]);
    expect(await said(await call('DELETE', o.site.id, { id: row!.id }))).toEqual([
      200,
      { removed: true },
    ]);
    expect(await stored(o.site.id)).toEqual([]);
  });

  it('is never sent the page’s content hash', async () => {
    const o = await owner();
    const id = await kept(o);
    await h.db.query(
      `update public.watched_pages set last_content_hash = $2, last_status = 200, last_checked_at = now(),
         last_state = '{"status":200,"words":9,"crawlers":{"GPTBot":"allowed"}}' where id = $1`,
      [id, 'f'.repeat(64)],
    );
    const text = await (await call('GET', o.site.id)).text();
    expect(text).toContain('"GPTBot":"allowed"');
    expect(text).not.toMatch(/content_hash|ffffffff|created_by/);
  });

  it('cannot name the row’s account, site or author', async () => {
    const o = await owner();
    for (const field of ['account_id', 'site_id', 'created_by', 'enabled']) {
      const res = await call('POST', o.site.id, { url: '/a', [field]: randomUUID() });
      expect(await said(res), field).toEqual([400, refusal('invalid')]);
    }
    expect(await stored(o.site.id)).toEqual([]);
  });

  it('removes only a page of the site named', async () => {
    const o = await owner();
    const second = await keptSite(h.db, o.accountId);
    const other = await kept(o, '/other', second);
    for (const id of [other, randomUUID()]) {
      expect(await said(await call('DELETE', o.site.id, { id }))).toEqual([
        404,
        refusal('page_not_found'),
      ]);
    }
    expect(await stored(second.id)).toHaveLength(1);
  });

  it('on Free may not add, and may still list and remove', async () => {
    const o = await owner('free');
    const id = await kept(o);
    expect(await add(o.site.id, '/new')).toEqual([402, refusal('upgrade_required')]);
    expect(await stored(o.site.id)).toHaveLength(1);
    expect((await call('GET', o.site.id)).status).toBe(200);
    expect((await call('DELETE', o.site.id, { id })).status).toBe(200);
  });
});

describe('an address', () => {
  it('that names a page already watched stores nothing new, and says so', async () => {
    const o = await owner();
    expect((await add(o.site.id, '/a'))[0]).toBe(201);
    for (const same of [
      '/a',
      '/a/',
      '/a#part',
      `http://${o.site.host}/a`,
      `https://${o.site.host.toUpperCase()}/a/#x`,
    ]) {
      expect(await add(o.site.id, same), same).toEqual([
        200,
        { added: false, ...refusal('exists') },
      ]);
    }
    expect(await stored(o.site.id)).toHaveLength(1);
  });

  it('is the root with or without its slash', async () => {
    const o = await owner();
    expect((await add(o.site.id, `https://${o.site.host}`))[0]).toBe(201);
    expect((await add(o.site.id, '/'))[1]).toMatchObject({ added: false });
    expect((await stored(o.site.id)).map((r) => r.path)).toEqual(['/']);
  });

  it('that another request stores first is answered the same way', async () => {
    const o = await owner();
    h.meanwhile = () => kept(o, '/a');
    expect(await add(o.site.id, '/a')).toEqual([200, { added: false, ...refusal('exists') }]);
    expect(await stored(o.site.id)).toHaveLength(1);
  });

  it.each([
    ['other_host', 'https://evil.example/a'],
    ['other_host', '//evil.example/a'],
    ['other_host', 'http://127.0.0.1/'],
    ['other_host', 'http://10.1.2.3/'],
    ['other_host', 'http://169.254.169.254/latest/meta-data/'],
    ['other_host', 'http://[::1]/'],
    ['other_host', 'http://2130706433/'],
    ['other_host', 'http://0x7f000001/'],
    ['not_an_address', 'ftp://evil.example/a'],
    ['not_an_address', 'javascript:alert(1)'],
    ['not_an_address', 'https://user:pass@evil.example/'],
    ['empty', ''],
    ['empty', '   '],
    ['too_long', `/${'a'.repeat(2048)}`],
  ])('is refused as %s: %.60s', async (code, url) => {
    const { site } = await owner();
    expect(await add(site.id, url)).toEqual([400, refusal(code)]);
    expect(await stored(site.id)).toEqual([]);
  });

  it('on a subdomain of the site’s host, or with its user name, is refused', async () => {
    const { site } = await owner();
    expect((await add(site.id, `https://www.${site.host}/a`))[1]).toEqual(refusal('other_host'));
    expect((await add(site.id, `https://me@${site.host}/a`))[1]).toEqual(refusal('not_an_address'));
    expect(await stored(site.id)).toEqual([]);
  });
});

describe('a label', () => {
  it('holds 120 characters and no more, and an empty one is none', async () => {
    const { site } = await owner();
    expect((await add(site.id, '/a', 'x'.repeat(120)))[0]).toBe(201);
    expect(await add(site.id, '/b', 'x'.repeat(121))).toEqual([400, refusal('label_too_long')]);
    expect((await add(site.id, '/c', '   '))[0]).toBe(201);
    expect((await stored(site.id)).map((r) => [r.path, r.label?.length ?? null])).toEqual([
      ['/a', 120],
      ['/c', null],
    ]);
  });
});

describe('the 26th page', () => {
  it('is refused with a plain message; one already watched still says so', async () => {
    const o = await owner();
    await fill(o, 24);
    expect((await add(o.site.id, '/25th'))[0]).toBe(201);
    const [status, body] = await add(o.site.id, '/26th');
    expect([status, body]).toEqual([409, refusal('full')]);
    expect((body as { message: string }).message).toContain('at most 25 watched pages');
    expect((await add(o.site.id, '/p3/'))[1]).toMatchObject({ added: false, code: 'exists' });
    expect(await stored(o.site.id)).toHaveLength(25);
  });

  it('is refused the same way when the database refuses it', async () => {
    const o = await owner();
    await fill(o, 24);
    h.meanwhile = () => kept(o, '/first');
    expect(await add(o.site.id, '/second')).toEqual([409, refusal('full')]);
    expect(await stored(o.site.id)).toHaveLength(25);
    expect(h.reported).not.toHaveBeenCalled();
  });
});

describe('a caller who may not', () => {
  it('signed out: 401 for every method, and nothing is read', async () => {
    const o = await owner();
    const id = await kept(o);
    as(null);
    await refusesAll(o.site.id, id, [401, { code: 'auth_required' }]);
    expect(h.log).toEqual([]);
  });

  it.each(['V2_CHECKS_PUBLIC', 'V2_MONITORING_UI'])(
    'with %s off: 404 for every method, and nothing is read',
    async (name) => {
      const o = await owner();
      const id = await kept(o);
      vi.stubEnv(name, '');
      await refusesAll(o.site.id, id, NOT_FOUND);
      expect(h.log).toEqual([]);
    },
  );

  it('at preview: a listed user may, and one not listed is a 404', async () => {
    const unlisted = await owner();
    const listed = await owner();
    vi.stubEnv('V2_MONITORING_UI', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', listed.id);
    expect((await call('GET', listed.site.id)).status).toBe(200);
    as(unlisted);
    await refusesAll(unlisted.site.id, await kept(unlisted), NOT_FOUND);
  });

  it('another account’s site is a 404 for every method, and nothing of it changes', async () => {
    const stranger = await owner();
    const id = await kept(stranger);
    await owner();
    await refusesAll(stranger.site.id, id, NOT_FOUND);
  });

  it('a removed site, no such site and a malformed id are the same 404', async () => {
    const o = await owner();
    const removed = await keptSite(h.db, o.accountId, { removed_at: new Date().toISOString() });
    await refusesAll(removed.id, await kept(o, '/x', removed), NOT_FOUND);
    for (const id of [randomUUID(), 'not-an-id', o.site.id.toUpperCase(), `${o.site.id}'--`]) {
      for (const m of METHODS) {
        expect(await said(await call(m, id, { url: '/a' })), `${m} ${id}`).toEqual(NOT_FOUND);
      }
    }
  });

  it('a developer reads the pages of their site and may not write; a site outside the seat is a 404', async () => {
    const o = await owner('agency');
    const other = await keptSite(h.db, o.accountId);
    const [id, otherId] = [await kept(o), await kept(o, '/other', other)];
    const dev = await person(h.db, 'dev');
    const seat = await addSeat(h.db, o.accountId, dev, 'developer', [o.site.id]);
    as(dev);
    h.chosen = o.accountId;
    const [status, body] = await said(await call('GET', o.site.id));
    expect([status, body.pages.map((p: { id: string }) => p.id)]).toEqual([200, [id]]);
    expect(await add(o.site.id, '/new')).toEqual([403, refusal('not_owner')]);
    expect(await said(await call('DELETE', o.site.id, { id }))).toEqual([
      403,
      refusal('not_owner'),
    ]);
    expect(await stored(o.site.id)).toHaveLength(1);
    await refusesAll(other.id, otherId, NOT_FOUND);

    await removeSeat(h.db, seat);
    await refusesAll(o.site.id, id, NOT_FOUND);
  });

  it('an account manager reads and may not write, and only in the account they act in', async () => {
    const o = await owner('agency');
    const id = await kept(o);
    const both = await person(h.db, 'both');
    await keptSite(h.db, both.accountId);
    await addSeat(h.db, o.accountId, both, 'account_manager');
    as(both);
    await refusesAll(o.site.id, id, NOT_FOUND);
    h.chosen = o.accountId;
    expect((await call('GET', o.site.id)).status).toBe(200);
    expect((await add(o.site.id, '/new'))[0]).toBe(403);
    expect((await call('DELETE', o.site.id, { id })).status).toBe(403);
    expect(await stored(o.site.id)).toHaveLength(1);
  });
});

describe('a request that is not the page’s', () => {
  it.each([
    ['another site', { origin: 'https://evil.example' }],
    ['a sibling subdomain', { origin: 'https://www.crawlmouse.com' }],
    ['no page at all', {}],
    ['a cross-site fetch', { 'sec-fetch-site': 'cross-site' }],
  ])('a write from %s: 403, and nothing is read', async (_from, headers) => {
    const o = await owner();
    const id = await kept(o);
    expect((await call('POST', o.site.id, { url: '/a' }, headers)).status).toBe(403);
    expect((await call('DELETE', o.site.id, { id }, headers)).status).toBe(403);
    expect(h.log).toEqual([]);
    expect(await stored(o.site.id)).toHaveLength(1);
  });

  it.each(['{', '[]', '"x"', '{}', '{"url":1}', '{"id":"not-an-id"}', '{"url":"/a","label":4}'])(
    'with the body %s: 400, and nothing changed',
    async (body) => {
      const o = await owner();
      await kept(o);
      for (const m of ['POST', 'DELETE'] as const) {
        expect(await said(await call(m, o.site.id, body)), m).toEqual([400, refusal('invalid')]);
      }
      expect(await stored(o.site.id)).toHaveLength(1);
    },
  );

  it('with a body over the limit: 413, and nothing changed', async () => {
    const o = await owner();
    const id = await kept(o);
    const pad = ' '.repeat(16 * 1024);
    for (const [m, body] of [
      ['POST', { url: '/a' }],
      ['DELETE', { id }],
    ] as const) {
      const res = await call(m, o.site.id, JSON.stringify(body) + pad);
      expect(await said(res), m).toEqual([413, refusal('too_large')]);
    }
    expect(await stored(o.site.id)).toHaveLength(1);
  });
});

describe('when the database fails', () => {
  it.each(['watched_pages', 'sites', 'seats'])(
    '%s unreadable: 500, reported, with nothing internal in the answer',
    async (table) => {
      const o = await owner();
      h.broken = table;
      for (const res of [
        await call('GET', o.site.id),
        await call('POST', o.site.id, { url: '/a' }),
      ]) {
        const text = await res.clone().text();
        expect(await said(res)).toEqual([500, refusal('error')]);
        expect(text).not.toMatch(/42P01|no_such_table|relation|failed/i);
      }
      expect(h.reported).toHaveBeenCalledTimes(2);
      expect(await stored(o.site.id)).toEqual([]);
    },
  );
});

/** A finished full audit of the site, `n` days old, which stored `page` as answered at `final`. */
async function audit(o: Owner, page: string, final: string, status = 200, n = 1) {
  const checkId = randomUUID();
  const at = new Date(Date.parse('2026-10-20T06:20:00.000Z') - n * 3_600_000).toISOString();
  await insertRow(h.db, 'checks', { ...ROWS.checks(checkId, o.site.id), finished_at: at });
  await insertRow(h.db, 'page_results', {
    ...ROWS.page_results(checkId, `https://${o.site.host}${page}`),
    final_url: new URL(final, `https://${o.site.host}`).href,
    status_code: status,
  });
}

describe('the address the site serves (issue #808)', () => {
  const askedPaths = () => h.asked.map(([url]) => new URL(url).pathname + new URL(url).search);
  const row = async (o: Owner) =>
    (
      await h.db.query<Record<string, unknown>>(
        `select url, path, last_status, last_state, last_checked_at, last_changed_at
           from public.watched_pages where site_id = $1`,
        [o.site.id],
      )
    ).rows[0]!;
  const on = (o: Owner, path: string) => `https://${o.site.host}${path}`;

  it('is the latest full audit’s final URL, asked once as a browser', async () => {
    const o = await owner();
    await audit(o, '/about', '/about', 200, 9);
    await audit(o, '/about', '/about/', 200, 1);
    h.site = { '/about/': 200 };
    const [status, body] = await add(o.site.id, '/about');
    expect([status, body.servedAt]).toEqual([201, '/about/']);
    expect(await row(o)).toMatchObject({
      url: on(o, '/about/'),
      path: '/about',
      last_status: 200,
      last_state: { status: 200, words: null, crawlers: {} },
      last_changed_at: null,
    });
    expect(askedPaths()).toEqual(['/about/']);
    const [, options] = h.asked[0]!;
    expect(options).toMatchObject({
      followRedirects: false,
      headers: {
        'user-agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
    });
    expect(options.totalDeadlineMs).toBeLessThanOrEqual(5000);
    // Both spellings are the page there already.
    for (const same of ['/about', '/about/']) {
      expect((await add(o.site.id, same))[1]).toMatchObject({ added: false, code: 'exists' });
    }
    expect(h.asked).toHaveLength(1);
  });

  it('keeps the query part, and takes no page with another one', async () => {
    const o = await owner();
    await audit(o, '/list?page=2', '/list/?page=2');
    await add(o.site.id, '/list?page=2');
    expect((await row(o)).url).toBe(on(o, '/list/?page=2'));
    const other = await owner();
    await audit(other, '/list?page=2', '/list/?page=2');
    await add(other.site.id, '/list?page=3');
    expect((await row(other)).url).toBe(on(other, '/list?page=3'));
  });

  it.each([
    ['on another host', '/about', 'https://elsewhere.example/about/', 200],
    ['of a page that answered 404', '/about', '/about/', 404],
    ['of a different page it redirected to', '/about', '/company/', 200],
  ])('is not a final URL %s', async (_what, page, final, status) => {
    const o = await owner();
    await audit(o, page, final, status);
    await add(o.site.id, '/about');
    expect((await row(o)).url).toBe(on(o, '/about'));
  });

  it('is never another site’s', async () => {
    const [mine, theirs] = [await owner(), await owner()];
    await audit(theirs, '/about', '/about/');
    as(mine);
    await add(mine.site.id, '/about');
    expect((await row(mine)).url).toBe(on(mine, '/about'));
  });

  it('is the other spelling where no audit knows the page and the typed one answers 404', async () => {
    const o = await owner();
    h.site = { '/about': 404, '/about/': 200 };
    const [, body] = await add(o.site.id, '/about');
    expect(body).toMatchObject({ servedAt: '/about/', page: { last_status: 200 } });
    expect(askedPaths()).toEqual(['/about', '/about/']);
    expect(await row(o)).toMatchObject({ url: on(o, '/about/'), last_status: 200 });
  });

  it.each<[string, Record<string, number | string>, string[]]>([
    ['neither answers', { '/about': 404, '/about/': 404 }, ['/about', '/about/']],
    [
      'the other redirects back',
      { '/about': 410, '/about/': '/about' },
      ['/about', '/about/', '/about'],
    ],
    [
      'the other is on another host',
      { '/about': 404, '/about/': 'https://elsewhere.example/' },
      ['/about', '/about/'],
    ],
  ])('stays as typed, stored with what it answered, where %s', async (_what, site, asked) => {
    const o = await owner();
    h.site = site;
    const [status, body] = await add(o.site.id, '/about');
    expect([status, body.added, body.servedAt]).toEqual([201, true, undefined]);
    expect(body.page).toMatchObject({ last_status: site['/about'] });
    expect(askedPaths()).toEqual(asked);
    expect(await row(o)).toMatchObject({
      url: on(o, '/about'),
      last_status: site['/about'],
      last_state: { status: site['/about'], words: null, crawlers: {} },
      last_changed_at: null,
    });
  });

  it('is not asked at its other spelling once it has worked for us', async () => {
    const o = await owner();
    await audit(o, '/about', '/about');
    h.site = { '/about': 404, '/about/': 200 };
    await add(o.site.id, '/about');
    expect(askedPaths()).toEqual(['/about']);
    expect(await row(o)).toMatchObject({ url: on(o, '/about'), last_status: 404 });
  });

  it.each<[string, Record<string, number | string>]>([
    ['no answer', {}],
    ['a 503', { '/about': 503 }],
    ['a refusal', { '/about': 403 }],
    ['a redirect loop', { '/about': '/x', '/x': '/about' }],
    ['a redirect to another host', { '/about': 'https://elsewhere.example/about' }],
  ])('is stored unread on %s', async (_what, site) => {
    const o = await owner();
    h.site = site;
    expect((await add(o.site.id, '/about'))[0]).toBe(201);
    expect(await row(o)).toMatchObject({ last_state: null, last_checked_at: null });
    expect(h.asked.every(([url]) => new URL(url).host === o.site.host)).toBe(true);
  });

  it('is not asked for while crawling is paused, nor past the site’s hourly count', async () => {
    const o = await owner();
    h.site = { '/a': 200, '/b': 200 };
    vi.stubEnv('CRAWL_PAUSED', '1');
    expect((await add(o.site.id, '/a'))[0]).toBe(201);
    vi.stubEnv('CRAWL_PAUSED', '');
    await h.db.query(
      `insert into public.rate_limits (bucket_key, window_start, request_count)
       values ($1, date_trunc('hour', now()), $2)`,
      [`watched-add:site:${o.site.id}`, WATCHED_ADD_CHECKS_PER_SITE_PER_HOUR],
    );
    expect((await add(o.site.id, '/b'))[0]).toBe(201);
    expect(h.asked).toEqual([]);
  });

  it('is not asked for by a request that is refused', async () => {
    const o = await owner();
    await fill(o, 24);
    h.site = { '/new': 200 };
    const refused = async (url: string) => (await add(o.site.id, url))[0];
    expect(await refused('/p1/')).toBe(200);
    expect(await refused('https://evil.example/a')).toBe(400);
    expect(await refused('')).toBe(400);
    await kept(o, '/last');
    expect(await refused('/new')).toBe(409);
    as(null);
    expect(await refused('/new')).toBe(401);
    const stranger = await owner();
    expect((await add(o.site.id, '/new'))[0]).toBe(404);
    const free = await owner('free');
    expect((await add(free.site.id, '/new'))[0]).toBe(402);
    as(stranger);
    expect(h.asked).toEqual([]);
  });
});

describe('its calls to the database', () => {
  const requests = () =>
    h.log.map((calls) => {
      const [first, second] = calls as Call[];
      return first![0] === 'rpc' ? String(first![1]) : `${String(first![1])} ${second![0]}`;
    });
  const during = async (run: () => Promise<unknown>) => {
    h.log.length = 0;
    await run();
    return { access: requests().slice(0, 4).sort(), own: requests().slice(4) };
  };

  it('are 2 more to add with a full audit to read, and 3 more for a 404 at its address', async () => {
    const o = await owner();
    await audit(o, '/other', '/other');
    const looked = ['watched_pages select', 'checks select', 'page_results select'];
    const { own } = await during(() => add(o.site.id, '/a'));
    expect(own).toEqual([...looked, 'increment_rate_limit', 'watched_pages insert']);
    h.site = { '/b': 404 };
    expect((await during(() => add(o.site.id, '/b'))).own).toEqual([
      ...looked,
      'increment_rate_limit',
      'changes select',
      'checks select',
      'page_results select',
      'watched_pages insert',
    ]);
  });

  it('are 5 to list, 8 to add and 5 to remove', async () => {
    const o = await owner();
    const id = await kept(o);
    // The seat's cover, the site, and the viewer: the seat and its account.
    const access = ['accounts select', 'is_member_for_site', 'seats select', 'sites select'];
    expect(await during(() => call('GET', o.site.id))).toEqual({
      access,
      own: ['watched_pages select'],
    });
    expect(await during(() => add(o.site.id, '/a'))).toEqual({
      access,
      // The site's latest audit, of which there is none here, and the hour's count of pages asked.
      own: [
        'watched_pages select',
        'checks select',
        'increment_rate_limit',
        'watched_pages insert',
      ],
    });
    expect(await during(() => call('DELETE', o.site.id, { id }))).toEqual({
      access,
      own: ['watched_pages delete'],
    });
  });
});
