/**
 * /alerts/[id] with the incident switches on (issue #717), over PGlite with every migration applied:
 * the layout and the page as they ship, the session client as the caller so row security decides, and
 * every request logged. React's `cache` keeps nothing outside a server render, so it is stood in for
 * here by a memo that lasts one `open`, as it lasts one request.
 */
import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Call } from '../../../__tests__/helpers/postgrest-pglite';

const h = vi.hoisted(() => ({
  db: null as unknown,
  userId: null as string | null,
  chosen: null as string | null,
  log: [] as unknown[][],
  memo: new Map<unknown, Map<string, unknown>>(),
  failOn: null as string | null,
}));

vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    cache: (fn: (...args: unknown[]) => unknown) =>
      function cached(...args: unknown[]) {
        const kept = h.memo.get(fn) ?? new Map<string, unknown>();
        h.memo.set(fn, kept);
        const key = JSON.stringify(args);
        if (!kept.has(key)) kept.set(key, fn(...args));
        return kept.get(key);
      },
  };
});
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'cm_account' && h.chosen !== null ? { name, value: h.chosen } : undefined,
  }),
}));
vi.mock('@/lib/supabase/server', async () => {
  const { postgrestOver } = await import('../../../__tests__/helpers/postgrest-pglite');
  const before = async (request: readonly Call[]) => {
    if (h.failOn !== null && request[0]?.[1] === h.failOn) throw new Error('the database is away');
  };
  return {
    supabaseServer: async () => ({
      ...postgrestOver(h.db as never, {
        log: h.log as Call[][],
        before,
        ...(h.userId ? { as: { userId: h.userId } } : {}),
      }),
      auth: {
        getUser: async () => ({
          data: { user: h.userId ? { id: h.userId, email: 'reader@example.test' } : null },
          error: null,
        }),
      },
    }),
  };
});
vi.mock('@/lib/supabase/admin', async () => {
  const { postgrestOver } = await import('../../../__tests__/helpers/postgrest-pglite');
  return { supabaseAdmin: () => postgrestOver(h.db as never, { log: h.log as Call[][] }) };
});

import { BOARD_INCIDENT_ID } from '@/lib/fixtures/v2/monitoring-board';
import { INCIDENTS_COPY } from '@/lib/v2/copy/incidents';
import { INCIDENT_PAGE_READY } from '@/lib/v2/monitor/incident-delivery';
import {
  FIVE_PART,
  incidentsWorld,
  type IncidentsWorld,
} from '@/lib/v2/monitor/test-support/incidents-world';
import IncidentLayout from './layout';
import IncidentPage from './page';

const HOST = 'shop.lab.crawlmouse.com';
const NOT_FOUND = { digest: expect.stringContaining('NEXT_HTTP_ERROR_FALLBACK;404') };
const WRITES = ['insert', 'update', 'upsert', 'delete'];

let w: IncidentsWorld;
beforeAll(async () => {
  w = await incidentsWorld();
  h.db = w.db;
}, 300_000);
afterAll(async () => w?.db.close());

beforeEach(() => {
  h.userId = w.userId;
  h.chosen = null;
  h.failOn = null;
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_MONITORING_UI', '1');
  vi.stubEnv('V2_MONITORING_ENGINE', '1');
  vi.stubEnv('V2_INCIDENT_ALERTS', '1');
});
afterEach(() => vi.unstubAllEnvs());

/** A new request: nothing remembered, nothing logged. */
const request = () => {
  h.memo.clear();
  h.log.length = 0;
};
const layout = (id: string) => {
  request();
  return IncidentLayout({ children: 'the page', params: Promise.resolve({ id }) });
};
const page = (id: string, confirm?: string) => {
  request();
  return IncidentPage({
    params: Promise.resolve({ id }),
    searchParams: Promise.resolve(confirm === undefined ? {} : { confirm }),
  }) as Promise<ReactElement>;
};
const drawn = async (id: string, confirm?: string) => {
  const html = renderToStaticMarkup(await page(id, confirm));
  const main = new JSDOM(`<body>${html}</body>`).window.document.querySelector('main')!;
  return { html, main, text: main.textContent!.replace(/\s+/g, ' ') };
};
const refused = async (id: string) => {
  await expect(layout(id)).rejects.toMatchObject(NOT_FOUND);
  await expect(page(id)).rejects.toMatchObject(NOT_FOUND);
};

describe('a stored incident', () => {
  it('opens for its account with what is stored, and nothing of the sample', async () => {
    const id = await w.open();
    await expect(layout(id)).resolves.toBe('the page');
    const { html, main, text } = await drawn(id);
    expect(main.querySelector('h1')!.textContent).toBe(`An incident is open on ${HOST}.`);
    expect(text).toMatch(/Urgent · opened Tue 29 Dec, \d\d:\d\d/);
    expect(text).toContain('Nobody has answered yet.');
    expect(
      [...main.querySelectorAll('[data-v2-part]')].map((p) => p.querySelector('dd')!.textContent),
    ).toEqual(Object.values(FIVE_PART));
    expect(html).not.toContain(INCIDENTS_COPY.sample);
    expect(html).not.toContain('example-outfitter.com');
    for (const absent of [
      INCIDENTS_COPY.parts.seen,
      INCIDENTS_COPY.robotsTitle,
      INCIDENTS_COPY.stepsTitle,
    ])
      expect(text).not.toContain(absent);
    expect(main.querySelectorAll('button')).toHaveLength(0);
  });

  it('opens with no five parts, with the empty state', async () => {
    const { main, text } = await drawn(await w.open({ five_part: null }));
    expect(text).toContain(INCIDENTS_COPY.noParts);
    expect(main.querySelectorAll('[data-v2-part], [data-v2-primary]')).toHaveLength(0);
  });

  it('says when it closed and why', async () => {
    const closed_at = '2026-12-29T09:00:00.000Z';
    const recovered = await drawn(await w.open({ closed_at, close_reason: 'recovered' }));
    expect(recovered.text).toContain(`The incident on ${HOST} has recovered.`);
    expect(recovered.text).toMatch(/opened Tue 29 Dec, \d\d:\d\d · closed Tue 29 Dec, \d\d:\d\d/);
    const replaced = await drawn(await w.open({ closed_at, close_reason: 'superseded' }));
    expect(replaced.text).toContain('Another incident took its place.');
    expect(replaced.main.querySelector('[data-v2-primary]')).toBeNull();
  });

  it('draws stored markup as text', async () => {
    const what_changed = '<img src=x onerror=alert(1)>';
    const { main } = await drawn(await w.open({ five_part: { ...FIVE_PART, what_changed } }));
    expect(main.querySelector('img[src="x"]')).toBeNull();
    expect(main.querySelector('#changed dd')!.textContent).toBe(what_changed);
  });

  it('a read that fails is an error, not a sample and not a 404', async () => {
    const id = await w.open();
    h.failOn = 'incidents';
    await expect(layout(id)).rejects.toThrow('the database is away');
    await expect(page(id)).rejects.toThrow('the database is away');
  });
});

describe('who may open it', () => {
  it('an incident that is not the caller’s to open is a 404 in the layout and in the page', async () => {
    const theirs = await w.open({ site_id: w.other.siteId });
    for (const id of [theirs, randomUUID(), 'not-an-id', BOARD_INCIDENT_ID]) await refused(id);

    const mine = await w.open();
    const elsewhere = await w.addSite('docs.lab.crawlmouse.com');
    // Each developer has an account of their own too, and acts in the incident's.
    h.chosen = w.accountId;
    h.userId = (await w.seat('developer', [elsewhere])).userId;
    await refused(mine);
    h.userId = (await w.seat('developer', [w.siteId])).userId;
    await expect(layout(mine)).resolves.toBe('the page');
    expect((await drawn(mine)).text).toContain(HOST);
  });

  it('with seats on two accounts, it opens in the incident’s own account alone', async () => {
    const id = await w.open();
    const both = await w.stranger('theirs.lab.crawlmouse.com');
    await w.rows(
      `insert into public.seats (account_id, user_id, invited_email, role, status, accepted_at,
         client_scope_all) values ($1, $2, 'both@example.test', 'account_manager', 'active', now(), true)`,
      [w.accountId, both.userId],
    );
    h.userId = both.userId;
    h.chosen = both.accountId;
    await refused(id);
    h.chosen = w.accountId;
    await expect(layout(id)).resolves.toBe('the page');
    expect((await drawn(id)).text).toContain(HOST);
  });

  it('signed out, goes to sign in and back to the same link', async () => {
    const id = await w.open();
    h.userId = null;
    // The layout has no `?confirm=` to keep, so it leaves the redirect to the page.
    await expect(layout(id)).resolves.toBe('the page');
    for (const [confirm, query] of [
      [undefined, ''],
      ['acknowledge', '?confirm=acknowledge'],
      ['intended', '?confirm=intended'],
    ] as const)
      await expect(page(id, confirm)).rejects.toMatchObject({
        digest: expect.stringContaining(
          `;/login?next=${encodeURIComponent(`/alerts/${id}${query}`)};`,
        ),
      });
  });
});

describe('the switches', () => {
  it('in preview, only a listed person gets the real page', async () => {
    const id = await w.open();
    vi.stubEnv('V2_INCIDENT_ALERTS', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', randomUUID());
    await expect(layout(id)).resolves.toBe('the page');
    await expect(page(id)).rejects.toMatchObject(NOT_FOUND);
    expect((await drawn(BOARD_INCIDENT_ID)).html).toContain(INCIDENTS_COPY.sample);
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.userId);
    expect((await drawn(id)).text).toContain(HOST);
  });

  it.each(['V2_MONITORING_ENGINE', 'V2_INCIDENT_ALERTS'])(
    'with %s off, the page is the sample and the layout reads nothing',
    async (name) => {
      const id = await w.open();
      vi.stubEnv(name, '');
      await expect(layout(id)).resolves.toBe('the page');
      expect(h.log).toEqual([]);
      await expect(page(id)).rejects.toMatchObject(NOT_FOUND);
      expect(h.log.filter((c) => (c[0] as Call)[1] === 'incidents')).toEqual([]);
      expect((await drawn(BOARD_INCIDENT_ID)).html).toContain(INCIDENTS_COPY.sample);
    },
  );

  it.each(['V2_MONITORING_UI', 'V2_CHECKS_PUBLIC'])(
    'with %s off, it is a 404 before any read',
    async (name) => {
      const id = await w.open();
      vi.stubEnv(name, '');
      await refused(id);
      expect(h.log).toEqual([]);
    },
  );

  it('the page is not marked ready for the mails', () => expect(INCIDENT_PAGE_READY).toBe(false));
});

describe('what one request asks of the database', () => {
  it.each([undefined, 'acknowledge', 'intended'])('?confirm=%s writes nothing', async (confirm) => {
    const id = await w.open();
    const before = await w.incident(id);
    await layout(id);
    const seen = [...h.log];
    await drawn(id, confirm);
    seen.push(...h.log);
    expect(seen.flat().filter((c) => WRITES.includes((c as Call)[0]))).toEqual([]);
    // The functions asked are the two membership reads.
    const asked = seen.flat().flatMap((c) => ((c as Call)[0] === 'rpc' ? [(c as Call)[1]] : []));
    expect([...new Set(asked)].sort()).toEqual(['is_member_for_site', 'member_role']);
    expect(await w.incident(id)).toEqual(before);
  });

  it('counts the calls, and the page reads the incident from the layout’s read', async () => {
    const id = await w.open();
    await layout(id);
    const opening = h.log.length;
    // The same request goes on to the page: nothing is forgotten in between.
    await IncidentPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) });
    const table = (name: string) => h.log.filter((c) => (c[0] as Call)[1] === name).length;
    // Its site, then the row; asked once for the two of them.
    expect(table('incidents')).toBe(2);
    // Opening: 3 for the viewer and 7 for the incident. The page adds the account's 21.
    expect({ opening, whole: h.log.length }).toEqual({ opening: 10, whole: 31 });
  });
});
