/**
 * /alerts?tab=sent with the incident switches on (issue #747), over PGlite with every migration applied:
 * the page as it ships, the session client as the caller so row security and the column grants decide,
 * and every request logged with who sent it.
 */
import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Call } from '../../__tests__/helpers/postgrest-pglite';

const h = vi.hoisted(() => ({
  db: null as unknown,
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
import { maskAddresses, SENT_MAX, SENT_SITES_MAX, shownLabel } from '@/lib/v2/monitor/sent-list';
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
const S = COPY.storedSent;

let w: IncidentsWorld;
/** Makes accounts on 1 December, their plan a day later, then puts the clock at NOW. */
const madeEarlier = async <T,>(make: () => Promise<T>): Promise<T> => {
  vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
  const made = await make();
  await (w ?? (made as IncidentsWorld)).rows(
    `update public.accounts
        set state_history = jsonb_set(state_history, '{1,since}', '"2026-12-02T00:00:00Z"')
      where jsonb_array_length(state_history) = 2`,
    [],
  );
  vi.setSystemTime(NOW);
  return made;
};
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  w = await madeEarlier(incidentsWorld);
  h.db = w.db;
  await w.rows(`update public.accounts set timezone = 'UTC' where id = $1`, [w.accountId]);
}, 300_000);
afterAll(async () => {
  vi.useRealTimers();
  await w?.db.close();
});

beforeEach(async () => {
  await w.reset();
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

const page = (tab = 'sent') => {
  h.session.length = 0;
  h.admin.length = 0;
  return AlertsPage({ searchParams: Promise.resolve({ tab }) }) as Promise<ReactElement>;
};
const drawn = async (tab?: string) => {
  const html = renderToStaticMarkup(await page(tab));
  const main = new JSDOM(`<body>${html}</body>`).window.document.querySelector('main')!;
  return { html, main, text: main.textContent!.replace(/\s+/g, ' ') };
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
const messages = (main: Element) => rows(main).map((r) => r[1]);
const incidentLinks = (main: Element) =>
  [...main.querySelectorAll('a[href^="/alerts/"]')].map((a) => a.getAttribute('href')!);

let n = 0;
/** Stores a message; a digest by default. */
const store = async (fields: Record<string, unknown> = {}) => {
  const { error } = await w.sb.from('incident_deliveries').insert({
    incident_id: null,
    site_id: w.siteId,
    account_id: w.accountId,
    idempotency_key: `key-not-shown:${++n}`,
    message_kind: 'digest',
    level: 'worth_knowing',
    channel: 'email',
    destination_hash: HASH,
    destination_label: 'o…@example.test',
    provider_message_id: 'provider-not-shown',
    status: 'pending',
    created_at: '2026-12-29T08:01:00.000Z',
    ...fields,
  });
  if (error) throw new Error(error.message);
};
const at = (hour: number) => `2026-12-29T${String(hour).padStart(2, '0')}:00:00.000Z`;

describe('the stored messages', () => {
  it('are every kind, status and channel, newest first', async () => {
    const id = await w.open({ cause_key: '["blocked","robots",["GPTBot"]]' });
    const about = { incident_id: id, level: 'urgent' };
    await store({
      ...about,
      message_kind: 'opened',
      created_at: at(9),
      status: 'sent',
      sent_at: at(10),
    });
    await store({
      ...about,
      message_kind: 'escalated',
      created_at: at(11),
      channel: 'slack',
      destination_label: '#alerts',
      status: 'failed',
      reason: 'slack_404',
    });
    await store({
      ...about,
      message_kind: 'reminder',
      created_at: at(12),
      channel: 'webhook',
      destination_label: 'hooks.example.test',
      status: 'suppressed',
      reason: 'daily_cap',
    });
    await store({
      ...about,
      message_kind: 'recovered',
      created_at: at(13),
      status: 'failed',
      reason: 'bounced',
    });
    await store({ message_kind: 'digest', created_at: at(14) });
    await store({
      message_kind: 'test',
      created_at: at(15),
      channel: 'slack',
      destination_label: 'Slack',
    });
    await store({
      ...about,
      message_kind: 'recovered',
      created_at: at(16),
      status: 'suppressed',
      reason: 'recipient_gone',
    });

    const { main, text, html } = await drawn();
    const changed = `, ${HOST}. What changed: ${FIVE_PART.what_changed}`;
    const recorded = (hour: number) => `Recorded Tue 29 Dec, ${hour}:00 UTC`;
    expect(rows(main)).toEqual([
      [
        recorded(16),
        `Incident recovered, ${HOST}. GPTBot is allowed again.`,
        'o…@example.test',
        'Email',
        'Warning: Not sentDestination removed',
      ],
      [recorded(15), `Test alert, ${HOST}.`, 'Slack', 'Slack', 'Unverified: Waiting'],
      [recorded(14), `Weekly digest, ${HOST}.`, 'o…@example.test', 'Email', 'Unverified: Waiting'],
      [
        recorded(13),
        `Incident recovered, ${HOST}. GPTBot is allowed again.`,
        'o…@example.test',
        'Email',
        `Problem: Failed${S.bounced}`,
      ],
      [recorded(12), `Incident still open${changed}`, 'A webhook', 'Webhook', 'Warning: Not sent'],
      [recorded(11), `Incident not answered${changed}`, '#alerts', 'Slack', 'Problem: Failed'],
      [
        'Tue 29 Dec, 10:00 UTC',
        `Incident opened${changed}`,
        'o…@example.test',
        'Email',
        'OK: Sent',
      ],
    ]);
    expect(main.querySelector('h1')!.textContent).toBe('2 of 7 messages failed.');
    for (const code of ['recipient_gone', 'daily_cap']) expect(html).not.toContain(code);
    expect(text).toContain(S.lastFailed('Tue 29 Dec, 13:00 UTC'));
    expect(text).toContain(S.holds(90, SENT_MAX));
    expect(text).toContain(S.older);
    expect(text).not.toMatch(/delivered/i);
  });

  it.each([
    [
      '["blocked","robots",["OAI-SearchBot"]]',
      'OAI-SearchBot is blocked by robots.txt',
      ' OAI-SearchBot is allowed again.',
    ],
    [
      '["blocked","robots",["Bingbot","ChatGPT-User","Claude-SearchBot","Googlebot","OAI-SearchBot","PerplexityBot"]]',
      'Bingbot, ChatGPT-User, Claude-SearchBot, Googlebot, OAI-SearchBot and 1 more are blocked by robots.txt',
      ' Bingbot and 5 more are allowed again.',
    ],
    [
      '["text",null,300,"/pricing"]',
      '/pricing lost most of its text: it had 300 words',
      ' The page /pricing has its text back.',
    ],
    // A cause that names neither: the problem is still not said to be what changed.
    ['robots:oai-searchbot', 'OAI-SearchBot is blocked by robots.txt', ''],
  ])('a recovery about %s says that it ended, and its alert what changed', async (...row) => {
    const [cause_key, what_changed, ended] = row;
    const incident_id = await w.open({ cause_key, five_part: { ...FIVE_PART, what_changed } });
    await store({ incident_id, message_kind: 'opened', created_at: at(9) });
    await store({ incident_id, message_kind: 'recovered', created_at: at(10) });
    expect(messages((await drawn()).main)).toEqual([
      `Incident recovered, ${HOST}.${ended}`,
      `Incident opened, ${HOST}. What changed: ${what_changed}`,
    ]);
  });

  it('links to the incident of the newest one that failed, and the link opens it', async () => {
    const id = await w.open();
    await store({
      incident_id: id,
      message_kind: 'opened',
      status: 'failed',
      reason: 'bounced',
    });
    const { main } = await drawn();
    expect(incidentLinks(main)).toEqual([`/alerts/${id}`]);
    const opened = await IncidentPage({ params: Promise.resolve({ id }) });
    const html = renderToStaticMarkup(opened as ReactElement);
    expect(html).toContain(HOST);
    expect(html).not.toContain(COPY.sample);
  });

  it('does not name or link an incident stored on another site than the message', async () => {
    const blog = await w.addSite('blog.lab.crawlmouse.com');
    const elsewhere = await w.open({ site_id: blog });
    const theirs = await w.open({ site_id: w.other.siteId });
    for (const incident_id of [elsewhere, theirs])
      await store({ incident_id, message_kind: 'opened', status: 'failed', reason: 'bounced' });
    const { main, html } = await drawn();
    expect(messages(main)).toEqual([`Incident opened, ${HOST}.`, `Incident opened, ${HOST}.`]);
    expect(incidentLinks(main)).toEqual([]);
    expect(html).not.toContain(FIVE_PART.what_changed);
  });

  it('draws nothing of the sample: no notice, no test control', async () => {
    await store();
    const { html, main } = await drawn();
    for (const absent of [COPY.sample, COPY.sendTest, 'Maya', COPY.sentFoot(90)])
      expect(html).not.toContain(absent);
    for (const m of BOARD_RECORDS.sent) expect(html).not.toContain(m.message);
    expect(main.querySelectorAll('button')).toHaveLength(0);
  });

  it('draws stored markup as text', async () => {
    const what_changed = '<img src=x onerror=alert(1)>';
    const id = await w.open({ five_part: { ...FIVE_PART, what_changed } });
    await store({ incident_id: id, message_kind: 'opened', destination_label: '<img src=y>' });
    const { main, text } = await drawn();
    expect(main.querySelector('img')).toBeNull();
    expect(text).toContain(what_changed);
    expect(rows(main)[0]![2]).toBe('An email address');
  });

  it('with none, says so in the empty state', async () => {
    const { main, html, text } = await drawn();
    expect(main.querySelector('table')).toBeNull();
    expect(main.querySelector('h1')!.textContent).toBe(S.none(90));
    expect(text).toContain(S.empty(90));
    expect(html).not.toContain(COPY.sample);
  });

  it.each(['sites', 'incident_deliveries', 'incidents'])(
    'a read of %s that fails is an error, not an empty log and not a sample',
    async (table) => {
      await store({ incident_id: await w.open(), message_kind: 'opened' });
      h.failOn = table;
      await expect(page()).rejects.toThrow('the database is away');
    },
  );
});

describe('where a message went', () => {
  it('is masked in the whole page, stored masked or not, with no URL, hash, key or provider id', async () => {
    const id = await w.open({
      five_part: { ...FIVE_PART, what_changed: 'The page now names help.desk@shop.test.' },
    });
    for (const destination_label of [
      'o…@example.test',
      'person.one@example.test',
      'Person Two <person.two@example.test>',
      'x@example.test',
    ])
      await store({ incident_id: id, message_kind: 'opened', destination_label });
    for (const channel of ['slack', 'webhook'])
      await store({ channel, destination_label: 'https://hooks.slack.com/services/T0/B0/secret' });
    const { html, main, text } = await drawn();
    expect(
      rows(main)
        .map((r) => r[2])
        .sort(),
    ).toEqual(
      [
        'A webhook',
        'An email address',
        'Slack',
        'o…@example.test',
        'p…@example.test',
        '…@example.test',
      ].sort(),
    );
    expect(text).toContain('The page now names h…@shop.test.');
    for (const secret of [
      'person.one',
      'person.two',
      'x@example.test',
      'help.desk',
      'hooks.slack.com',
      'secret',
      HASH,
      'key-not-shown',
      'provider-not-shown',
    ])
      expect(html, secret).not.toContain(secret);
  });

  it.each([
    ['email', 'o***@example.com', 'o…@example.com'],
    ['email', '…@example.com', '…@example.com'],
    ['email', 'ünï@example.com', 'ü…@example.com'],
    ['email', 'a@b.test, c@d.test', null],
    ['email', 'https://example.com/a', null],
    ['email', null, null],
    ['slack', '#site-alerts', '#site-alerts'],
    ['slack', '#a https://hooks.slack.com/x', null],
    ['slack', 'person@example.com', null],
    ['webhook', 'hooks.example.com', null],
  ] as const)('%s label %s is shown as %s', (channel, label, shown) => {
    expect(shownLabel(channel, label)).toBe(shown);
  });

  it('masks each address in a sentence and nothing else', () => {
    expect(maskAddresses('From ann@a.test to bob@b.test at https://c.test/@d.')).toBe(
      'From a…@a.test to b…@b.test at https://c.test/@d.',
    );
  });
});

describe('whose messages', () => {
  it('leaves out another account’s, a removed site’s and those outside the seat', async () => {
    const docs = await w.addSite('docs.lab.crawlmouse.com');
    const gone = await w.addSite('gone.lab.crawlmouse.com');
    await store();
    await store({ site_id: docs, created_at: at(7) });
    await store({ site_id: gone });
    await store({ site_id: w.other.siteId, account_id: w.other.accountId });
    await w.rows(`update public.sites set removed_at = now() where id = $1`, [gone]);
    expect(messages((await drawn()).main)).toEqual([
      `Weekly digest, ${HOST}.`,
      'Weekly digest, docs.lab.crawlmouse.com.',
    ]);

    h.chosen = w.accountId;
    h.userId = (await w.seat('developer', [docs])).userId;
    const scoped = await drawn();
    expect(messages(scoped.main)).toEqual(['Weekly digest, docs.lab.crawlmouse.com.']);
    expect(scoped.html).not.toContain(HOST);
  });

  it('with seats on two accounts, lists those of the one acted in', async () => {
    const both = await madeEarlier(() => w.stranger('theirs.lab.crawlmouse.com'));
    await store();
    await store({ site_id: both.siteId, account_id: both.accountId });
    await w.rows(
      `insert into public.seats (account_id, user_id, invited_email, role, status, accepted_at,
         client_scope_all) values ($1, $2, 'both@example.test', 'account_manager', 'active', now(), true)`,
      [w.accountId, both.userId],
    );
    h.userId = both.userId;
    h.chosen = both.accountId;
    expect(messages((await drawn()).main)).toEqual(['Weekly digest, theirs.lab.crawlmouse.com.']);
    h.chosen = w.accountId;
    expect(messages((await drawn()).main)).toEqual([`Weekly digest, ${HOST}.`]);
  });
});

describe('how far back, and how many', () => {
  const many = (count: number) =>
    w.rows(
      `insert into public.incident_deliveries (site_id, account_id, idempotency_key, message_kind,
         level, channel, destination_hash, status, created_at)
       select $1::uuid, $2::uuid, 'many:' || g, 'digest', 'worth_knowing', 'email', $3::text,
              'pending', timestamptz '2026-12-20T00:00:00Z' + g * interval '1 minute'
         from generate_series(1, $4::int) g`,
      [w.siteId, w.accountId, HASH, count],
    );

  it('lists 90 days of the account’s calendar', async () => {
    // 90 days before Wed 30 Dec 2026 is Thu 1 Oct.
    await store({ created_at: '2026-10-01T00:00:00.000Z' });
    await store({ created_at: '2026-09-30T23:59:59.000Z' });
    expect(rows((await drawn()).main).map((r) => r[0])).toEqual(['Recorded Thu 1 Oct, 00:00 UTC']);
  });

  it('at the limit says nothing was left out, and over it lists the newest and says so', async () => {
    await many(SENT_MAX);
    const whole = await drawn();
    expect(rows(whole.main)).toHaveLength(SENT_MAX);
    expect(whole.text).not.toContain(S.messagesCut(SENT_MAX));
    await store({ message_kind: 'test' });
    const over = await drawn();
    expect(rows(over.main)).toHaveLength(SENT_MAX);
    expect(messages(over.main)[0]).toBe(`Test alert, ${HOST}.`);
    expect(over.text).toContain(S.messagesCut(SENT_MAX));
    expect(over.main.querySelector('h1')!.textContent).toBe(S.title(0, SENT_MAX, true));
  });

  it('says when sites were left out', async () => {
    await w.rows(
      `insert into public.sites (account_id, host)
       select $1::uuid, 's' || g || '.lab.crawlmouse.com' from generate_series(1, $2::int) g`,
      [w.accountId, SENT_SITES_MAX],
    );
    expect((await drawn()).text).toContain(S.sitesCut(SENT_SITES_MAX));
  });
});

describe('the switches', () => {
  const isSample = async (tab?: string) => {
    const { html } = await drawn(tab);
    expect(html).toContain(COPY.sample);
    expect(html).toContain(COPY.sendTest);
    expect(
      [...h.session, ...h.admin].filter((r) => /^incident/.test(String((r[0] as Call)[1]))),
    ).toEqual([]);
    return html;
  };

  it.each(['V2_MONITORING_ENGINE', 'V2_INCIDENT_ALERTS'])(
    'with %s off, the log is the sample as it was',
    async (name) => {
      await store();
      vi.stubEnv(name, '');
      expect(await isSample()).toContain(COPY.sentFoot(90));
    },
  );

  it('in preview, only a listed person gets the stored messages', async () => {
    await store();
    vi.stubEnv('V2_INCIDENT_ALERTS', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', randomUUID());
    await isSample();
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.userId);
    const { html, main } = await drawn();
    expect(messages(main)).toEqual([`Weekly digest, ${HOST}.`]);
    expect(html).not.toContain(COPY.sample);
  });

  // The rules are the stored ones (issue #757): stored-rules.db.test.tsx.
  it('the incidents stay the stored ones', async () => {
    await store();
    const { html } = await drawn('incidents');
    expect(html).toContain(COPY.listEmpty(90));
    expect(html).not.toContain('Weekly digest');
  });
});

describe('what one request asks of the database', () => {
  const of = (log: unknown[][], table: string) =>
    (log as Call[][]).filter((request) => request[0]![1] === table);

  it('asks as the caller, by the account and its sites, for granted columns alone', async () => {
    const id = await w.open();
    await store({ incident_id: id, message_kind: 'opened' });
    await page();
    expect(of(h.session, 'incident_deliveries')).toEqual([
      [
        ['from', 'incident_deliveries'],
        [
          'select',
          'id, incident_id, site_id, message_kind, channel, destination_label, status, reason, created_at, sent_at',
        ],
        ['eq', 'account_id', w.accountId],
        ['in', 'site_id', [w.siteId]],
        ['gte', 'created_at', '2026-09-30T12:00:00.000Z'],
        ['order', 'created_at', { ascending: false }],
        ['order', 'id', { ascending: false }],
        ['limit', SENT_MAX + 1],
      ],
    ]);
    expect(of(h.session, 'incidents')).toEqual([
      [
        ['from', 'incidents'],
        ['select', 'id, site_id, cause_key, five_part'],
        ['in', 'id', [id]],
        ['in', 'site_id', [w.siteId]],
      ],
    ]);
    for (const table of ['incidents', 'incident_deliveries', 'alert_events', 'client_alert_routes'])
      expect(of(h.admin, table)).toEqual([]);
    for (const table of ['alert_events', 'client_alert_routes'])
      expect(of(h.session, table)).toEqual([]);
  });

  it('adds three calls, the same for one message and for several across several sites', async () => {
    const total = async (alerts: string) => {
      vi.stubEnv('V2_INCIDENT_ALERTS', alerts);
      await page();
      return h.session.length + h.admin.length;
    };
    await store({ incident_id: await w.open(), message_kind: 'opened' });
    const before = await total('');
    const one = await total('1');
    for (const host of ['a.lab.crawlmouse.com', 'b.lab.crawlmouse.com']) {
      const site_id = await w.addSite(host);
      for (let i = 0; i < 3; i++)
        await store({ site_id, incident_id: await w.open({ site_id }), message_kind: 'opened' });
      await store({ site_id });
    }
    // The switch off again, since the account's own read may grow with its sites.
    const several = (await total('1')) - (await total(''));
    expect({ before, one, several }).toEqual({ before: 22, one: 25, several: 3 });
  });

  it('writes and sends nothing', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch');
    await store({ incident_id: await w.open(), message_kind: 'opened' });
    const stored = async () =>
      Promise.all(
        ['incidents', 'incident_deliveries', 'alert_rules', 'alert_events', 'email_sends'].map(
          (t) => w.rows(`select * from public.${t} order by id`, []),
        ),
      );
    const before = await stored();
    await drawn();
    const calls = [...h.session, ...h.admin].flat() as Call[];
    expect(calls.filter((c) => ['insert', 'update', 'upsert', 'delete'].includes(c[0]))).toEqual(
      [],
    );
    expect([...new Set(calls.flatMap((c) => (c[0] === 'rpc' ? [c[1]] : [])))]).toEqual([
      'member_role',
    ]);
    expect(await stored()).toEqual(before);
    expect(fetched).not.toHaveBeenCalled();
    fetched.mockRestore();
  });
});
