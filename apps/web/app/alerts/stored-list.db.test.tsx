/**
 * /alerts with the incident switches on (issue #740), over PGlite with every migration applied: the page
 * as it ships, the session client as the caller so row security and the column grants decide, and every
 * request logged with who sent it. Each link is opened with the incident page as it ships.
 */
import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Call } from '../../__tests__/helpers/postgrest-pglite';

const h = vi.hoisted(() => ({
  db: null as unknown,
  rows: null as ((sql: string) => Promise<unknown>) | null,
  userId: null as string | null,
  chosen: null as string | null,
  session: [] as unknown[][],
  admin: [] as unknown[][],
  failOn: null as string | null,
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'cm_account' && h.chosen !== null ? { name, value: h.chosen } : undefined,
  }),
}));
vi.mock('@/lib/supabase/server', async () => {
  const { postgrestOver } = await import('../../__tests__/helpers/postgrest-pglite');
  const before = async (request: readonly Call[]) => {
    if (h.failOn !== null && request[0]?.[1] === h.failOn) throw new Error('the database is away');
  };
  return {
    supabaseServer: async () => ({
      ...postgrestOver(h.db as never, {
        log: h.session as Call[][],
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
  const { postgrestOver } = await import('../../__tests__/helpers/postgrest-pglite');
  return { supabaseAdmin: () => postgrestOver(h.db as never, { log: h.admin as Call[][] }) };
});

import { BOARD_RECORDS } from '@/lib/fixtures/v2/monitoring-board';
import { INCIDENTS_COPY as COPY } from '@/lib/v2/copy/incidents';
import { LIST_MAX, MESSAGES_MAX, SITES_MAX } from '@/lib/v2/monitor/incident-list';
import {
  FIVE_PART,
  incidentsWorld,
  type IncidentsWorld,
} from '@/lib/v2/monitor/test-support/incidents-world';
import IncidentPage from './[id]/page';
import AlertsPage from './(list)/page';

const HOST = 'shop.lab.crawlmouse.com';
const NOW = new Date('2026-12-30T12:00:00.000Z');
const HASH = 'ab12'.repeat(16);
const WRITES = ['insert', 'update', 'upsert', 'delete'];
const S = COPY.storedList;

let w: IncidentsWorld;
/**
 * Makes accounts on 1 December, then puts the clock at NOW. It stands still while they are made, so
 * the plan each moved to is dated a day after the state it signed up in.
 */
const madeEarlier = async <T,>(make: () => Promise<T>): Promise<T> => {
  vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
  const made = await make();
  await h.rows!(
    `update public.accounts
        set state_history = jsonb_set(state_history, '{1,since}', '"2026-12-02T00:00:00Z"')
      where jsonb_array_length(state_history) = 2`,
  );
  vi.setSystemTime(NOW);
  return made;
};
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  w = await madeEarlier(async () => {
    const made = await incidentsWorld();
    h.db = made.db;
    h.rows = (sql) => made.rows(sql, []);
    return made;
  });
  await w.rows(`update public.accounts set timezone = 'UTC' where id = $1`, [w.accountId]);
}, 300_000);
afterAll(async () => {
  vi.useRealTimers();
  await w?.db.close();
});

beforeEach(async () => {
  await w.reset();
  // The reset takes the added sites away: a seat scoped to one of them would be scoped to none.
  await w.rows(`update public.seats set client_scope_all = true where not client_scope_all`, []);
  h.userId = w.userId;
  h.chosen = null;
  h.failOn = null;
  for (const name of [
    'V2_CHECKS_PUBLIC',
    'V2_MONITORING_UI',
    'V2_MONITORING_ENGINE',
    'V2_INCIDENT_ALERTS',
  ])
    vi.stubEnv(name, '1');
});
afterEach(() => vi.unstubAllEnvs());

const page = (tab?: string) => {
  h.session.length = 0;
  h.admin.length = 0;
  return AlertsPage({
    searchParams: Promise.resolve(tab === undefined ? {} : { tab }),
  }) as Promise<ReactElement>;
};
const drawn = async (tab?: string) => {
  const html = renderToStaticMarkup(await page(tab));
  const document = new JSDOM(`<body>${html}</body>`).window.document;
  const main = document.querySelector('main')!;
  return { html, document, main, text: main.textContent!.replace(/\s+/g, ' ') };
};
/** The rows, each cell as it is heard: without its column's phone label. */
const rows = (main: Element) =>
  [...main.querySelectorAll('tbody tr')].map((r) =>
    [...r.querySelectorAll('td, th')].map((c) => {
      const cell = c.cloneNode(true) as Element;
      cell.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
      return cell.textContent!.replace(/\s+/g, ' ').trim();
    }),
  );
const links = (main: Element) =>
  [...main.querySelectorAll('tbody a')].map((a) => a.getAttribute('href')!);
const idsOf = (main: Element) => links(main).map((href) => href.replace('/alerts/', ''));

let sent = 0;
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
/** Many incidents at once, a minute apart, the last the newest. */
const many = (n: number, closed = false) =>
  w.rows(
    `insert into public.incidents (site_id, cause_key, level, opened_at, last_seen_at, closed_at, close_reason)
     select $1::uuid, 'many:' || g, 'for_the_record', t, t,
            case when $3::boolean then t end, case when $3::boolean then 'recovered' end
       from (select g, timestamptz '2026-12-20T00:00:00Z' + g * interval '1 minute' as t
               from generate_series(1, $2::int) g) x`,
    [w.siteId, n, closed],
  );

describe('on Free', () => {
  const TITLE = 'Incident alerts are on Pro.';
  const free = () => madeEarlier(() => w.tier('free'));
  afterAll(async () => {
    await madeEarlier(() => w.tier('pro'));
  });
  const actions = (main: Element) =>
    [...main.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]);

  it.each([undefined, 'rules', 'sent'])(
    '?tab=%s says what Pro sends, with one orange action, and no tab, table or stored incident',
    async (tab) => {
      await w.open();
      await free();
      const { main, text, document } = await drawn(tab);
      expect(main.querySelector('h1')!.textContent).toBe(TITLE);
      expect(text).toContain(
        'Pro watches your site every day and reads robots.txt every hour. When a crawler loses access you get one message with what changed, where, the likely cause and one next step.',
      );
      expect(main.querySelector('table, nav')).toBeNull();
      expect(text).not.toMatch(/No incident is open|Sent log|GPTBot/);
      // The account has been on Pro, but has had no trial.
      expect(actions(main)).toEqual([
        ['Start 14 days of Pro', '/settings/plan'],
        ['Compare plans', '/pricing'],
      ]);
      expect(document.querySelectorAll('[data-v2-primary]')).toHaveLength(1);
      // The menu's count of sites is still read; no incident, message or rule is.
      expect(text).not.toContain('Sample data');
      const tables = [...h.session, ...h.admin].map((r) => String((r as Call[])[0]![1]));
      expect(tables.filter((t) => /incident|alert|change|check/.test(t))).toEqual([]);
      expect(tables).toContain('sites');
    },
  );

  it('with incident alerts off, is the page as it was', async () => {
    await free();
    vi.stubEnv('V2_INCIDENT_ALERTS', '');
    const { text } = await drawn();
    expect(text).toContain(COPY.sample);
    expect(text).not.toContain(TITLE);
  });
});

describe('the stored incidents', () => {
  it('are the owner’s rows, each with its own link, and every link opens that incident', async () => {
    const at = '2026-12-29T09:00:00.000Z';
    const blog = await w.addSite('blog.lab.crawlmouse.com');
    const urgent = await w.open();
    const taken = await w.open({
      site_id: blog,
      level: 'worth_knowing',
      opened_at: '2026-12-28T08:00:00.000Z',
      five_part: { ...FIVE_PART, what_changed: 'The pricing page lost its text.' },
      acknowledged_at: at,
      acknowledged_by: w.seatId,
    });
    const recovered = await w.open({
      opened_at: '2026-12-27T08:00:00.000Z',
      closed_at: '2026-12-27T10:20:00.000Z',
      close_reason: 'recovered',
    });
    const intended = await w.open({
      opened_at: '2026-12-26T08:00:00.000Z',
      level: 'for_the_record',
      five_part: null,
      accepted_at: at,
      accepted_by: w.seatId,
      closed_at: at,
      close_reason: 'accepted',
    });
    await tell(urgent, { status: 'sent', sent_at: '2026-12-29T08:02:00.000Z' });
    await tell(urgent, {
      channel: 'slack',
      destination_label: '#alerts',
      status: 'failed',
      reason: 'slack_404',
    });

    const { main, text } = await drawn();
    const open = (host: string, what: string) =>
      `${host}${what}${COPY.openIncident}: ${host}, ${what}`;
    const changed = FIVE_PART.what_changed;
    expect(rows(main)).toEqual([
      [
        'Tue 29 Dec, 08:00 UTC',
        'Problem: Urgent',
        open(HOST, changed),
        `Warning: Open${COPY.unanswered}`,
        'Sent: o…@example.test, by email. Failed: #alerts, by Slack.',
        '1 day',
      ],
      [
        'Mon 28 Dec, 08:00 UTC',
        'Warning: Worth knowing',
        open('blog.lab.crawlmouse.com', 'The pricing page lost its text.'),
        'Warning: OpenSomeone is on it since Tue 29 Dec, 09:00 UTC',
        COPY.nobodyYet,
        '2 days',
      ],
      [
        'Sun 27 Dec, 08:00 UTC',
        'Problem: Urgent',
        open(HOST, changed),
        'OK: RecoveredProven Sun 27 Dec, 10:20 UTC',
        COPY.nobody,
        '2 h 20 min',
      ],
      [
        'Sat 26 Dec, 08:00 UTC',
        'For the record',
        open(HOST, COPY.noParts),
        'ClosedIntended',
        COPY.nobody,
        '3 days',
      ],
    ]);
    expect(main.querySelector('h1')!.textContent).toBe(
      '2 incidents are open. The urgent one has had no answer for 1 day.',
    );
    expect(text).toContain(`${HOST}: ${changed}`);
    expect(idsOf(main)).toEqual([urgent, taken, recovered, intended]);
    for (const [i, id] of idsOf(main).entries()) {
      const opened = renderToStaticMarkup(
        (await IncidentPage({ params: Promise.resolve({ id }) })) as ReactElement,
      );
      expect(opened).toContain(i === 1 ? 'blog.lab.crawlmouse.com' : HOST);
      expect(opened).not.toContain(COPY.sample);
    }
  });

  it('names the account’s time zone with each time', async () => {
    await w.rows(`update public.accounts set timezone = 'America/New_York' where id = $1`, [
      w.accountId,
    ]);
    try {
      await w.open({ closed_at: '2026-12-29T09:00:00.000Z', close_reason: 'recovered' });
      const [opened, , , state] = rows((await drawn()).main)[0]!;
      expect(opened).toBe('Tue 29 Dec, 03:00 EST');
      expect(state).toBe('OK: RecoveredProven Tue 29 Dec, 04:00 EST');
    } finally {
      await w.rows(`update public.accounts set timezone = 'UTC' where id = $1`, [w.accountId]);
    }
  });

  it('draws nothing of the sample: no notice, no control that saves nothing', async () => {
    const id = await w.open();
    const { html, main, document } = await drawn();
    for (const absent of [COPY.sample, COPY.sendTest, COPY.onItSaid, 'Maya', 'alerts by'])
      expect(html).not.toContain(absent);
    for (const i of BOARD_RECORDS.incidents) {
      expect(html).not.toContain(i.host);
      expect(html).not.toContain(i.what);
    }
    expect(main.querySelectorAll('button')).toHaveLength(0);
    expect([...document.querySelectorAll('button')].map((b) => b.textContent)).not.toContain(
      COPY.onIt,
    );
    const primary = [...main.querySelectorAll('[data-v2-primary]')];
    expect(primary.map((a) => a.getAttribute('href'))).toEqual([`/alerts/${id}`]);
    // "I'm on it" is a link to the incident's own confirmation.
    const answers = [...main.querySelectorAll('a')].filter((a) => a.textContent === COPY.onIt);
    expect(answers.map((a) => a.getAttribute('href'))).toEqual([
      `/alerts/${id}?confirm=acknowledge`,
    ]);
  });

  it('draws stored markup as text', async () => {
    const what_changed = '<img src=x onerror=alert(1)>';
    const id = await w.open({ five_part: { ...FIVE_PART, what_changed } });
    await tell(id, { destination_label: '<img src=y>' });
    const { main, text } = await drawn();
    expect(main.querySelector('img')).toBeNull();
    expect(text).toContain(what_changed);
    expect(text).toContain('<img src=y>, by email');
  });

  it('with none, says so in the empty state', async () => {
    const { main, html } = await drawn();
    expect(main.querySelector('table')).toBeNull();
    expect(html).toContain(COPY.listEmpty(90));
    expect(main.querySelector('h1')!.textContent).toBe(COPY.noneOpen);
    expect(html).not.toContain(COPY.sample);
    expect(main.querySelector('[data-v2-primary]')).toBeNull();
  });

  it.each(['sites', 'incidents', 'incident_deliveries'])(
    'a read of %s that fails is an error, not an empty list and not a sample',
    async (table) => {
      await w.open();
      h.failOn = table;
      await expect(page()).rejects.toThrow('the database is away');
    },
  );

  it('the menu’s Alerts entry shows no count', async () => {
    await w.open();
    const { document } = await drawn();
    const entries = [...document.querySelectorAll('nav a[href="/alerts"]')].filter((a) =>
      a.textContent!.startsWith('Alerts'),
    );
    expect(entries.length).toBeGreaterThan(0);
    for (const a of entries) expect(a.textContent).toBe('Alerts');
  });
});

describe('whose incidents', () => {
  it('leaves out another account’s, a removed site’s and one outside the seat', async () => {
    const mine = await w.open();
    const docs = await w.addSite('docs.lab.crawlmouse.com');
    const elsewhere = await w.open({ site_id: docs });
    const gone = await w.addSite('gone.lab.crawlmouse.com');
    await w.open({ site_id: gone });
    await w.rows(`update public.sites set removed_at = now() where id = $1`, [gone]);
    await w.open({ site_id: w.other.siteId });
    expect(new Set(idsOf((await drawn()).main))).toEqual(new Set([mine, elsewhere]));

    h.chosen = w.accountId;
    h.userId = (await w.seat('developer', [docs])).userId;
    const scoped = await drawn();
    expect(idsOf(scoped.main)).toEqual([elsewhere]);
    expect(scoped.html).not.toContain(HOST);
    const opened = await IncidentPage({ params: Promise.resolve({ id: elsewhere }) });
    expect(renderToStaticMarkup(opened as ReactElement)).toContain('docs.lab.crawlmouse.com');
  });

  it('with seats on two accounts, lists the one acted in', async () => {
    const mine = await w.open();
    const both = await madeEarlier(() => w.stranger('theirs.lab.crawlmouse.com'));
    const theirs = await w.open({ site_id: both.siteId });
    await w.rows(
      `insert into public.seats (account_id, user_id, invited_email, role, status, accepted_at,
         client_scope_all) values ($1, $2, 'both@example.test', 'account_manager', 'active', now(), true)`,
      [w.accountId, both.userId],
    );
    h.userId = both.userId;
    h.chosen = both.accountId;
    expect(idsOf((await drawn()).main)).toEqual([theirs]);
    h.chosen = w.accountId;
    expect(idsOf((await drawn()).main)).toEqual([mine]);
  });

  it('shows no message stored under an incident for another site or account', async () => {
    const id = await w.open();
    const blog = await w.addSite('blog.lab.crawlmouse.com');
    await tell(id, { site_id: blog, destination_label: 'elsewhere' });
    await tell(id, {
      site_id: w.other.siteId,
      account_id: w.other.accountId,
      destination_label: 'theirs',
    });
    await tell(id, { destination_label: 'mine' });
    expect(rows((await drawn()).main)[0]![4]).toBe('Waiting: mine, by email.');
  });
});

describe('how far back, and how many', () => {
  it('lists an open one however old, and closed ones for 90 days of the account’s calendar', async () => {
    const old = '2026-01-05T08:00:00.000Z';
    const closed = (closed_at: string) =>
      w.open({ opened_at: old, last_seen_at: old, closed_at, close_reason: 'recovered' });
    const open = await w.open({ opened_at: old, last_seen_at: old });
    // 90 days before Wed 30 Dec 2026 is Thu 1 Oct.
    const first = await closed('2026-10-01T00:00:00.000Z');
    await closed('2026-09-30T23:59:59.000Z');
    const { main, text } = await drawn();
    expect(new Set(idsOf(main))).toEqual(new Set([open, first]));
    expect(text).toContain(S.holds(90, LIST_MAX));
    for (const cut of [S.openCut, S.closedCut]) expect(text).not.toContain(cut);
  });

  it('at the limit says nothing was left out, and over it says what was', async () => {
    await many(LIST_MAX);
    const whole = await drawn();
    expect(rows(whole.main)).toHaveLength(LIST_MAX);
    expect(whole.text).not.toContain(S.openCut);
    const closed = await w.open({
      closed_at: '2026-12-29T09:00:00.000Z',
      close_reason: 'recovered',
    });
    const noRoom = await drawn();
    expect(idsOf(noRoom.main)).not.toContain(closed);
    expect(noRoom.text).toContain(S.closedCut);
    const newest = await w.open();
    const over = await drawn();
    expect(rows(over.main)).toHaveLength(LIST_MAX);
    expect(idsOf(over.main)[0]).toBe(newest);
    expect(over.main.querySelector('h1')!.textContent).toBe(S.more(LIST_MAX));
    expect(over.text).toContain(S.openCut);
  });

  it('says when closed ones were left out', async () => {
    await many(LIST_MAX + 1, true);
    const open = await w.open();
    const { main, text } = await drawn();
    expect(rows(main)).toHaveLength(LIST_MAX);
    expect(idsOf(main)).toContain(open);
    expect(text).toContain(S.closedCut);
    expect(text).not.toContain(S.openCut);
  });

  it('says when sites or messages were left out', async () => {
    const id = await w.open();
    const quiet = await w.open({ opened_at: '2026-12-28T08:00:00.000Z' });
    await w.rows(
      `insert into public.incident_deliveries (incident_id, site_id, account_id, idempotency_key,
         message_kind, level, channel, destination_hash, destination_label, status, created_at)
       select $1::uuid, $2::uuid, $3::uuid, 'many:' || g, 'opened', 'urgent', 'email', $4::text,
              'mine', 'pending', timestamptz '2026-12-29T08:01:00Z' + g * interval '1 second'
         from generate_series(1, $5::int) g`,
      [id, w.siteId, w.accountId, HASH, MESSAGES_MAX],
    );
    const cut = await drawn();
    expect(cut.text).toContain(S.messagesCut(MESSAGES_MAX));
    expect(rows(cut.main).map((r) => r[4])).toEqual(['Waiting: mine, by email.', S.unknown]);
    expect(idsOf(cut.main)).toEqual([id, quiet]);
    expect(cut.text).not.toContain(S.sitesCut(SITES_MAX));
    await w.rows(
      `insert into public.sites (account_id, host)
       select $1::uuid, 's' || g || '.lab.crawlmouse.com' from generate_series(1, $2::int) g`,
      [w.accountId, SITES_MAX],
    );
    expect((await drawn()).text).toContain(S.sitesCut(SITES_MAX));
  });
});

describe('the switches', () => {
  /** The page drawn from the sample: its notice, and no request for an incident. */
  const isSample = async (tab?: string) => {
    const { html } = await drawn(tab);
    expect(html).toContain(COPY.sample);
    expect(
      [...h.session, ...h.admin].filter((r) => /^incident/.test(String((r[0] as Call)[1]))),
    ).toEqual([]);
    return html;
  };

  it.each(['V2_MONITORING_ENGINE', 'V2_INCIDENT_ALERTS'])(
    'with %s off, the page is the sample as it was',
    async (name) => {
      await w.open();
      vi.stubEnv(name, '');
      const html = await isSample();
      expect(html).toContain(BOARD_RECORDS.incidents[0]!.what);
      expect(html).toContain(COPY.sendTest);
    },
  );

  it('in preview, only a listed person gets the stored incidents', async () => {
    const id = await w.open();
    vi.stubEnv('V2_INCIDENT_ALERTS', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', randomUUID());
    await isSample();
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.userId);
    const { html, main } = await drawn();
    expect(idsOf(main)).toEqual([id]);
    expect(html).not.toContain(COPY.sample);
  });

  // The sent log is the stored messages (issue #747): stored-sent.db.test.tsx.
  // The rules are the stored ones with the switches on (issue #757): stored-rules.db.test.tsx.
  it('?tab=rules is the sample with either switch off, the same for both', async () => {
    await w.open();
    vi.stubEnv('V2_INCIDENT_ALERTS', '');
    const off = await isSample('rules');
    expect(off).toContain(COPY.sendTest);
    vi.stubEnv('V2_INCIDENT_ALERTS', '1');
    vi.stubEnv('V2_MONITORING_ENGINE', '');
    expect(await isSample('rules')).toBe(off);
  });
});

describe('what one request asks of the database', () => {
  const COLUMNS =
    'id, site_id, cause_key, level, opened_at, last_seen_at, acknowledged_by, acknowledged_at, ' +
    'acknowledged_note, accepted_by, accepted_at, accepted_note, closed_at, close_reason, five_part';
  const of = (log: unknown[][], table: string) =>
    (log as Call[][]).filter((request) => request[0]![1] === table);

  it('asks as the caller for the list, by the account and its sites, and shows no hash or key', async () => {
    const id = await w.open();
    await tell(id);
    const { html } = await drawn();
    const [open, closed] = of(h.session, 'incidents');
    expect(open!.slice(0, 4)).toEqual([
      ['from', 'incidents'],
      ['select', COLUMNS],
      ['in', 'site_id', [w.siteId]],
      ['is', 'closed_at', null],
    ]);
    expect(closed!.slice(0, 3)).toEqual(open!.slice(0, 3));
    expect(of(h.session, 'incident_deliveries')).toEqual([
      [
        ['from', 'incident_deliveries'],
        [
          'select',
          'id, message_kind, channel, destination_label, status, reason, created_at, sent_at, incident_id, site_id',
        ],
        ['in', 'incident_id', [id]],
        ['in', 'site_id', [w.siteId]],
        ['eq', 'account_id', w.accountId],
        ['order', 'created_at', { ascending: false }],
        ['order', 'id', { ascending: false }],
        ['limit', MESSAGES_MAX],
      ],
    ]);
    // The service role reads neither.
    for (const table of ['incidents', 'incident_deliveries'])
      expect(of(h.admin, table)).toEqual([]);
    expect(html).not.toContain(HASH);
    expect(html).not.toContain('key-not-shown');
  });

  it('adds four calls, the same for one incident and for several on several sites', async () => {
    const total = () => h.session.length + h.admin.length;
    const id = await w.open();
    await tell(id);
    vi.stubEnv('V2_INCIDENT_ALERTS', '');
    await page();
    const before = total();
    vi.stubEnv('V2_INCIDENT_ALERTS', '1');
    await page();
    const one = total();
    for (const host of ['a.lab.crawlmouse.com', 'b.lab.crawlmouse.com']) {
      const site_id = await w.addSite(host);
      for (let i = 0; i < 3; i++) await w.open({ site_id });
      await w.open({ site_id, closed_at: '2026-12-29T09:00:00.000Z', close_reason: 'recovered' });
    }
    // The same page with the switch off again, since the account's own read may grow with its sites.
    vi.stubEnv('V2_INCIDENT_ALERTS', '');
    await page();
    const beforeSeveral = total();
    vi.stubEnv('V2_INCIDENT_ALERTS', '1');
    await page();
    const several = total();
    expect({ before, one, several: several - beforeSeveral }).toEqual({
      before: 22,
      one: 26,
      several: 4,
    });
    expect(of(h.session, 'incidents')).toHaveLength(2);
    expect(of(h.session, 'incident_deliveries')).toHaveLength(1);
  });

  it('writes nothing', async () => {
    const id = await w.open();
    await tell(id);
    const stored = async () => [
      await w.rows(`select * from public.incidents order by id`, []),
      await w.rows(`select * from public.incident_deliveries order by id`, []),
      await w.rows(`select * from public.alert_rules order by id`, []),
    ];
    const before = await stored();
    await drawn();
    const calls = [...h.session, ...h.admin].flat() as Call[];
    expect(calls.filter((c) => WRITES.includes(c[0]))).toEqual([]);
    expect([...new Set(calls.flatMap((c) => (c[0] === 'rpc' ? [c[1]] : [])))]).toEqual([
      'member_role',
    ]);
    expect(await stored()).toEqual(before);
  });
});
