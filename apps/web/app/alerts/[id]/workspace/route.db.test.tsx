/**
 * An incident's link opened while acting in another account (issue #803), over PGlite with every
 * migration applied: the layout, the page and the route as they ship, the session client as the caller
 * so row security decides, and every request logged. `browse` stands in for the browser: it follows
 * each redirect as a page navigation and keeps the switcher's cookie.
 */
import { randomUUID } from 'node:crypto';
import Module, { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import type { autoImplementMethods as AutoImplementMethods } from 'next/dist/server/route-modules/app-route/helpers/auto-implement-methods';
import type { fetchServerResponse as FetchServerResponse } from 'next/dist/client/components/router-reducer/fetch-server-response';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Call } from '../../../../__tests__/helpers/postgrest-pglite';
import { newRequest } from '../../../../__tests__/helpers/request-cache';

const h = vi.hoisted(() => ({
  db: null as unknown,
  userId: null as string | null,
  chosen: null as string | null,
  log: [] as unknown[][],
  /** How often the session was asked who is signed in. */
  asked: 0,
}));

vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: () => undefined }),
}));
vi.mock('react', async (original) =>
  (await import('../../../../__tests__/helpers/request-cache')).withRequestCache(await original()),
);
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'cm_account' && h.chosen !== null ? { name, value: h.chosen } : undefined,
  }),
}));
vi.mock('@/lib/supabase/server', async () => {
  const { postgrestOver } = await import('../../../../__tests__/helpers/postgrest-pglite');
  return {
    supabaseServer: async () => ({
      ...postgrestOver(h.db as never, {
        log: h.log as Call[][],
        ...(h.userId ? { as: { userId: h.userId } } : {}),
      }),
      auth: {
        getUser: async () => {
          h.asked += 1;
          return {
            data: { user: h.userId ? { id: h.userId, email: 'reader@example.test' } : null },
            error: null,
          };
        },
      },
    }),
  };
});
vi.mock('@/lib/supabase/admin', async () => {
  const { postgrestOver } = await import('../../../../__tests__/helpers/postgrest-pglite');
  return { supabaseAdmin: () => postgrestOver(h.db as never, { log: h.log as Call[][] }) };
});

import { POST as SWITCH } from '@/app/api/seats/switch/route';
import { CONFIRM_COPY } from '@/components/v2/screens/alerts/incident-confirm';
import {
  FIVE_PART,
  incidentsWorld,
  type IncidentsWorld,
} from '@/lib/v2/monitor/test-support/incidents-world';
import { incidentPath, incidentWorkspacePath } from '@/lib/v2/monitor/incident-workspace';
import IncidentLayout from '../layout';
import IncidentPage from '../page';
import * as route from './route';

const ORIGIN = 'https://crawlmouse.com';
const HOST = 'shop.lab.crawlmouse.com';
const NAME = 'Name Not Shown Ltd';
const WRITES = ['insert', 'update', 'upsert', 'delete'];
/** A link opened from a mail program or another site: a cross-site navigation of the whole page. */
const FROM_MAIL = {
  'sec-fetch-site': 'cross-site',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  'sec-fetch-user': '?1',
};
const IN_APP = { ...FROM_MAIL, 'sec-fetch-site': 'same-origin' };
type Headers_ = Record<string, string>;
/** An older browser, or a mail app's own view: it sends no `Sec-Fetch-*` header. */
const SAYS_NOTHING: Headers_ = {};

let w: IncidentsWorld;
beforeAll(async () => {
  w = await incidentsWorld();
  h.db = w.db;
  await w.rows(`update public.accounts set name = $2 where id = $1`, [w.accountId, NAME]);
}, 300_000);
afterAll(async () => w?.db.close());

beforeEach(() => {
  h.userId = w.userId;
  h.chosen = null;
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_MONITORING_UI', '1');
  vi.stubEnv('V2_MONITORING_ENGINE', '1');
  vi.stubEnv('V2_INCIDENT_ALERTS', '1');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const request = () => {
  newRequest();
  h.log.length = 0;
  h.asked = 0;
};
const params = (id: string) => Promise.resolve({ id });
const layout = (id: string) => {
  request();
  return IncidentLayout({ children: 'the page', params: params(id) });
};
const page = (id: string, search: Record<string, string | string[]> = {}) => {
  request();
  return IncidentPage({
    params: params(id),
    searchParams: Promise.resolve(search),
  }) as Promise<ReactElement>;
};
/** The route's answer to a request for `path`, and what it did. */
const ask = async (path: string, headers: Headers_ = FROM_MAIL, method = 'GET', at = ORIGIN) => {
  request();
  const id = decodeURIComponent(/^\/alerts\/([^/]+)\/workspace/.exec(path)![1]!);
  const res = await route.GET(new Request(at + path, { method, headers }), { params: params(id) });
  return {
    status: res.status,
    body: await res.text(),
    location: res.headers.get('location'),
    cookie: res.headers.get('set-cookie'),
    allow: res.headers.get('allow'),
    cache: res.headers.get('cache-control'),
  };
};
type Answer = Awaited<ReturnType<typeof ask>>;
const wrote = () => h.log.flat().filter((c) => WRITES.includes((c as Call)[0]));
const seatRows = () => w.rows(`select id, status, theme from public.seats order by id`, []);
const defaults = () => w.rows(`select id, default_account_id from public.users order by id`, []);

/** Where a page sent the caller, or what else it threw. */
const sentTo = async (rendering: Promise<unknown>): Promise<string> => {
  const thrown = await rendering.then(
    () => ({ digest: 'it rendered' }),
    (e: { digest?: string }) => e,
  );
  return /^NEXT_REDIRECT;[a-z]+;(.*);307;$/.exec(thrown.digest ?? '')?.[1] ?? String(thrown.digest);
};
const NOT_FOUND = { digest: expect.stringContaining('NEXT_HTTP_ERROR_FALLBACK;404') };

/** Opens an address as a browser does, following each redirect; the addresses it went through. */
async function browse(address: string, headers: Headers_ = FROM_MAIL) {
  const through: string[] = [];
  for (let next = address; ; ) {
    through.push(next);
    if (through.length > 5) throw new Error(`redirected too often: ${through.join(' ')}`);
    const url = new URL(next, ORIGIN);
    if (url.pathname.endsWith('/workspace')) {
      const res = await ask(next, headers);
      expect(res.status).toBe(303);
      h.chosen = /^cm_account=([^;]+);/.exec(res.cookie ?? '')![1]!;
      next = res.location!;
      continue;
    }
    const id = url.pathname.split('/')[2]!;
    expect(await layout(id)).toBe('the page');
    let to: string | null = null;
    const screen = await page(id, Object.fromEntries(url.searchParams)).catch(async (e) => {
      to = await sentTo(Promise.reject(e));
      return null;
    });
    if (to !== null) {
      next = to;
      continue;
    }
    const doc = new JSDOM(`<body>${renderToStaticMarkup(screen)}</body>`).window.document;
    return { through, doc, text: doc.querySelector('main')!.textContent! };
  }
}

/** A person with an account of their own, who acts there, and an active seat on the world's account. */
const member = async (sites?: string[]) => {
  const seat = await w.seat('account_manager', sites);
  h.userId = seat.userId;
  return seat;
};

describe('an incident of another account the caller has a seat on', () => {
  it('is opened in its own account: the page, the route, the page again', async () => {
    const id = await w.open();
    await member();
    const before = [await w.incident(id), await seatRows(), await defaults()];
    await expect(layout(id)).resolves.toBe('the page');
    expect(await sentTo(page(id))).toBe(`/alerts/${id}/workspace`);
    expect(wrote()).toEqual([]);

    expect(await ask(`/alerts/${id}/workspace`)).toEqual({
      status: 303,
      body: '',
      location: `/alerts/${id}`,
      cookie: `cm_account=${w.accountId}; Path=/; Max-Age=31536000; HttpOnly; SameSite=lax; Secure`,
      allow: null,
      cache: 'no-store',
    });
    expect(wrote()).toEqual([]);

    const { through, doc, text } = await browse(`/alerts/${id}`);
    expect(through).toEqual([`/alerts/${id}`, `/alerts/${id}/workspace`, `/alerts/${id}`]);
    expect(text).toContain(`An incident is open on ${HOST}.`);
    expect(doc.querySelector('[data-v2-account-switcher] button')!.textContent).toContain(NAME);
    expect([await w.incident(id), await seatRows(), await defaults()]).toEqual(before);
  });

  it.each([
    ['acknowledge', CONFIRM_COPY.acknowledge],
    ['intended', CONFIRM_COPY.accept],
  ])('?confirm=%s survives, is shown ready, and nothing is written', async (word, copy) => {
    const id = await w.open();
    await member();
    const before = await w.incident(id);
    const { through, doc } = await browse(`/alerts/${id}?confirm=${word}`);
    expect(through).toEqual([
      `/alerts/${id}?confirm=${word}`,
      `/alerts/${id}/workspace?confirm=${word}`,
      `/alerts/${id}?confirm=${word}`,
    ]);
    const main = doc.querySelector('main')!;
    expect(main.textContent).toContain(copy.title);
    expect([...main.querySelectorAll('button')].map((b) => b.textContent)).toEqual([copy.button]);
    expect(wrote()).toEqual([]);
    expect(await w.incident(id)).toEqual(before);
  });

  it('is opened for a caller with several seats and no account to land in', async () => {
    const id = await w.open();
    const { userId } = await member();
    await w.rows(`update public.users set default_account_id = null where id = $1`, [userId]);
    // Of an incident they may not open they are told what they were: that no account is chosen.
    const theirs = await w.open({ site_id: w.other.siteId });
    for (const none of [theirs, randomUUID()]) {
      await expect(layout(none)).resolves.toBe('the page');
      expect((await page(none)).props).toEqual({ state: 'ambiguous' });
      expect((await ask(`/alerts/${none}/workspace`)).status).toBe(404);
    }
    const { through, text } = await browse(`/alerts/${id}`);
    expect(through).toHaveLength(3);
    expect(text).toContain(HOST);

    // With the incident switches off for them, nothing of the incident is read.
    h.chosen = null;
    vi.stubEnv('V2_INCIDENT_ALERTS', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.userId);
    expect((await page(id)).props).toEqual({ state: 'ambiguous' });
    expect(h.log.filter((c) => (c[0] as Call)[1] === 'incidents')).toEqual([]);
  });

  it('already acting in its account, opens with no redirect', async () => {
    const id = await w.open();
    await member();
    h.chosen = w.accountId;
    const { through, text } = await browse(`/alerts/${id}`);
    expect(through).toEqual([`/alerts/${id}`]);
    expect(text).toContain(HOST);
  });

  it('keeps the two words alone of the link', async () => {
    const id = await w.open();
    await member();
    for (const confirm of ['', 'accept', 'Acknowledge', 'toString', ['acknowledge', 'intended']]) {
      const search = { confirm, next: 'https://evil.example', utm_source: 'mail' };
      expect(await sentTo(page(id, search))).toBe(`/alerts/${id}/workspace`);
      const query = new URLSearchParams({ next: search.next, utm_source: 'mail' });
      for (const word of [confirm].flat()) query.append('confirm', word);
      expect((await ask(`/alerts/${id}/workspace?${query}`)).location).toBe(`/alerts/${id}`);
    }
    expect(
      await sentTo(page(id, { confirm: 'intended', next: '//evil.example', id: 'other' })),
    ).toBe(`/alerts/${id}/workspace?confirm=intended`);
    expect(
      (await ask(`/alerts/${id}/workspace?next=//evil.example&confirm=intended&id=x`)).location,
    ).toBe(`/alerts/${id}?confirm=intended`);
    for (const path of [incidentPath, incidentWorkspacePath])
      for (const bad of ['', 'not-an-id', `${id}/x`, '//evil.example'])
        expect(() => path(bad, null)).toThrow(RangeError);
  });

  it.each([ORIGIN, 'http://localhost:3000'])(
    'on %s sets the cookie the account switcher sets',
    async (at) => {
      const id = await w.open();
      await member();
      const switched = await SWITCH(
        new Request(`${at}/api/seats/switch`, {
          method: 'POST',
          headers: { origin: at, 'content-type': 'application/json' },
          body: JSON.stringify({ accountId: w.accountId }),
        }),
      );
      const { cookie } = await ask(`/alerts/${id}/workspace`, FROM_MAIL, 'GET', at);
      expect(cookie).toBe(switched.headers.get('set-cookie'));
      const [pair, ...attributes] = cookie!.split('; ');
      expect(pair).toBe(`cm_account=${w.accountId}`);
      expect(attributes).toEqual([
        'Path=/',
        'Max-Age=31536000',
        'HttpOnly',
        'SameSite=lax',
        ...(at.startsWith('https:') ? ['Secure'] : []),
      ]);
      expect(cookie).not.toMatch(/domain/i);
    },
  );
});

/** Nothing set, nothing written, and nothing of the incident, its site or its account said. */
const saysNothing = (res: Answer) => {
  expect(res.cookie).toBeNull();
  expect(wrote()).toEqual([]);
  const said = JSON.stringify(res);
  for (const secret of [HOST, 'lab.crawlmouse.com', NAME, w.accountId, ...Object.values(FIVE_PART)])
    expect(said).not.toContain(secret);
};

describe('who is refused', () => {
  const unknown = () => ask(`/alerts/${randomUUID()}/workspace?confirm=intended`);
  /** The layout, the page and the route each answer as for an id that does not exist. */
  const refusedAs404 = async (id: string, { layoutPasses = false } = {}) => {
    if (layoutPasses) await expect(layout(id)).resolves.toBe('the page');
    else await expect(layout(id)).rejects.toMatchObject(NOT_FOUND);
    for (const search of [undefined, { confirm: 'acknowledge' }])
      await expect(page(id, search)).rejects.toMatchObject(NOT_FOUND);
    expect(wrote()).toEqual([]);
    const res = await ask(`/alerts/${id}/workspace?confirm=intended`);
    saysNothing(res);
    expect(res).toEqual(await unknown());
    expect(res).toMatchObject({ status: 404, location: null, cache: 'no-store' });
    expect(JSON.parse(res.body)).toEqual({ code: 'not_found' });
  };

  it('a person with no seat on its account gets a 404 and no cookie', async () => {
    const id = await w.open();
    h.userId = (await w.stranger('nobody.lab.crawlmouse.com')).userId;
    await refusedAs404(id);
  });

  it('a person with no seat on its account, from a browser with neither navigation header', async () => {
    const id = await w.open();
    h.userId = (await w.stranger('silent.lab.crawlmouse.com')).userId;
    const before = [await w.incident(id), await seatRows(), await defaults()];
    const res = await ask(`/alerts/${id}/workspace?confirm=intended`, SAYS_NOTHING);
    saysNothing(res);
    expect(res).toMatchObject({ status: 404, location: null, cache: 'no-store' });
    expect(JSON.parse(res.body)).toEqual({ code: 'not_found' });
    expect(res).toEqual(
      await ask(`/alerts/${randomUUID()}/workspace?confirm=intended`, SAYS_NOTHING),
    );
    expect(res).toEqual(await unknown());
    expect([await w.incident(id), await seatRows(), await defaults()]).toEqual(before);
  });

  it('a removed seat', async () => {
    const id = await w.open();
    const { seatId } = await member();
    expect(await sentTo(page(id))).toBe(`/alerts/${id}/workspace`);
    await w.rows(`update public.seats set status = 'removed', removed_at = now() where id = $1`, [
      seatId,
    ]);
    await refusedAs404(id);
  });

  it('an invitation not accepted', async () => {
    const id = await w.open();
    const { userId } = await w.stranger('invited.lab.crawlmouse.com');
    await w.rows(
      `insert into public.seats (account_id, user_id, invited_email, role, status)
       values ($1, $2, 'invited@example.test', 'account_manager', 'invited')`,
      [w.accountId, userId],
    );
    h.userId = userId;
    await refusedAs404(id);
  });

  it('a seat scoped to other sites of the account', async () => {
    const id = await w.open();
    await member([await w.addSite('docs.lab.crawlmouse.com')]);
    await refusedAs404(id);
  });

  it('an account marked for deletion', async () => {
    const marked = await w.stranger('marked.lab.crawlmouse.com');
    const id = await w.open({ site_id: marked.siteId });
    await w.rows(
      `insert into public.seats (account_id, user_id, invited_email, role, status, accepted_at,
         client_scope_all) values ($1, $2, 'w@example.test', 'account_manager', 'active', now(), true)`,
      [marked.accountId, w.userId],
    );
    expect(await sentTo(page(id))).toBe(`/alerts/${id}/workspace`);
    await w.rows(
      `update public.accounts set deletion_confirmed_at = now(), purge_after = now() + interval '7 days'
        where id = $1`,
      [marked.accountId],
    );
    await refusedAs404(id);
  });

  it('a removed site', async () => {
    const siteId = await w.addSite('gone.lab.crawlmouse.com');
    const id = await w.open({ site_id: siteId });
    await member();
    expect(await sentTo(page(id))).toBe(`/alerts/${id}/workspace`);
    await w.rows(`update public.sites set removed_at = now() where id = $1`, [siteId]);
    await refusedAs404(id);
  });

  it('an unknown or malformed id', async () => {
    await member();
    for (const id of [randomUUID(), 'not-an-id', randomUUID().toUpperCase(), '..%2f..'])
      await refusedAs404(id);
  });

  it('the incident switches off for the caller: nothing of it is read', async () => {
    const id = await w.open();
    const { userId } = await member();
    vi.stubEnv('V2_INCIDENT_ALERTS', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.userId);
    // The page is then the sample's, whose layout refuses nothing: the page does.
    await refusedAs404(id, { layoutPasses: true });
    await ask(`/alerts/${id}/workspace`);
    expect(h.log).toEqual([]);
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', userId);
    expect(await sentTo(page(id))).toBe(`/alerts/${id}/workspace`);
  });

  it.each(['V2_MONITORING_ENGINE', 'V2_INCIDENT_ALERTS'])('%s off for everyone', async (name) => {
    const id = await w.open();
    await member();
    vi.stubEnv(name, '');
    await refusedAs404(id, { layoutPasses: true });
  });

  it.each(['V2_CHECKS_PUBLIC', 'V2_MONITORING_UI'])('%s off, before any read', async (name) => {
    const id = await w.open();
    await member();
    vi.stubEnv(name, '');
    await refusedAs404(id);
    expect([h.log, h.asked]).toEqual([[], 0]);
  });

  it('V2_MONITORING_UI in preview for someone else', async () => {
    const id = await w.open();
    const { userId } = await member();
    vi.stubEnv('V2_MONITORING_UI', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.userId);
    await refusedAs404(id);
    expect(h.log).toEqual([]);
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', userId);
    expect((await ask(`/alerts/${id}/workspace`)).status).toBe(303);
  });

  it('a signed-out caller goes to sign in and back to the same link, with no cookie', async () => {
    const id = await w.open();
    h.userId = null;
    for (const [query, kept] of [
      ['', ''],
      ['?confirm=acknowledge', '?confirm=acknowledge'],
      ['?confirm=intended&next=//evil.example', '?confirm=intended'],
      ['?confirm=other', ''],
    ]) {
      const login = `/login?next=${encodeURIComponent(`/alerts/${id}${kept}`)}`;
      const search = Object.fromEntries(new URLSearchParams(query));
      await expect(layout(id)).resolves.toBe('the page');
      expect(await sentTo(page(id, search))).toBe(login);
      const res = await ask(`/alerts/${id}/workspace${query}`);
      expect(res).toMatchObject({ status: 303, location: login, body: '', cache: 'no-store' });
      saysNothing(res);
      expect(h.log).toEqual([]);
    }
  });
});

describe('what may set the cookie', () => {
  let id: string;
  beforeEach(async () => {
    id = await w.open();
    await member();
  });
  /** Answered without asking who is signed in or reading a row. */
  const untouched = (res: Answer) => {
    saysNothing(res);
    expect(res).toMatchObject({ body: '', location: null, cache: 'no-store' });
    expect([h.log, h.asked]).toEqual([[], 0]);
  };

  it.each([
    ['from a mail', FROM_MAIL],
    ['from a page of the app', IN_APP],
    ['typed or pasted', { ...FROM_MAIL, 'sec-fetch-site': 'none' }],
  ])('a page navigation %s', async (_, headers) => {
    const res = await ask(`/alerts/${id}/workspace`, headers);
    expect(res).toMatchObject({ status: 303, location: `/alerts/${id}` });
    expect(res.cookie).toContain(`cm_account=${w.accountId};`);
  });

  const MARKERS: Headers_[] = [
    { 'next-router-prefetch': '1' },
    { 'next-router-prefetch': '1', rsc: '1' },
    { 'next-router-segment-prefetch': '/_tree' },
    { purpose: 'prefetch' },
    { 'sec-purpose': 'prefetch' },
    { 'sec-purpose': 'prefetch;prerender' },
    { 'x-purpose': 'prefetch' },
    { 'x-moz': 'prefetch' },
    { purpose: 'prerender' },
  ];
  it.each(MARKERS.map((m) => [JSON.stringify(m), m] as const))(
    'not a prefetch: %s',
    async (_, marker) => {
      // The marker alone refuses it: the rest of the request is a navigation's.
      const res = await ask(`/alerts/${id}/workspace`, { ...FROM_MAIL, ...marker });
      expect(res.status).toBe(204);
      untouched(res);
      // One that starts at the page is sent on with its headers, and ends the same way.
      const next = await sentTo(page(id));
      expect(next).toBe(`/alerts/${id}/workspace`);
      expect(wrote()).toEqual([]);
      untouched(await ask(next, { ...IN_APP, ...marker }));
    },
  );

  it.each([
    ['an image', { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' }],
    ['a script', { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' }],
    ['a frame', { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' }],
    ['a fetch', { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }],
    ['a fetch of the router', { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', rsc: '1' }],
    ['a mode of navigate with no destination', { 'sec-fetch-mode': 'navigate' }],
    ['a destination of document with no mode', { 'sec-fetch-dest': 'document' }],
    ['a mode of cors with no destination', { 'sec-fetch-mode': 'cors' }],
    ['a destination of image with no mode', { 'sec-fetch-dest': 'image' }],
    ['an empty mode with no destination', { 'sec-fetch-mode': '' }],
    ['an empty destination with no mode', { 'sec-fetch-dest': '' }],
    ['a document that is not navigated to', { ...FROM_MAIL, 'sec-fetch-mode': 'cors' }],
  ] as [string, Headers_][])('not %s', async (_, headers) => {
    const res = await ask(`/alerts/${id}/workspace`, headers);
    expect(res.status).toBe(204);
    untouched(res);
  });

  it('a request with neither navigation header is answered as a page navigation is', async () => {
    for (const [query, kept] of [
      ['', ''],
      ['?confirm=acknowledge', '?confirm=acknowledge'],
      ['?confirm=intended&next=//evil.example', '?confirm=intended'],
    ]) {
      const res = await ask(`/alerts/${id}/workspace${query}`, SAYS_NOTHING);
      expect(res).toMatchObject({ status: 303, location: `/alerts/${id}${kept}` });
      expect(res.cookie).toContain(`cm_account=${w.accountId};`);
      expect(wrote()).toEqual([]);
      expect(res).toEqual(await ask(`/alerts/${id}/workspace${query}`, FROM_MAIL));
    }
    const { through, text } = await browse(`/alerts/${id}`, SAYS_NOTHING);
    expect(through).toEqual([`/alerts/${id}`, `/alerts/${id}/workspace`, `/alerts/${id}`]);
    expect(text).toContain(HOST);
  });

  it.each(MARKERS.map((m) => [JSON.stringify(m), m] as const))(
    'not a prefetch with neither navigation header: %s',
    async (_, marker) => {
      const res = await ask(`/alerts/${id}/workspace`, { ...SAYS_NOTHING, ...marker });
      expect(res.status).toBe(204);
      untouched(res);
    },
  );

  const OTHERS = ['HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
  it.each(OTHERS)('not %s given to GET', async (method) => {
    const res = await ask(`/alerts/${id}/workspace`, FROM_MAIL, method);
    expect(res).toMatchObject({ status: 405, allow: 'GET' });
    untouched(res);
  });

  it.each(OTHERS)('not %s as Next serves this module', async (method) => {
    const { autoImplementMethods } = createRequire(import.meta.url)(
      'next/dist/server/route-modules/app-route/helpers/auto-implement-methods',
    ) as { autoImplementMethods: typeof AutoImplementMethods };
    request();
    const res = (await autoImplementMethods(route as never)[method](
      new Request(`${ORIGIN}/alerts/${id}/workspace`, { method, headers: FROM_MAIL }) as never,
      { params: params(id) } as never,
    )) as Response;
    expect(res.status).toBe(405);
    expect(await res.text()).toBe('');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect([h.log, h.asked]).toEqual([[], 0]);
    // The module handles these two. Next's own 405 answers the rest, and carries no Allow.
    const ours = method === 'HEAD' || method === 'OPTIONS';
    expect(res.headers.get('allow')).toBe(ours ? 'GET' : null);
  });

  it('a navigation of the router ends on the incident, through a page navigation', async () => {
    // Next's own client fetch, as installed. Its Flight reader is a module only Next's build names,
    // and is not reached: the route's answer is not Flight.
    const resolver = Module as unknown as { _resolveFilename: (...args: unknown[]) => string };
    const resolve = resolver._resolveFilename;
    resolver._resolveFilename = (name, ...rest) =>
      resolve.call(
        Module,
        name === 'react-server-dom-webpack/client'
          ? 'next/dist/compiled/react-server-dom-webpack/client.node'
          : name,
        ...rest,
      );
    let fetchServerResponse: typeof FetchServerResponse;
    try {
      ({ fetchServerResponse } = createRequire(import.meta.url)(
        'next/dist/client/components/router-reducer/fetch-server-response',
      ) as { fetchServerResponse: typeof FetchServerResponse });
    } finally {
      resolver._resolveFilename = resolve;
    }
    const fetched: Answer[] = [];
    vi.stubGlobal('location', new URL(ORIGIN));
    vi.stubGlobal('fetch', async (url: URL, init: { headers: Headers_ }) => {
      const res = await ask(url.pathname + url.search, {
        ...init.headers,
        'sec-fetch-site': 'same-origin',
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty',
      });
      untouched(res);
      fetched.push(res);
      return { url: url.href, ok: true, redirected: false, headers: new Headers(), body: null };
    });

    // The page's redirect, given to the router, is an address it fetches.
    const to = await sentTo(page(id, { confirm: 'intended' }));
    const answer = await fetchServerResponse(new URL(to, ORIGIN), {
      flightRouterState: ['', {}],
      nextUrl: null,
    } as never);
    expect(fetched.map((r) => r.status)).toEqual([204]);
    // An address in place of a tree is one the router opens with `location`: a page navigation.
    expect(answer.flightData).toBe(ORIGIN + to);
    const { through, text } = await browse(to, IN_APP);
    expect(through).toEqual([to, `/alerts/${id}?confirm=intended`]);
    expect(text).toContain(HOST);
    expect(h.chosen).toBe(w.accountId);
  });
});

describe('what the switch asks of the database', () => {
  const counted = async (run: () => Promise<unknown>) => {
    await run().catch(() => undefined);
    return h.log.length;
  };
  /** One request: the layout, then the page, sharing what they read. */
  const load = async (id: string) => {
    await layout(id);
    await IncidentPage({ params: params(id), searchParams: Promise.resolve({}) });
  };

  it('counts the calls of each step, and of a refusal', async () => {
    const id = await w.open();
    await member();
    const unknown = randomUUID();
    const counts = {
      switched: {
        page: await counted(() => load(id)),
        route: await counted(() => ask(`/alerts/${id}/workspace`)),
      },
      unknown: {
        page: await counted(() => load(unknown)),
        route: await counted(() => ask(`/alerts/${unknown}/workspace`)),
      },
    };
    // The page: 4 for a viewer with two seats, then the incident's 7, or the 1 that finds no such id.
    // The route asks for no viewer.
    expect(counts).toEqual({
      switched: { page: 11, route: 7 },
      unknown: { page: 5, route: 1 },
    });
  });
});
