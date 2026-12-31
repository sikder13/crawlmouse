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
import { newRequest } from '../../../__tests__/helpers/request-cache';

const h = vi.hoisted(() => ({
  db: null as unknown,
  userId: null as string | null,
  chosen: null as string | null,
  log: [] as unknown[][],
  failOn: null as string | null,
  refresh: vi.fn(),
}));

// `redirect` and `notFound` are Next's own; the router is the one part a server render has none of.
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: h.refresh }),
}));

vi.mock('react', async (original) =>
  (await import('../../../__tests__/helpers/request-cache')).withRequestCache(await original()),
);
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

import { act } from 'react';
import type { Root } from 'react-dom/client';
import { POST } from '@/app/api/incidents/[id]/state/route';
import { CONFIRM_COPY } from '@/components/v2/screens/alerts/incident-confirm';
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
  newRequest();
  h.log.length = 0;
};
const layout = (id: string) => {
  request();
  return IncidentLayout({ children: 'the page', params: Promise.resolve({ id }) });
};
type Confirm = string | string[];
const page = (id: string, confirm?: Confirm) => {
  request();
  return IncidentPage({
    params: Promise.resolve({ id }),
    searchParams: Promise.resolve(confirm === undefined ? {} : { confirm }),
  }) as Promise<ReactElement>;
};
const drawn = async (id: string, confirm?: Confirm) => {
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
    expect(text).toMatch(/Urgent · opened Tue 29 Dec, \d\d:\d\d [A-Z]/);
    expect(text).toContain('Nobody has answered yet.');
    expect(
      [...main.querySelectorAll('[data-v2-part]')].map((p) => p.querySelector('dd')!.textContent),
    ).toEqual(Object.values(FIVE_PART));
    expect(html).not.toContain(INCIDENTS_COPY.sample);
    expect(html).not.toContain('example-outfitter.com');
    for (const absent of [INCIDENTS_COPY.parts.seen, INCIDENTS_COPY.robotsTitle])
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
    expect(recovered.text).toMatch(
      /opened Tue 29 Dec, \d\d:\d\d \S+ · closed Tue 29 Dec, \d\d:\d\d [A-Z]/,
    );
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

/** Stores a message about an incident, as the delivery would; the world's own site by default. */
let sent = 0;
const HASH = 'ab12'.repeat(16);
const tell = async (incident_id: string, fields: Record<string, unknown> = {}) => {
  const { error } = await w.sb.from('incident_deliveries').insert({
    incident_id,
    site_id: w.siteId,
    account_id: w.accountId,
    idempotency_key: `opened:key-not-shown:${++sent}`,
    message_kind: 'opened',
    level: 'urgent',
    channel: 'email',
    destination_hash: HASH,
    destination_label: 'o…@example.test',
    status: 'pending',
    created_at: '2026-12-29T08:01:00.000Z',
    ...fields,
  });
  if (error) throw new Error(error.message);
};
/** The rows of "Who was told, and when", each cell without its column's phone label. */
const steps = (main: Element) =>
  [...main.querySelectorAll('tbody tr')].map((r) =>
    [...r.querySelectorAll('td, th')].map((c) => {
      const cell = c.cloneNode(true) as Element;
      cell.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
      return cell.textContent!.trim();
    }),
  );
const historyReads = () =>
  h.log.filter((request) => (request[0] as Call)[1] === 'incident_deliveries') as Call[][];

describe('who was told, and when', () => {
  const zoned = async (timezone: string) =>
    w.rows(`update public.accounts set timezone = $2 where id = $1`, [w.accountId, timezone]);
  beforeEach(() => zoned('UTC'));
  const H = INCIDENTS_COPY.history;

  it('lists its messages, each as it went, among its own times, oldest first', async () => {
    const id = await w.open({
      acknowledged_at: '2026-12-29T08:30:00.000Z',
      acknowledged_by: w.seatId,
      closed_at: '2026-12-29T09:00:00.000Z',
      close_reason: 'recovered',
    });
    await tell(id, { message_kind: 'recovered', created_at: '2026-12-29T09:01:00.000Z' });
    await tell(id, { status: 'sent', sent_at: '2026-12-29T08:02:00.000Z' });
    await tell(id, {
      channel: 'slack',
      destination_label: '#alerts',
      status: 'failed',
      reason: 'slack_404',
      created_at: '2026-12-29T08:03:00.000Z',
    });
    await tell(id, {
      destination_label: 'm…@example.test',
      status: 'failed',
      reason: 'bounced',
      created_at: '2026-12-29T08:04:00.000Z',
    });
    await tell(id, {
      channel: 'webhook',
      destination_label: null,
      status: 'suppressed',
      reason: 'daily_cap',
      created_at: '2026-12-29T08:05:00.000Z',
    });
    const { main, text } = await drawn(id);
    expect(steps(main)).toEqual([
      ['Tue 29 Dec, 08:00 UTC', H.opened, H.notAMessage, 'Warning: Opened'],
      ['Tue 29 Dec, 08:02 UTC', H.messages.opened, 'o…@example.test, by email', 'OK: Sent'],
      ['Tue 29 Dec, 08:03 UTC', H.messages.opened, '#alerts, by Slack', 'Problem: Failed'],
      ['Tue 29 Dec, 08:04 UTC', H.messages.opened, 'm…@example.test, by email', 'Problem: Bounced'],
      ['Tue 29 Dec, 08:05 UTC', H.messages.opened, 'A webhook', 'Warning: Not sent'],
      ['Tue 29 Dec, 08:30 UTC', H.acknowledged, H.notAMessage, 'OK: Acknowledged'],
      ['Tue 29 Dec, 09:00 UTC', H.closed, H.notAMessage, 'OK: Recovered'],
      [
        'Tue 29 Dec, 09:01 UTC',
        H.messages.recovered,
        'o…@example.test, by email',
        'Unverified: Waiting',
      ],
    ]);
    expect(text).not.toMatch(/deliver(ed|y)/i);
  });

  it('gives the times in the account’s time zone', async () => {
    const id = await w.open();
    await zoned('Asia/Tokyo');
    expect(steps((await drawn(id)).main)[0]![0]).toBe('Tue 29 Dec, 17:00 GMT+9');
  });

  it('marked as intended, it says so and that it closed, and names nobody', async () => {
    const at = '2026-12-29T09:00:00.000Z';
    const id = await w.open({
      accepted_at: at,
      accepted_by: w.seatId,
      closed_at: at,
      close_reason: 'accepted',
    });
    expect(steps((await drawn(id)).main).map((r) => r[1])).toEqual([
      H.opened,
      H.accepted,
      H.closed,
    ]);
  });

  it('with no message stored, lists its own times alone', async () => {
    const { main, text } = await drawn(await w.open());
    expect(steps(main).map((r) => r[1])).toEqual([H.opened]);
    expect(text).not.toContain(H.unread);
  });

  it('shows no message of another incident, site or account', async () => {
    const id = await w.open();
    const beside = await w.open();
    await tell(beside, { destination_label: 'beside' });
    const elsewhere = await w.addSite('blog.lab.crawlmouse.com');
    // Stored under this incident by mistake: the site and the account are asked for too.
    await tell(id, { site_id: elsewhere, destination_label: 'elsewhere' });
    await tell(id, {
      site_id: w.other.siteId,
      account_id: w.other.accountId,
      destination_label: 'theirs',
    });
    await tell(id, { destination_label: 'mine' });
    const { main } = await drawn(id);
    expect(steps(main).map((r) => r[2])).toEqual([H.notAMessage, 'mine, by email']);

    const theirs = await w.open({ site_id: w.other.siteId });
    await expect(page(theirs)).rejects.toMatchObject(NOT_FOUND);
    expect(historyReads()).toEqual([]);
  });

  it('asks once, as the caller, for granted columns alone, and shows no hash or key', async () => {
    const id = await w.open();
    await tell(id);
    const { html } = await drawn(id);
    expect(historyReads()).toEqual([
      [
        ['from', 'incident_deliveries'],
        [
          'select',
          'id, message_kind, channel, destination_label, status, reason, created_at, sent_at',
        ],
        ['eq', 'incident_id', id],
        ['eq', 'site_id', w.siteId],
        ['eq', 'account_id', w.accountId],
        ['order', 'created_at', { ascending: false }],
        ['order', 'id', { ascending: false }],
        ['limit', 101],
      ],
    ]);
    expect(html).not.toContain(HASH);
    expect(html).not.toContain('key-not-shown');
  });

  it('lists the newest 100 messages, and says when older ones are left out', async () => {
    const id = await w.open();
    const many = (n: number) =>
      w.rows(
        `insert into public.incident_deliveries (incident_id, site_id, account_id, idempotency_key,
           message_kind, level, channel, destination_hash, destination_label, status, created_at)
         select $1::uuid, $2::uuid, $3::uuid, 'many:' || g, 'opened', 'urgent', 'email', $4::text,
                'n' || g, 'pending', timestamptz '2026-12-29T08:01:00Z' + g * interval '1 second'
           from generate_series($5::int, $6::int) g`,
        [id, w.siteId, w.accountId, HASH, n, n === 1 ? 100 : n],
      );
    await many(1);
    const whole = await drawn(id);
    expect(steps(whole.main)).toHaveLength(101);
    expect(whole.text).not.toContain(H.newest(100));
    await many(101);
    const cut = await drawn(id);
    const to = steps(cut.main).map((r) => r[2]);
    expect(to).toHaveLength(101);
    expect(to[1]).toBe('n2, by email');
    expect(to.at(-1)).toBe('n101, by email');
    expect(cut.text).toContain(H.newest(100));
  });

  it('a read that fails says so, and keeps the rest of the page', async () => {
    const id = await w.open();
    await tell(id);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    h.failOn = 'incident_deliveries';
    const { main, text } = await drawn(id);
    expect(text).toContain(H.unread);
    expect(steps(main).map((r) => r[1])).toEqual([H.opened]);
    expect(text).toContain(FIVE_PART.what_changed);
    expect(asks(main).links).toHaveLength(2);
    expect(logged).toHaveBeenCalledWith('[incident-history] read failed', { code: 'Error' });
    logged.mockRestore();
  });

  it('draws a label’s markup as text', async () => {
    const id = await w.open();
    const label = '<img src=y onerror=alert(1)>';
    await tell(id, { destination_label: label });
    const { main } = await drawn(id);
    expect(main.querySelector('img[src="y"]')).toBeNull();
    expect(steps(main)[1]![2]).toBe(`${label}, by email`);
  });
});

/** The page's links to its confirmations, and the confirmation it shows. */
const asks = (main: Element) => ({
  links: [...main.querySelectorAll('a[href*="confirm"]')].map((a) => [
    a.textContent,
    a.getAttribute('href'),
  ]),
  titles: [CONFIRM_COPY.acknowledge.title, CONFIRM_COPY.accept.title].filter((t) =>
    main.textContent!.includes(t),
  ),
  buttons: [...main.querySelectorAll('button')].map((b) => b.textContent),
});
const NOTHING_ASKED = { links: [], titles: [], buttons: [] };
const updates = () => h.log.filter((request) => request.some((c) => (c as Call)[0] === 'update'));

describe('answering it', () => {
  const at = '2026-12-29T09:00:00.000Z';
  const onIt = (id: string) => ['I’m on it', `/alerts/${id}?confirm=acknowledge`];
  const intended = (id: string) => ['This is intended', `/alerts/${id}?confirm=intended`];

  it('with no confirmation link, links to both, and to the one left once acknowledged', async () => {
    const id = await w.open();
    expect(asks((await drawn(id)).main)).toEqual({
      ...NOTHING_ASKED,
      links: [onIt(id), intended(id)],
    });
    const taken = await w.open({ acknowledged_at: at, acknowledged_by: w.seatId });
    expect(asks((await drawn(taken)).main)).toEqual({ ...NOTHING_ASKED, links: [intended(taken)] });
  });

  it.each([
    ['acknowledge', CONFIRM_COPY.acknowledge],
    ['intended', CONFIRM_COPY.accept],
  ])('?confirm=%s shows its confirmation alone, beside the one orange element', async (word, c) => {
    const { main } = await drawn(await w.open(), word);
    expect(asks(main)).toEqual({ links: [], titles: [c.title], buttons: [c.button] });
    expect(main.querySelectorAll('[data-v2-primary]')).toHaveLength(1);
  });

  it('acknowledged, it does not ask for that again, and still asks whether it is intended', async () => {
    const id = await w.open({ acknowledged_at: at, acknowledged_by: w.seatId });
    expect(asks((await drawn(id, 'acknowledge')).main)).toEqual({
      ...NOTHING_ASKED,
      links: [intended(id)],
    });
    expect(asks((await drawn(id, 'intended')).main).titles).toEqual([CONFIRM_COPY.accept.title]);
  });

  it.each(['recovered', 'accepted', 'superseded'])('closed as %s, it asks nothing', async (why) => {
    const id = await w.open({ closed_at: at, close_reason: why });
    for (const confirm of [undefined, 'acknowledge', 'intended'])
      expect(asks((await drawn(id, confirm)).main), String(confirm)).toEqual(NOTHING_ASKED);
  });

  it('any other or repeated value shows no confirmation and writes nothing', async () => {
    const id = await w.open();
    const before = await w.incident(id);
    for (const confirm of [
      '',
      'accept',
      'Acknowledge',
      'toString',
      ['acknowledge'],
      ['acknowledge', 'intended'],
    ]) {
      const { main } = await drawn(id, confirm);
      expect(asks(main), JSON.stringify(confirm)).toEqual({
        ...NOTHING_ASKED,
        links: [onIt(id), intended(id)],
      });
      expect(h.log.flat().filter((c) => WRITES.includes((c as Call)[0]))).toEqual([]);
    }
    expect(await w.incident(id)).toEqual(before);
  });

  it('a link to a confirmation does not open another account’s incident', async () => {
    const theirs = await w.open({ site_id: w.other.siteId });
    for (const confirm of ['acknowledge', 'intended'])
      await expect(page(theirs, confirm)).rejects.toMatchObject(NOT_FOUND);
  });

  describe('in a browser', () => {
    const ORIGIN = 'https://crawlmouse.com';
    const posts: { path: string; body: unknown }[] = [];
    let root: Root | null = null;
    let host: HTMLElement;

    beforeEach(() => {
      const { window } = new JSDOM('<div></div>', { url: ORIGIN, pretendToBeVisual: true });
      vi.stubGlobal('window', window);
      vi.stubGlobal('document', window.document);
      // The table of who was told scrolls in its own frame, which measures on an animation frame.
      vi.stubGlobal('requestAnimationFrame', window.requestAnimationFrame);
      vi.stubGlobal('cancelAnimationFrame', window.cancelAnimationFrame);
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      host = window.document.querySelector('div')!;
      posts.length = 0;
      h.refresh.mockReset();
      // The browser's request, answered by the route as it ships.
      vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
        posts.push({ path, body: JSON.parse(String(init.body)) });
        const id = /^\/api\/incidents\/([^/]+)\/state$/.exec(path)![1]!;
        return POST(new Request(ORIGIN + path, init), { params: Promise.resolve({ id }) });
      });
    });
    afterEach(async () => {
      await act(async () => root?.unmount());
      root = null;
      vi.unstubAllGlobals();
    });

    it.each([
      ['acknowledge', 'acknowledge', { acknowledged: true, close_reason: null }],
      ['intended', 'accept', { acknowledged: false, close_reason: 'accepted' }],
    ] as const)(
      '?confirm=%s: opened, nothing is sent; pressed, it is saved once',
      async (word, action, after) => {
        const id = await w.open();
        const before = await w.incident(id);
        const screen = await page(id, word);
        const { createRoot } = await import('react-dom/client');
        root = createRoot(host);
        // Drawn with its effects run, as a browser does.
        await act(async () => root!.render(screen));
        const button = host.querySelector('main')!.querySelector('button')!;
        expect(button.textContent).toBe(CONFIRM_COPY[action].button);
        expect(posts).toEqual([]);
        expect(updates()).toEqual([]);
        expect(await w.incident(id)).toEqual(before);

        await act(async () => button.click());
        await vi.waitFor(() =>
          act(async () => expect(host.textContent).toContain(CONFIRM_COPY[action].done)),
        );
        expect(posts).toEqual([{ path: `/api/incidents/${id}/state`, body: { action } }]);
        expect(updates()).toHaveLength(1);
        const saved = await w.incident(id);
        expect({
          acknowledged: saved.acknowledged_by === w.seatId,
          close_reason: saved.close_reason,
        }).toEqual(after);

        // The same link again asks nothing, and changes nothing.
        const { main } = await drawn(id, word);
        expect(asks(main).titles).toEqual([]);
        expect(await w.incident(id)).toEqual(saved);
      },
    );

    // Issue #783. The router's refresh is the page read again and drawn over the one on screen.
    it.each([
      ['pressed first', false, CONFIRM_COPY.acknowledge.done],
      ['already saved by someone else', true, CONFIRM_COPY.already],
    ])('I’m on it, %s: the header says so with no reload', async (_, taken, words) => {
      const id = await w.open();
      const { createRoot } = await import('react-dom/client');
      root = createRoot(host);
      let refreshed: Promise<void> | null = null;
      h.refresh.mockImplementation(() => {
        refreshed = page(id, 'acknowledge').then((screen) => root!.render(screen));
      });
      const first = await page(id, 'acknowledge');
      await act(async () => root!.render(first));
      expect(host.textContent).toContain(INCIDENTS_COPY.unansweredYet);
      if (taken)
        await w.rows(
          `update public.incidents set acknowledged_at = now(), acknowledged_by = $2 where id = $1`,
          [id, w.seatId],
        );

      await act(async () => host.querySelector('main')!.querySelector('button')!.click());
      await vi.waitFor(() => act(async () => expect(refreshed).not.toBeNull()));
      await act(async () => refreshed!);

      expect(host.textContent).toMatch(
        /Someone has been on it since \w{3} \d+ \w{3}, \d\d:\d\d \S+\./,
      );
      expect(host.textContent).not.toContain(INCIDENTS_COPY.unansweredYet);
      const status = host.querySelector('main [role="status"]')!;
      expect(status.textContent).toBe(words);
      expect(host.ownerDocument.activeElement).toBe(status);
      // What a reload would offer: the one answer left.
      expect(asks(host.querySelector('main')!)).toMatchObject({
        links: [intended(id)],
        buttons: [],
      });
      expect(h.refresh).toHaveBeenCalledTimes(1);
      expect(posts).toHaveLength(1);
    });

    it('a refused answer refreshes nothing, and the header stays as it was', async () => {
      const id = await w.open();
      const screen = await page(id, 'acknowledge');
      const { createRoot } = await import('react-dom/client');
      root = createRoot(host);
      await act(async () => root!.render(screen));
      h.userId = null;
      await act(async () => host.querySelector('main')!.querySelector('button')!.click());
      await vi.waitFor(() =>
        act(async () => expect(host.textContent).toContain(CONFIRM_COPY.signedOut)),
      );
      expect(host.textContent).toContain(INCIDENTS_COPY.unansweredYet);
      expect(host.textContent).not.toContain(CONFIRM_COPY.acknowledge.done);
      expect(h.refresh).not.toHaveBeenCalled();
      expect(posts).toHaveLength(1);
    });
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
    // Acting in the other one, they are sent to switch (issue #803; `workspace/route.db.test.tsx`).
    await expect(layout(id)).resolves.toBe('the page');
    for (const [confirm, query] of [
      [undefined, ''],
      ['acknowledge', '?confirm=acknowledge'],
      ['intended', '?confirm=intended'],
    ] as const)
      await expect(page(id, confirm)).rejects.toMatchObject({
        digest: expect.stringContaining(`;/alerts/${id}/workspace${query};`),
      });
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

  it('V2_MONITORING_UI at preview serves the page and its layout to a listed user alone', async () => {
    const id = await w.open();
    const mine = w.userId;
    vi.stubEnv('V2_MONITORING_UI', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', `${randomUUID()}, ${mine}`);
    await expect(layout(id)).resolves.toBe('the page');
    expect((await drawn(id)).text).toContain(HOST);

    // Another member of the same account, who may open the incident once the switch is on for them.
    h.chosen = w.accountId;
    const colleague = (await w.seat('developer', [w.siteId])).userId;
    for (const userId of [colleague, null]) {
      h.userId = userId;
      await refused(id);
      expect(h.log).toEqual([]);
    }
    vi.stubEnv('V2_MONITORING_UI', '1');
    h.userId = colleague;
    expect((await drawn(id)).text).toContain(HOST);

    // Being listed opens no incident of another account.
    vi.stubEnv('V2_MONITORING_UI', 'preview');
    h.userId = mine;
    h.chosen = null;
    await refused(await w.open({ site_id: w.other.siteId }));
    // With nobody listed, it is on for nobody.
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', '');
    await refused(id);
  });

  it.each(['V2_MONITORING_ENGINE', 'V2_INCIDENT_ALERTS'])(
    'with %s off, the page is the sample and the layout reads nothing',
    async (name) => {
      const id = await w.open();
      vi.stubEnv(name, '');
      await expect(layout(id)).resolves.toBe('the page');
      expect(h.log).toEqual([]);
      await expect(page(id)).rejects.toMatchObject(NOT_FOUND);
      expect(h.log.filter((c) => /^incident/.test(String((c[0] as Call)[1])))).toEqual([]);
      const sample = (await drawn(BOARD_INCIDENT_ID)).html;
      expect(sample).toContain(INCIDENTS_COPY.sample);
      // A confirmation link changes nothing of the sample, which has no link of its own.
      expect(sample).not.toContain('confirm=');
      expect((await drawn(BOARD_INCIDENT_ID, 'acknowledge')).html).toBe(sample);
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

  it('the page is marked ready for the mails', () => expect(INCIDENT_PAGE_READY).toBe(true));
});

describe('what one request asks of the database', () => {
  it.each([undefined, 'acknowledge', 'intended'])('?confirm=%s writes nothing', async (confirm) => {
    const id = await w.open();
    await tell(id);
    const messages = () => w.rows(`select * from public.incident_deliveries order by id`, []);
    const told = await messages();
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
    expect(await messages()).toEqual(told);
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
    expect(table('incident_deliveries')).toBe(1);
    // Opening: 2 for the viewer and 7 for the incident. The page adds the account's 20, and the
    // incident's messages.
    expect({ opening, whole: h.log.length }).toEqual({ opening: 9, whole: 30 });
  });
});
