/**
 * /alerts?tab=rules with the incident switches on (issue #757), over PGlite with every migration
 * applied: the page as it ships, the session client as the caller so row security and the column grants
 * decide, and every request logged with who sent it. Who is told is compared with what the sender itself
 * resolves (`siteReach`), so the two cannot part without a test failing.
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
  /** The signed-in address, as the session gives it. */
  email: 'reader@example.test',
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
          data: { user: h.userId ? { id: h.userId, email: h.email } : null },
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
import { supabaseAlertRulePorts } from '@/lib/v2/account/alert-rules';
import { INCIDENTS_COPY as COPY } from '@/lib/v2/copy/incidents';
import { destinationsOf, siteReach } from '@/lib/v2/monitor/incident-delivery';
import { PAGE_ROWS } from '@/lib/v2/monitor/paged';
import { SENT_SITES_MAX } from '@/lib/v2/monitor/sent-list';
import { incidentsWorld, type IncidentsWorld } from '@/lib/v2/monitor/test-support/incidents-world';
import AlertsPage from './(list)/page';

const HOST = 'shop.lab.crawlmouse.com';
const NOW = new Date('2026-12-30T12:00:00.000Z');
const SLACK_URL = 'https://hooks.slack.com/services/T0000/B0000/abcdWXYZsecret';
const S = COPY.storedRules;
const SWITCHES = [
  'V2_CHECKS_PUBLIC',
  'V2_MONITORING_UI',
  'V2_MONITORING_ENGINE',
  'V2_INCIDENT_ALERTS',
];

let w: IncidentsWorld;
let owner: string;
const slack = () => supabaseAlertRulePorts(w.sb);
/** Dates each plan a day after its account was made: the clock stands still while accounts are made. */
const datePlans = () =>
  w.rows(
    `update public.accounts
        set state_history = jsonb_set(state_history, '{1,since}', '"2026-12-02T00:00:00Z"')
      where jsonb_array_length(state_history) = 2`,
    [],
  );
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
  w = await incidentsWorld();
  h.db = w.db;
  await datePlans();
  await w.rows(`update public.accounts set timezone = 'UTC' where id = $1`, [w.accountId]);
  owner = (await w.rows(`select email from public.users where id = $1`, [w.userId]))[0]!
    .email as string;
  vi.setSystemTime(NOW);
}, 300_000);
afterAll(async () => {
  vi.useRealTimers();
  await w?.db.close();
});

beforeEach(async () => {
  await w.reset();
  await w.tier('pro');
  await datePlans();
  await slack().clearSlack(w.accountId);
  await w.rows(`delete from public.seats where account_id = $1 and role <> 'owner'`, [w.accountId]);
  await w.db.exec(`
    delete from public.alert_rules;
    update public.seats set alert_channels = '{email}', email_weekly_summary = true;
    update public.accounts set email_change_notes = true;
    update public.sites set slack_channel = null, staging_of_site_id = null;
  `);
  await w.rows(`select public.seed_default_alert_rules($1)`, [w.accountId]);
  h.userId = w.userId;
  h.email = 'reader@example.test';
  h.chosen = null;
  h.failOn = null;
  for (const name of SWITCHES) vi.stubEnv(name, '1');
});
afterEach(() => vi.unstubAllEnvs());

const page = (tab = 'rules') => {
  h.session.length = 0;
  h.admin.length = 0;
  return AlertsPage({ searchParams: Promise.resolve({ tab }) }) as Promise<ReactElement>;
};
const drawn = async (tab?: string) => {
  const html = renderToStaticMarkup(await page(tab));
  const document = new JSDOM(`<body>${html}</body>`).window.document;
  const main = document.querySelector('main')!;
  return {
    html,
    document,
    main,
    title: main.querySelector('h1')!.textContent,
    text: main.textContent!.replace(/\s+/g, ' '),
  };
};
/** A table's rows, each cell as it is heard: without its column's phone label. */
const rows = (main: Element, n = 0) =>
  [...([...main.querySelectorAll('table')][n]?.querySelectorAll('tbody tr') ?? [])].map((r) =>
    [...r.querySelectorAll('td, th')].map((c) => {
      const cell = c.cloneNode(true) as Element;
      cell.querySelectorAll('[aria-hidden="true"]').forEach((x) => x.remove());
      return cell.textContent!.replace(/\s+/g, ' ').trim();
    }),
  );
/** "How it is sent" and "Who" of a level, by its place in the table. */
const level = (main: Element, n: number) => rows(main)[n]!.slice(2);
const bySite = (main: Element) => rows(main, 1);

const masked = (email: string) => email.replace(/^(.)[^@]*/, '$1…');
let n = 0;
/** A seat on the world's account, with the address its masked form is told apart by. */
const seat = async (letter: string, sites?: string[]) => {
  const made = await w.seat(sites ? 'developer' : 'account_manager', sites);
  const email = `${letter}erson.${++n}@example.test`;
  await w.rows(`update public.users set email = $2 where id = $1`, [made.userId, email]);
  await w.rows(`update public.seats set invited_email = $2 where id = $1`, [made.seatId, email]);
  return { ...made, email };
};
const rule = (kind: string, site_id: string | null, enabled: boolean, channels: string[]) =>
  w.rows(
    `insert into public.alert_rules (account_id, site_id, kind, enabled, channels, threshold_points)
     values ($1, $2, $3, $4, $5, case when $3 = 'text_drop' then 10 end)`,
    [w.accountId, site_id, kind, enabled, channels],
  );
const KINDS = [
  'crawler_blocked',
  'text_drop',
  'grade_letter_moved',
  'new_orphans',
  'fix_regressed',
  'any_change',
];

const bounce = async (fields: Record<string, unknown> = {}) => {
  const { error } = await w.sb.from('incident_deliveries').insert({
    incident_id: null,
    site_id: w.siteId,
    account_id: w.accountId,
    idempotency_key: `rules:${++n}`,
    message_kind: 'digest',
    level: 'worth_knowing',
    channel: 'email',
    destination_hash: 'ab12'.repeat(16),
    destination_label: 'o…@example.test',
    status: 'failed',
    reason: 'bounced',
    created_at: '2026-12-29T08:01:00.000Z',
    ...fields,
  });
  if (error) throw new Error(error.message);
};

describe('who the stored rules reach', () => {
  it('names the owner, masked, with the fixed descriptions and the coming list', async () => {
    const { main, title, text } = await drawn();
    const { rules } = COPY;
    const me = masked(owner);
    expect(rows(main)).toEqual([
      ['Problem: Urgent', rules.urgent.trigger, 'At once, by email, day or night', me],
      ['Warning: Worth knowing', rules.worthKnowing.trigger, rules.worthKnowing.how, me],
      ['For the record', rules.forTheRecord.trigger, rules.forTheRecord.how, COPY.nobody],
      ['OK: Recovered', rules.recovered.trigger, rules.recovered.how, rules.recovered.who],
    ]);
    expect(title).toBe(S.title(me));
    expect(bySite(main)).toEqual([]);
    for (const c of COPY.coming) expect(text).toContain(c);
    expect(text).toContain(S.slackOff);
    expect(text).not.toContain(S.notEveryone);
    expect(text).not.toContain(S.defaultsDue);
  });

  it('shows Slack connected, with the site’s channel label and no URL', async () => {
    await slack().setSlack(w.accountId, SLACK_URL);
    await w.rows(`update public.sites set slack_channel = '#seo' where id = $1`, [w.siteId]);
    const on = await drawn();
    expect(level(on.main, 0)).toEqual([
      'At once, by email and Slack, day or night',
      `${masked(owner)} and Slack (#seo)`,
    ]);
    // The digest goes by email alone.
    expect(level(on.main, 1)[1]).toBe(masked(owner));
    expect(on.text).toContain(S.slackOn);
    for (const secret of ['hooks.slack.com', 'WXYZ', 'abcd', 'secret'])
      expect(on.html, secret).not.toContain(secret);

    await w.rows(`update public.sites set slack_channel = null where id = $1`, [w.siteId]);
    expect(level((await drawn()).main, 0)[1]).toBe(`${masked(owner)} and Slack`);

    await slack().clearSlack(w.accountId);
    const off = await drawn();
    expect(level(off.main, 0)).toEqual(['At once, by email, day or night', masked(owner)]);
    expect(off.text).toContain(S.slackOff);
  });

  it('a site’s own rule stands in for the account’s, switched off too', async () => {
    const blog = await w.addSite('blog.lab.crawlmouse.com');
    for (const kind of KINDS) await rule(kind, blog, false, ['email']);
    const { main, title } = await drawn();
    expect(title).toBe(S.differsTitle);
    expect(level(main, 0)[1]).toBe(S.differs);
    expect(new Set(bySite(main).map((r) => r.join(' | ')))).toEqual(
      new Set([
        `${HOST} | ${masked(owner)} | ${masked(owner)}`,
        // The digest does not read the rules' channels.
        `blog.lab.crawlmouse.com | ${COPY.nobody} | ${masked(owner)}`,
      ]),
    );
    // One kind left to the account's rule, which is on, is enough for the channel.
    await w.rows(`delete from public.alert_rules where site_id = $1 and kind = 'crawler_blocked'`, [
      blog,
    ]);
    expect((await drawn()).title).toBe(S.title(masked(owner)));
  });

  it('says where people differ between sites, a staging site following the one it stages', async () => {
    const docs = await w.addSite('docs.lab.crawlmouse.com');
    const staging = await w.addSite('staging.lab.crawlmouse.com');
    await w.rows(`update public.sites set staging_of_site_id = $2 where id = $1`, [staging, docs]);
    const dev = await seat('d', [docs]);
    const both = `${masked(owner)} and ${masked(dev.email)}`;
    const { main } = await drawn();
    expect(Object.fromEntries(bySite(main).map(([host, urgent]) => [host, urgent]))).toEqual({
      [HOST]: masked(owner),
      'docs.lab.crawlmouse.com': both,
      'staging.lab.crawlmouse.com': both,
    });
  });

  it('counts addresses that read the same once masked', async () => {
    const twin = await seat(owner[0]!);
    expect(masked(twin.email)).toBe(masked(owner));
    expect(level((await drawn()).main, 0)[1]).toBe(S.sameWords(masked(owner), 2));
  });

  it('leaves out who switched a message off, and everyone with change notes off', async () => {
    const m = await seat('m');
    await w.rows(`update public.seats set email_weekly_summary = false where id = $1`, [m.seatId]);
    let main = (await drawn()).main;
    expect(level(main, 0)[1]).toBe(`${masked(owner)} and ${masked(m.email)}`);
    expect(level(main, 1)[1]).toBe(masked(owner));
    await w.rows(`update public.seats set alert_channels = '{}' where id = $1`, [m.seatId]);
    main = (await drawn()).main;
    expect(level(main, 0)[1]).toBe(masked(owner));

    await w.rows(`update public.accounts set email_change_notes = false where id = $1`, [
      w.accountId,
    ]);
    const off = await drawn();
    expect(off.title).toBe(S.nobodyTitle);
    expect(off.text).toContain(S.notesOff);
    expect(level(off.main, 0)).toEqual([S.nobodyHow, COPY.nobody]);
    expect(level(off.main, 1)[1]).toBe(COPY.nobody);
  });

  it('is who the sender itself resolves, site by site', async () => {
    await slack().setSlack(w.accountId, SLACK_URL);
    const docs = await w.addSite('docs.lab.crawlmouse.com');
    const blog = await w.addSite('blog.lab.crawlmouse.com');
    await seat('d', [docs]);
    const silent = await seat('s');
    await w.rows(`update public.seats set alert_channels = '{}' where id = $1`, [silent.seatId]);
    for (const kind of KINDS) await rule(kind, docs, true, ['email']);
    for (const kind of KINDS) await rule(kind, blog, kind === 'new_orphans', ['slack']);
    const shown = Object.fromEntries(bySite((await drawn()).main).map((r) => [r[0], r[1]]));
    const reach = siteReach(w.sb, { pepper: 'p'.repeat(40), mails: true, now: () => +NOW });
    const list = new Intl.ListFormat('en-GB', { type: 'conjunction' });
    for (const [id, host] of [
      [w.siteId, HOST],
      [docs, 'docs.lab.crawlmouse.com'],
      [blog, 'blog.lab.crawlmouse.com'],
    ] as const) {
      const { everyone, channels } = await reach(w.accountId, id);
      const labels = everyone
        .filter((r) => channels.has(r.channel))
        .map((r) => r.destination_label!);
      expect(shown[host], host).toBe(list.format(labels));
    }
    expect(shown['blog.lab.crawlmouse.com']).toBe('Slack');
  });
});

describe('nothing set', () => {
  it('no rule stored is an empty state that says the defaults are added later', async () => {
    await w.rows(`delete from public.alert_rules`, []);
    const { main, title, text, html } = await drawn();
    expect(title).toBe(S.noRule);
    expect(level(main, 0)).toEqual([S.noRuleHow, COPY.nobodyYet]);
    expect(text).toContain(S.defaultsDue);
    // Nothing readable says whether Slack is connected.
    for (const s of [S.slackOn, S.slackOff, COPY.sample]) expect(html).not.toContain(s);
  });

  it('no channel: every rule off, or on with none', async () => {
    for (const change of [`enabled = false`, `enabled = true, channels = '{}'`]) {
      await w.rows(`update public.alert_rules set ${change}`, []);
      const { main, title } = await drawn();
      expect(title).toBe(S.noChannel);
      expect(level(main, 0)).toEqual([S.noChannelHow, COPY.nobody]);
    }
  });

  it('on the Free plan the page says what Pro sends, and no rule, whatever is stored', async () => {
    await slack().setSlack(w.accountId, SLACK_URL);
    await w.tier('free');
    await datePlans();
    const { main, title, html } = await drawn();
    expect(title).toBe('Incident alerts are on Pro.');
    expect(rows(main)).toEqual([]);
    expect(html).not.toContain('At once, by');
    expect(main.innerHTML).not.toContain(masked(owner));
  });

  it('no live site is said, and asks nothing more', async () => {
    await w.rows(`update public.sites set removed_at = now() where id = $1`, [w.siteId]);
    const { title } = await drawn();
    expect(title).toBe(S.noSite);
    expect((h.session as Call[][]).filter((r) => r[0]![1] === 'incident_deliveries')).toEqual([]);
  });

  it.each(['sites', 'alert_rules', 'seats', 'seat_sites', 'incident_deliveries'])(
    'a read of %s that fails is an error, not an empty state and not a sample',
    async (table) => {
      h.failOn = table;
      await expect(page()).rejects.toThrow('the database is away');
    },
  );
});

describe('bounced emails', () => {
  it('are warned of from the stored messages, as the Sent log lists them', async () => {
    expect((await drawn()).main.querySelector('[data-v2-primary]')).toBeNull();
    await bounce();
    const one = await drawn();
    expect(one.text).toContain(S.bounced(1, 'Tue 29 Dec'));
    expect(one.main.querySelector('[data-v2-primary]')!.getAttribute('href')).toBe(COPY.emailHref);
    await bounce({ created_at: '2026-12-28T08:01:00.000Z' });
    expect((await drawn()).text).toContain(S.bounced(2, 'Tue 29 Dec'));
  });

  it('are not other failures, older ones, or those of other sites and accounts', async () => {
    const gone = await w.addSite('gone.lab.crawlmouse.com');
    await bounce({ reason: 'send_failed' });
    await bounce({ created_at: '2026-09-30T23:59:59.000Z' });
    await bounce({ site_id: gone });
    await bounce({ site_id: w.other.siteId, account_id: w.other.accountId });
    await w.rows(`update public.sites set removed_at = now() where id = $1`, [gone]);
    expect((await drawn()).text).not.toContain('bounced');
  });
});

describe('whose rules', () => {
  it('leaves out other accounts, removed sites and what is outside the seat', async () => {
    const docs = await w.addSite('docs.lab.crawlmouse.com');
    const gone = await w.addSite('gone.lab.crawlmouse.com');
    const dev = await seat('d', [docs]);
    const other = await seat('x', [w.siteId]);
    const manager = await seat('m');
    await rule('any_change', gone, true, ['email']);
    await w.rows(`update public.sites set removed_at = now() where id = $1`, [gone]);
    await w.rows(`select public.seed_default_alert_rules($1)`, [w.other.accountId]);

    const all = await drawn();
    expect(new Set(bySite(all.main).map((r) => r[0]))).toEqual(
      new Set([HOST, 'docs.lab.crawlmouse.com']),
    );
    expect(all.html).not.toContain('gone.lab');
    expect(all.html).not.toContain('client-1.lab');

    h.chosen = w.accountId;
    h.userId = dev.userId;
    const scoped = await drawn();
    // Row security shows this seat its own row and the owner's.
    expect(level(scoped.main, 0)[1]).toBe(`${masked(owner)} and ${masked(dev.email)}`);
    expect(scoped.text).toContain(S.notEveryone);
    for (const hidden of [HOST, masked(other.email), masked(manager.email)])
      expect(scoped.html, hidden).not.toContain(hidden);

    // With nobody it can see left, it does not say that nobody is told.
    await w.rows(`update public.seats set alert_channels = '{}' where id = $1 or id = $2`, [
      w.seatId,
      dev.seatId,
    ]);
    const unseen = await drawn();
    expect(unseen.title).toBe(S.nobodySeenTitle);
    expect(level(unseen.main, 0)[1]).toBe(S.nobodySeen);
  });

  it('says when sites were left out', async () => {
    await w.rows(
      `insert into public.sites (account_id, host)
       select $1::uuid, 's' || g || '.lab.crawlmouse.com' from generate_series(1, $2::int) g`,
      [w.accountId, SENT_SITES_MAX],
    );
    expect((await drawn()).text).toContain(S.sitesCut(SENT_SITES_MAX));
  });

  it('shows the rail’s email and the account block whole, as the other tabs do (issue #807)', async () => {
    const named = 'Shop of boss@shop.example';
    await w.rows(`update public.accounts set name = $2 where id = $1`, [w.accountId, named]);
    try {
      const frame = async (tab: string) => {
        const { document } = await drawn(tab);
        const email = document.querySelector('[data-v2-rail-email]')!;
        return {
          email: [email.textContent, email.getAttribute('title')],
          account: document.querySelector('[data-v2-account-block] b')!.textContent,
        };
      };
      const rules = await frame('rules');
      expect(rules).toEqual({ email: [owner, owner], account: named });
      for (const tab of ['incidents', 'sent']) expect(await frame(tab), tab).toEqual(rules);
      const { main, title } = await drawn();
      expect(title).toBe(S.title(masked(owner)));
      expect(main.innerHTML).not.toContain(owner);
    } finally {
      await w.rows(`update public.accounts set name = null where id = $1`, [w.accountId]);
    }
  });

  it('shows no whole address but the reader’s own in the frame, its switcher included', async () => {
    const m = await seat('m');
    h.email = owner;
    // An account of someone else's, named by their address.
    await w.rows(`update public.accounts set name = $2 where id = $1`, [
      w.other.accountId,
      m.email,
    ]);
    await w.rows(
      `insert into public.seats (account_id, user_id, invited_email, role, status, accepted_at,
         client_scope_all) values ($1, $2, $3, 'account_manager', 'active', now(), true)`,
      [w.other.accountId, w.userId, owner],
    );
    h.chosen = w.accountId;
    try {
      const { html, document, main } = await drawn();
      const WHOLE = /[\w.+-]{2,}@[\w-]+\.\w/;
      expect(main.innerHTML).toContain(masked(owner));
      expect(main.innerHTML).not.toMatch(WHOLE);
      expect(html).not.toContain(m.email);
      expect(html.replaceAll(owner, '')).not.toMatch(WHOLE);
      const rail = document.querySelector('aside')!;
      expect(rail.querySelector('[data-v2-rail-email]')!.textContent).toBe(owner);
      // The switcher names the reader's own account by their address, and the other by its name.
      const switcher = rail.textContent!.replace(owner, '');
      expect(switcher).toContain(owner);
      expect(switcher).toContain(masked(m.email));
    } finally {
      await w.rows(`update public.accounts set name = null where id = $1`, [w.other.accountId]);
      await w.rows(`delete from public.seats where account_id = $1 and user_id = $2`, [
        w.other.accountId,
        w.userId,
      ]);
    }
  });
});

describe('webhooks', () => {
  const SWITCH = 'V2_WEBHOOKS_AND_DEPLOY_HOOKS';
  const CLIENT_SLACK = 'https://hooks.slack.com/services/T1111/B1111/clientQRSTsecret';
  const SIGNING = 'signingsecret'.repeat(4);
  const { rules } = COPY;
  const plan = async (tier: 'free' | 'pro' | 'agency') => {
    await w.tier(tier);
    await datePlans();
  };
  /** A webhook saved as the settings save it; the account-wide one where no site is named. */
  const webhook = async (
    host: string,
    {
      site = null,
      on = true,
      recovery = true,
      account = w.accountId,
    }: { site?: string | null; on?: boolean; recovery?: boolean; account?: string } = {},
  ) => {
    const [row] = await w.rows(
      `select public.save_webhook_destination($1, $2, $3, $4, $5) ->> 'id' as id`,
      [account, site, 'Our label', `https://${host}/in/pathsecret`, SIGNING],
    );
    await w.rows(
      `update public.webhook_destinations set enabled = $2, include_recovery = $3 where id = $1`,
      [row!.id, on, recovery],
    );
    return row!.id as string;
  };
  const URGENT = ['Problem: Urgent', rules.urgent.trigger, S.webhookHow];
  const RECOVERED = ['OK: Recovered', rules.recovered.trigger, S.webhookHow];
  const hooks = (main: Element) => rows(main).filter((r) => r[2] === S.webhookHow);
  const shown = async () => hooks((await drawn()).main);
  const coming = (main: Element) =>
    [...main.querySelectorAll('li')].map((l) => l.textContent!).filter((t) => /Coming/.test(t));
  const DEFAULT = 'default.lab.crawlmouse.com';
  const CLIENT = 'client.lab.crawlmouse.com';
  const SITE = 'site.lab.crawlmouse.com';
  const DOCS = 'docs.lab.crawlmouse.com';

  beforeEach(async () => {
    vi.stubEnv(SWITCH, '1');
    await plan('agency');
  });

  describe('the switch', () => {
    it('off or unset, and in preview for someone not listed, the tab is as it was', async () => {
      const id = await webhook(DEFAULT);
      await w.route({ webhookId: id });
      const ids = [randomUUID(), w.userId];
      const pages: string[] = [];
      for (const [value, listed] of [
        [undefined, ids[1]],
        ['', ids[1]],
        ['0', ids[1]],
        ['preview', ids[0]],
      ]) {
        vi.stubEnv(SWITCH, value);
        vi.stubEnv('V2_SPRINT_PREVIEW_USERS', listed);
        const { main, html } = await drawn();
        expect(rows(main)).toHaveLength(4);
        expect(coming(main)).toHaveLength(COPY.coming.length);
        expect(html).not.toContain(DEFAULT);
        pages.push(html);
      }
      expect(new Set(pages).size).toBe(1);
    });

    it.each(['1', 'preview'])('%s, for a listed person: the webhook is shown', async (value) => {
      await webhook(DEFAULT);
      vi.stubEnv(SWITCH, value);
      vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.userId);
      expect(await shown()).toEqual([
        [...URGENT, DEFAULT],
        [...RECOVERED, DEFAULT],
      ]);
    });

    it.each(['pro', 'agency'] as const)(
      'on, with no webhook on %s: only that entry leaves the coming list',
      async (tier) => {
        await plan(tier);
        const { main } = await drawn();
        expect(rows(main)).toHaveLength(4);
        const left = coming(main);
        expect(left).toHaveLength(2);
        expect(left[0]).toContain('A second contact');
        expect(left[1]).toContain('A weekly note');
      },
    );

    it('leaves the sample as it was', async () => {
      vi.stubEnv('V2_INCIDENT_ALERTS', '');
      const { main, html } = await drawn();
      expect(html).toContain(COPY.sample);
      expect(coming(main)).toHaveLength(COPY.coming.length);
    });
  });

  describe('on Agency, what the sender would send to', () => {
    it('the site’s route, else its client’s, else the account’s, each site named', async () => {
      const docs = await w.addSite(DOCS);
      const blog = await w.addSite('blog.lab.crawlmouse.com');
      const slackOnly = await w.addSite('slack.lab.crawlmouse.com');
      const quiet = await w.addSite('quiet.lab.crawlmouse.com');
      const contacts = await w.addSite('contacts.lab.crawlmouse.com');
      const dead = await w.addSite('dead.lab.crawlmouse.com');
      const borrowed = await w.addSite('borrowed.lab.crawlmouse.com');
      await w.rows(`update public.sites set client_name = ' ACME ' where id = any($1)`, [
        [w.siteId, docs],
      ]);
      await webhook(DEFAULT);
      const own = await webhook(SITE, { site: w.siteId, recovery: false });
      const theirs = await webhook(CLIENT, { site: docs });
      const off = await webhook('off.lab.crawlmouse.com', { site: dead, on: false });
      await w.route({ client: 'Acme', webhookId: theirs });
      await w.route({ webhookId: own, minLevel: 'urgent' });
      await w.route({ siteId: slackOnly, slack: CLIENT_SLACK });
      await w.route({
        siteId: contacts,
        contacts: ['ann@client.test'],
        minLevel: 'for_the_record',
      });
      await w.route({ siteId: dead, webhookId: off });
      await w.route({ siteId: borrowed, webhookId: own });
      for (const kind of KINDS) await rule(kind, quiet, false, ['email']);

      const urgent = (await shown()).filter((r) => r[0] === URGENT[0]).map((r) => r[3]!);
      const told = new Map<string, string>();
      for (const line of urgent) {
        const [name, sites] = line.split(', for ');
        for (const s of sites!.split(/, | and /)) told.set(s, name!);
      }
      expect(Object.fromEntries(told)).toEqual({
        [HOST]: SITE,
        [DOCS]: CLIENT,
        'blog.lab.crawlmouse.com': DEFAULT,
        'contacts.lab.crawlmouse.com': DEFAULT,
      });

      const resolve = destinationsOf(
        siteReach(w.sb, { pepper: 'p'.repeat(40), mails: true, now: () => +NOW }),
      );
      for (const { id, host } of await w.rows(
        `select id, host from public.sites where account_id = $1`,
        [w.accountId],
      )) {
        const sent = (await resolve(w.accountId, id as string, 'urgent'))
          .filter((d) => d.channel === 'webhook' && !d.notSent)
          .map((d) => d.destination_label);
        expect([told.get(host as string)].filter(Boolean), host as string).toEqual(sent);
      }
      expect(blog && quiet).toBeTruthy();
    });

    it('a route that is off is not used, and one site’s webhook alone is not another’s', async () => {
      const docs = await w.addSite(DOCS);
      const own = await webhook(SITE, { site: w.siteId });
      expect(await shown()).toEqual([]);
      await w.route({ webhookId: own, enabled: false });
      expect(await shown()).toEqual([]);
      await w.route({ webhookId: own, enabled: true });
      expect((await shown())[0]![3]).toBe(S.webhookFor(SITE, HOST));
      await w.rows(`delete from public.sites where id = $1`, [docs]);
      expect((await shown())[0]![3]).toBe(SITE);
    });

    it('the recovery row is of the webhooks that take recoveries alone', async () => {
      await webhook(DEFAULT, { recovery: false });
      expect(await shown()).toEqual([[...URGENT, DEFAULT]]);
    });

    it('names a few sites and counts the rest', async () => {
      for (const n of [1, 2, 3, 4, 5]) await w.addSite(`s${n}.lab.crawlmouse.com`);
      await webhook(DEFAULT);
      await w.route({ slack: CLIENT_SLACK });
      expect((await shown())[0]![3]).toMatch(/, for (\S+, ){2}\S+ and 2 other sites$/);
    });

    it('with more routes than are read, names none and says so', async () => {
      await webhook(DEFAULT);
      expect((await drawn()).text).not.toContain(S.webhooksCut);
      await w.rows(
        `insert into public.client_alert_routes (account_id, client_key, client_label)
         select $1::uuid, 'c' || g, 'c' || g from generate_series(1, $2::int) g`,
        [w.accountId, PAGE_ROWS],
      );
      const { main, text } = await drawn();
      expect(hooks(main)).toEqual([]);
      expect(text).toContain(S.webhooksCut);
    });

    it.each(['webhook_destinations', 'client_alert_routes'])(
      'a read of %s that fails is an error',
      async (table) => {
        h.failOn = table;
        await expect(page()).rejects.toThrow('the database is away');
      },
    );
  });

  describe('on Pro and Free', () => {
    it('Pro shows the account-wide webhook, and its recovery only when it takes those', async () => {
      await plan('pro');
      const id = await webhook(DEFAULT);
      expect(await shown()).toEqual([
        [...URGENT, DEFAULT],
        [...RECOVERED, DEFAULT],
      ]);
      await w.rows(
        `update public.webhook_destinations set include_recovery = false where id = $1`,
        [id],
      );
      expect(await shown()).toEqual([[...URGENT, DEFAULT]]);
    });

    it('Pro shows none that is off, a site’s own, another account’s, or with no channel', async () => {
      await w.route({ slack: CLIENT_SLACK });
      await plan('pro');
      await webhook(SITE, { site: w.siteId });
      const stranger = await w.stranger('theirs.lab.crawlmouse.com');
      await webhook('stranger.lab.crawlmouse.com', { account: stranger.accountId });
      const id = await webhook(DEFAULT, { on: false });
      expect(await shown()).toEqual([]);

      // Turned on it is shown, whatever client route is left from Agency.
      await w.rows(`update public.webhook_destinations set enabled = true where id = $1`, [id]);
      const { main, html } = await drawn();
      expect(hooks(main)[0]).toEqual([...URGENT, DEFAULT]);
      for (const absent of [SITE, 'stranger']) expect(html).not.toContain(absent);

      await w.rows(`update public.alert_rules set enabled = false`, []);
      expect(await shown()).toEqual([]);
    });

    it('Pro names the sites where one has no channel', async () => {
      await plan('pro');
      const docs = await w.addSite(DOCS);
      for (const kind of KINDS) await rule(kind, docs, false, ['email']);
      await webhook(DEFAULT);
      expect((await shown())[0]![3]).toBe(S.webhookFor(DEFAULT, HOST));
    });

    it('Free shows none, with one saved too', async () => {
      await webhook(DEFAULT);
      await plan('free');
      const { main, html } = await drawn();
      expect(hooks(main)).toEqual([]);
      expect(html).not.toContain(DEFAULT);
    });
  });

  it('a seat on some sites is not told the account-wide host, nor of another site', async () => {
    const docs = await w.addSite(DOCS);
    const blog = await w.addSite('blog.lab.crawlmouse.com');
    await webhook(DEFAULT);
    await w.route({ webhookId: await webhook(SITE, { site: w.siteId }) });
    await w.route({ siteId: blog, webhookId: await webhook(CLIENT, { site: blog }) });
    const dev = await seat('d', [docs, blog]);
    h.chosen = w.accountId;
    h.userId = dev.userId;
    const { main, html } = await drawn();
    expect(new Set(hooks(main).map((r) => r[3]))).toEqual(
      new Set([
        S.webhookFor(S.webhookUnnamed, DOCS),
        // Its own site's webhook is one it may see.
        S.webhookFor(CLIENT, 'blog.lab.crawlmouse.com'),
      ]),
    );
    for (const hidden of [DEFAULT, SITE, HOST]) expect(html, hidden).not.toContain(hidden);
  });

  it('no address, Slack address or secret is asked for, in the page or in its view', async () => {
    const docs = await w.addSite(DOCS);
    await w.rows(`update public.sites set client_name = 'Acme' where id = $1`, [docs]);
    await webhook(DEFAULT);
    await w.route({ client: 'Acme', slack: CLIENT_SLACK });
    const el = await page();
    const html = renderToStaticMarkup(el);
    const view = JSON.stringify((el.props as { children: unknown }).children, (key, value) =>
      key.startsWith('_') ? undefined : value,
    );
    expect(view).toContain(DEFAULT);
    for (const secret of ['pathsecret', '/in/', 'signingsecret', 'hooks.slack', 'QRST', 'cret'])
      for (const where of [html, view]) expect(where, secret).not.toContain(secret);
    const asked = (h.session as Call[][]).filter((r) =>
      ['webhook_destinations', 'client_alert_routes'].includes(String(r[0]![1])),
    );
    expect(asked).toHaveLength(2);
    for (const request of asked) {
      expect(JSON.stringify(request)).not.toMatch(/vault|email_recipients|url_last4|\*/);
      expect(request).toContainEqual(['eq', 'account_id', w.accountId]);
    }
  });

  it('asks once more on Pro, twice on Agency, never on Free, however many sites', async () => {
    const extra = async () => {
      const count = async (value: string) => {
        vi.stubEnv(SWITCH, value);
        await page();
        const names = (log: unknown[][]) => (log as Call[][]).map((r) => String(r[0]![1]));
        // The service role reads neither table.
        expect(names(h.admin).join(' ')).not.toMatch(/webhook|route/);
        return [...names(h.session), ...names(h.admin)].sort();
      };
      const on = await count('1');
      const off = await count('');
      for (const never of ['webhook_destinations', 'client_alert_routes'])
        expect(off).not.toContain(never);
      const added = [...on];
      for (const t of off) {
        expect(added).toContain(t);
        added.splice(added.indexOf(t), 1);
      }
      return { off: off.length, on: on.length, added };
    };
    await webhook(DEFAULT);
    const asked = async () => {
      const of: Record<string, Awaited<ReturnType<typeof extra>>> = {};
      for (const tier of ['agency', 'pro', 'free'] as const) {
        await plan(tier);
        of[tier] = await extra();
      }
      return of;
    };
    const one = await asked();
    expect(one).toEqual({
      agency: { off: 28, on: 30, added: ['client_alert_routes', 'webhook_destinations'] },
      pro: { off: 28, on: 29, added: ['webhook_destinations'] },
      // Free reads the viewer and the sites its menu counts, and no rule.
      free: { off: 4, on: 4, added: [] },
    });
    for (const host of ['a.lab.crawlmouse.com', 'b.lab.crawlmouse.com']) await w.addSite(host);
    for (const [tier, { added }] of Object.entries(await asked()))
      expect(added, tier).toEqual(one[tier]!.added);
  });
});

describe('the switches', () => {
  const isSample = async () => {
    const { html } = await drawn();
    expect(html).toContain(COPY.sample);
    expect(html).toContain(COPY.sendTest);
    expect(html).toContain(COPY.rulesTitle(BOARD_RECORDS.contact, 'Slack and email'));
  };

  it.each(['V2_MONITORING_ENGINE', 'V2_INCIDENT_ALERTS'])(
    'with %s off, the rules are the sample as they were',
    async (name) => {
      vi.stubEnv(name, '');
      await isSample();
    },
  );

  it('in preview, only a listed person gets the stored rules', async () => {
    vi.stubEnv('V2_INCIDENT_ALERTS', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', randomUUID());
    await isSample();
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.userId);
    const { title, html } = await drawn();
    expect(title).toBe(S.title(masked(owner)));
    expect(html).not.toContain(COPY.sample);
  });

  it('draws nothing of the sample, and no test control', async () => {
    const { html, document } = await drawn();
    for (const absent of [COPY.sample, COPY.sendTest, COPY.testSaid, BOARD_RECORDS.contact])
      expect(html).not.toContain(absent);
    expect(document.querySelectorAll('main button')).toHaveLength(0);
  });

  it('leaves the incidents and the Sent log tabs as they are', async () => {
    expect((await drawn('incidents')).title).toBe(COPY.noneOpen);
    expect((await drawn('sent')).title).toBe(COPY.storedSent.none(90));
  });
});

describe('what one request asks of the database', () => {
  const tables = () => [...h.session, ...h.admin].map((r) => String((r[0] as Call)[1]));

  it('adds six calls, the same for one site and for several', async () => {
    const ask = async (alerts: string) => {
      vi.stubEnv('V2_INCIDENT_ALERTS', alerts);
      await page();
      return tables();
    };
    const added = async () => {
      const left = await ask('1');
      const total = left.length;
      const before = await ask('');
      for (const t of before) left.splice(left.indexOf(t), 1);
      return { before: before.length, total, left: left.sort() };
    };
    const left = [
      'alert_rules',
      'alert_rules',
      'incident_deliveries',
      'seat_sites',
      'seats',
      'sites',
    ];
    expect(await added()).toEqual({ before: 22, total: 28, left });
    for (const host of ['a.lab.crawlmouse.com', 'b.lab.crawlmouse.com']) {
      const id = await w.addSite(host);
      await rule('any_change', id, true, ['email']);
      await seat(host[0]!, [id]);
    }
    expect((await added()).left).toEqual(left);
  });

  it('asks as the caller, and never for a client route or through the sender’s functions', async () => {
    await page();
    const of = (log: unknown[][], table: string) =>
      (log as Call[][]).filter((r) => r[0]![1] === table);
    for (const table of ['alert_rules', 'seats', 'seat_sites', 'incident_deliveries'])
      expect(of(h.admin, table), table).toEqual([]);
    const all = tables();
    for (const never of ['client_alert_routes', 'account_slack_destinations'])
      expect(all).not.toContain(never);
    const rpcs = ([...h.session, ...h.admin] as Call[][]).filter((r) => r[0]![0] === 'rpc');
    expect([...new Set(rpcs.map((r) => r[0]![1]))]).toEqual(['member_role']);
  });

  it('writes, seeds and sends nothing, with no rule stored too', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch');
    await w.rows(`delete from public.alert_rules`, []);
    const stored = () =>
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
    expect(await stored()).toEqual(before);
    expect(fetched).not.toHaveBeenCalled();
    fetched.mockRestore();
  });
});
