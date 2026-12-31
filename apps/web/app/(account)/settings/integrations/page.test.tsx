/**
 * Settings › Integrations' own reads (issue #790): the Slack connection and its last failure, and an
 * agency's client routes, which are read beside them. The page's own export on PGlite with every
 * migration applied. `readSettingsPage` is the real one, wrapped to mark where it answers: a call
 * sent after that is one of the page's own, and those a test can hold or fail by name.
 */
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  chosen: null as string | null,
  /** How many times `readSettingsPage` was called, and whether it has answered. */
  settingsReads: 0,
  settled: false,
  /** The page's own database calls, in the order they were sent. */
  own: [] as string[],
  /** Every database call of the page function, `readSettingsPage`'s among them. */
  every: 0,
  /** Resolves when the call of that name may go on. */
  holds: new Map<string, Promise<void>>(),
  /** The call of that name rejects with this. */
  fails: new Map<string, Error>(),
  viewFails: null as Error | null,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'cm_account' && h.chosen !== null ? { name, value: h.chosen } : undefined,
  }),
}));
// The live controls read the page again after a change; every other export is the real one.
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: () => undefined }),
}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => watched(sessionOver(h.db, h.user), 'session'),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => watched(adminOver(h.db), 'admin'),
}));
vi.mock('@/lib/v2/account/settings-pages', async (original) => {
  const real = await original<typeof import('@/lib/v2/account/settings-pages')>();
  return {
    ...real,
    readSettingsPage: async (...args: Parameters<typeof real.readSettingsPage>) => {
      h.settingsReads += 1;
      const page = await real.readSettingsPage(...args);
      h.settled = true;
      return page;
    },
  };
});
vi.mock('@/lib/v2/view/integrations', async (original) => {
  const real = await original<typeof import('@/lib/v2/view/integrations')>();
  return {
    ...real,
    integrationsView: (...args: Parameters<typeof real.integrationsView>) => {
      if (h.viewFails) throw h.viewFails;
      return real.integrationsView(...args);
    },
  };
});

import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import {
  addSeat,
  adminOver,
  keptSite,
  makePaid,
  person,
  scopeWorld,
  sessionOver,
  type Person,
  type ScopeWorld,
} from '@/lib/v2/account/sites-test-support';
import { slackDestinationHash } from '@/lib/v2/monitor/alerts';
import IntegrationsPage from './page';

/** The client, with each request the page itself sends recorded, then held or failed as asked. */
function watched(client: SupabaseClient, who: 'session' | 'admin'): SupabaseClient {
  const request = <T extends object>(name: string, query: T): T =>
    new Proxy(query, {
      get(target, prop) {
        const value = Reflect.get(target, prop) as unknown;
        if (typeof value !== 'function') return value;
        const method = value as (...a: unknown[]) => unknown;
        if (prop !== 'then') {
          return (...args: unknown[]) => request(name, method.apply(target, args) as object);
        }
        return (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) =>
          sent(name, () => new Promise((res, rej) => void method.call(target, res, rej))).then(
            ok,
            no,
          );
      },
    });
  return {
    auth: client.auth,
    from: (table: string) => request(`${who} ${table}`, client.from(table)),
    rpc: (fn: string, args?: Record<string, unknown>) =>
      request(`${who} ${fn}`, client.rpc(fn, args)),
  } as unknown as SupabaseClient;
}

async function sent(name: string, send: () => Promise<unknown>): Promise<unknown> {
  h.every += 1;
  if (!h.settled) return send();
  h.own.push(name);
  await h.holds.get(name);
  const failure = h.fails.get(name);
  if (failure) throw failure;
  return send();
}

const LAST4 = 'admin account_slack_last4';
const SLACK_URL = 'admin account_slack_webhook_url';
const LAST_ALERT = 'admin alert_events';
const SITES = 'session sites';
const ROUTES = 'session client_alert_routes';
const WEBHOOKS = 'session webhook_destinations';
const SLACK_READS = [LAST4, SLACK_URL, LAST_ALERT];
const ROUTING_READS = [SITES, ROUTES, WEBHOOKS];

const PEPPER = 'r'.repeat(40);
const SLACK = 'https://hooks.slack.com/services/T0OWNREAD/B0OWNREAD/accountCanary2468';
const CLIENT_SLACK = 'https://hooks.slack.com/services/T0CLIENT/B0CLIENT/clientCanary1357';
const CLIENT_HOOK = 'https://hooks.client.example/in/hookCanary9753';
const SIGNING = 'signingCanary'.padEnd(43, 's');
const ROUTING_TITLE = 'Where each client’s alerts go';

let w: ScopeWorld;
/** An account manager of the agency whose seat covers site1 only. */
let scoped: Person;
let pro: Person;
let free: Person;
/** An agency with no Slack connection and no client site. */
let bare: Person;
/** The Vault ids of the stored addresses. */
let secretIds: string[];

const connect = (accountId: string) =>
  h.db.query(`select public.set_account_slack_webhook($1, $2)`, [accountId, SLACK]);

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  w = await scopeWorld(h.db);
  scoped = await person(h.db, 'scoped');
  await addSeat(h.db, w.accountId, scoped, 'account_manager', [w.site1.id]);
  pro = await person(h.db, 'pro');
  await makePaid(h.db, pro.accountId, 'pro');
  free = await person(h.db, 'free');
  bare = await person(h.db, 'bare');
  await makePaid(h.db, bare.accountId, 'agency');
  await connect(w.accountId);
  await connect(pro.accountId);
  // site1's alerts go to its own Slack channel and its own webhook; site2 has no route.
  const { rows } = await h.db.query<{ id: string }>(
    `select public.save_webhook_destination($1, $2, 'w', $3, $4) ->> 'id' as id`,
    [w.accountId, w.site1.id, CLIENT_HOOK, SIGNING],
  );
  await h.db.query(
    `select public.save_client_alert_route(p_account => $1, p_site => $2, p_client_label => null,
       p_slack_url => $3, p_slack_channel_label => '#client-one', p_enabled => true,
       p_email_recipients => '{ops@client.example}', p_webhook_destination_id => $4)`,
    [w.accountId, w.site1.id, CLIENT_SLACK, rows[0]!.id],
  );
  const secrets = await h.db.query<{ id: string }>(`select id from vault.secrets`);
  secretIds = secrets.rows.map((r) => r.id);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});

const unhandled: unknown[] = [];
const onUnhandled = (e: unknown) => void unhandled.push(e);

beforeEach(() => {
  h.settingsReads = 0;
  h.settled = false;
  h.own.length = 0;
  h.every = 0;
  h.holds.clear();
  h.fails.clear();
  h.viewFails = null;
  unhandled.length = 0;
  process.on('unhandledRejection', onUnhandled);
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_AGENCY_TODAY', '1');
  vi.stubEnv('V2_HIDE_FEATURES', '');
  vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', '');
  vi.stubEnv('V2_SPRINT_PREVIEW_USERS', '');
  vi.stubEnv('TRIAL_LEDGER_PEPPER', PEPPER);
  as(w.owner, w.accountId);
});
afterEach(() => {
  process.off('unhandledRejection', onUnhandled);
  vi.unstubAllEnvs();
});

function as(p: Pick<Person, 'id' | 'email'> | null, accountId: string | null = null) {
  h.user = p && { id: p.id, email: p.email };
  h.chosen = accountId;
}

const open = (query: Record<string, string> = {}) =>
  IntegrationsPage({ searchParams: Promise.resolve(query) }) as Promise<ReactElement>;
const html = async (query?: Record<string, string>) => renderToStaticMarkup(await open(query));

/** Holds the call of that name until the function it returns is called. */
function hold(name: string): () => void {
  let release!: () => void;
  h.holds.set(name, new Promise<void>((resolve) => (release = resolve)));
  return release;
}

/** Long enough for a rejection nobody handles to be reported. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** The page's error, once every call it started has ended. */
async function errorOf(page: Promise<unknown>): Promise<unknown> {
  const error = await page.then(
    () => null,
    (e: unknown) => e,
  );
  await settle();
  return error;
}

describe('the Slack reads and an agency’s client routes', () => {
  it('start together: each step of one waits only for its own step before', async () => {
    const release = Object.fromEntries(
      [...SLACK_READS, ...ROUTING_READS].map((name) => [name, hold(name)]),
    );
    const page = open();
    // The page's own six calls, in three rounds of two.
    for (let round = 0; round < 3; round += 1) {
      await vi.waitFor(() => expect(h.own).toHaveLength(2 * (round + 1)), 4_000);
      await settle();
      expect(h.own.slice(2 * round).sort()).toEqual([SLACK_READS[round], ROUTING_READS[round]]);
      release[SLACK_READS[round]!]!();
      release[ROUTING_READS[round]!]!();
    }
    expect(renderToStaticMarkup(await page)).toContain(ROUTING_TITLE);
    expect(h.own).toHaveLength(6);
    expect(h.settingsReads).toBe(1);
  });

  it('the routes are read to the end while the first Slack read is still out', async () => {
    const release = hold(LAST4);
    const page = open();
    await vi.waitFor(() => expect(h.own).toContain(WEBHOOKS), 4_000);
    expect(h.own.filter((name) => SLACK_READS.includes(name))).toEqual([LAST4]);
    release();
    await page;
  });

  it('the Slack reads go on while the first routing read is still out', async () => {
    const release = hold(SITES);
    const page = open();
    await vi.waitFor(() => expect(h.own).toContain(LAST_ALERT), 4_000);
    expect(h.own.filter((name) => ROUTING_READS.includes(name))).toEqual([SITES]);
    release();
    await page;
  });

  it('with no Slack connection, no failed delivery is looked up', async () => {
    as(bare, bare.accountId);
    const page = await html();
    expect([...h.own].sort()).toEqual([LAST4, SITES]);
    expect(page).toContain('Not connected');
    expect(page).toContain(ROUTING_TITLE);
  });
});

describe('what each account reads and sees', () => {
  it('an agency with routing off reads Slack alone', async () => {
    vi.stubEnv('V2_AGENCY_TODAY', '');
    const page = await html({ client: w.site1.id });
    expect(h.own).toEqual(SLACK_READS);
    expect(page).toContain('</span>connected</span>');
    expect(page).not.toContain(ROUTING_TITLE);
    expect(page).not.toContain('alert-route"');
  });

  it('`preview` reads the routes for a listed user alone', async () => {
    vi.stubEnv('V2_AGENCY_TODAY', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.manager.id);
    await open();
    expect(h.own).toEqual(SLACK_READS);
    h.own.length = 0;
    h.settled = false;
    as(w.manager, w.accountId);
    await open();
    expect([...h.own].sort()).toEqual([...SLACK_READS, ...ROUTING_READS].sort());
  });

  it('a selected client’s form opens, on the calls the list makes', async () => {
    const list = await html();
    const calls = [...h.own].sort();
    expect(list).not.toContain('alert-route"');
    h.own.length = 0;
    h.settled = false;
    const page = await html({ client: w.site1.id });
    expect([...h.own].sort()).toEqual(calls);
    expect(page).toContain(`action="/api/sites/${w.site1.id}/alert-route"`);
    expect(page).toContain('value="ops@client.example"');
    expect(page).toContain('Connected, ending 1357.');
    expect(page).not.toContain(`action="/api/sites/${w.site2.id}/alert-route"`);
  });

  it('Pro reads Slack alone, and gets its form', async () => {
    as(pro, pro.accountId);
    const page = await html();
    expect(h.own).toEqual(SLACK_READS);
    expect(page).toContain('name="slackWebhookUrl"');
    expect(page).not.toContain(ROUTING_TITLE);
  });

  it('Free reads whether Slack is connected, and gets the way to Pro', async () => {
    as(free, free.accountId);
    const page = await html();
    expect(h.own).toEqual([LAST4]);
    expect(page).not.toContain('name="slackWebhookUrl"');
    expect(page).toContain('href="/settings/plan"');
    expect(page).not.toContain(ROUTING_TITLE);
  });

  it('a failed last alert is said beside the routes', async () => {
    const { rows } = await h.db.query<
      Record<'channel' | 'status' | 'reason' | 'destination_hash', string | null>
    >(`select channel, status, reason, destination_hash from public.alert_events where id = $1`, [
      w.site1.alertEvent,
    ]);
    const store = (...values: (string | null)[]) =>
      h.db.query(
        `update public.alert_events
            set channel = $2, status = $3, reason = $4, destination_hash = $5 where id = $1`,
        [w.site1.alertEvent, ...values],
      );
    await store('slack', 'failed', 'slack_404', slackDestinationHash(PEPPER, SLACK));
    try {
      const page = await html();
      expect(page).toMatch(/last alert failed/i);
      expect(page).toContain(ROUTING_TITLE);
    } finally {
      const was = rows[0]!;
      await store(was.channel, was.status, was.reason, was.destination_hash);
    }
  });
});

describe('who sees what', () => {
  it.each(['owner', 'manager', 'scoped'] as const)(
    'the %s sees the clients their seat covers, and no address or secret',
    async (who) => {
      as(who === 'scoped' ? scoped : w[who], w.accountId);
      const el = await open({ client: w.site1.id });
      const page = renderToStaticMarkup(el);
      expect(page).toContain(w.site1.host);
      expect(page.includes(w.site2.host)).toBe(who !== 'scoped');
      expect(page).toContain('#client-one');
      expect(page).toContain('hooks.client.example');
      expect(secretIds.length).toBeGreaterThanOrEqual(4);
      // The markup, and everything the page hands its components.
      for (const text of [page, JSON.stringify(el.props)]) {
        expect(text).not.toMatch(/Canary/);
        expect(text).not.toContain('hooks.slack.com/services/T0');
        for (const id of secretIds) expect(text).not.toContain(id);
      }
    },
  );

  it('a client outside a scoped seat opens no form', async () => {
    as(scoped, w.accountId);
    const page = await html({ client: w.site2.id });
    expect(page).not.toContain('alert-route"');
    expect(page).not.toContain(w.site2.host);
  });
});

describe('a caller the page turns away starts no Slack or routing read', () => {
  const NOT_FOUND = { digest: expect.stringMatching(/404/) };

  it('signed out: sent to sign in', async () => {
    as(null);
    await expect(open()).rejects.toMatchObject({
      digest: expect.stringContaining(
        `;/login?next=${encodeURIComponent('/settings/integrations')};`,
      ),
    });
    await settle();
    expect([h.settingsReads, h.own]).toEqual([1, []]);
  });

  it('no account to show: a 404', async () => {
    const nobody = await person(h.db, 'nobody');
    await h.db.query(
      `update public.seats set status = 'removed', removed_at = now() where user_id = $1`,
      [nobody.id],
    );
    as(nobody);
    await expect(open()).rejects.toMatchObject(NOT_FOUND);
    await settle();
    expect([h.settingsReads, h.own]).toEqual([1, []]);
  });

  it('a developer: a 404', async () => {
    as(w.developer, w.accountId);
    await expect(open()).rejects.toMatchObject(NOT_FOUND);
    await settle();
    expect([h.settingsReads, h.own]).toEqual([1, []]);
  });

  it('the feature off: a 404 with nothing read', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    await expect(open()).rejects.toMatchObject(NOT_FOUND);
    await settle();
    expect([h.settingsReads, h.own]).toEqual([0, []]);
  });
});

describe('when a read fails', () => {
  const slackError = new Error('the Slack read');
  const routingError = new Error('the routing read');

  it('the routes alone: the page throws their error', async () => {
    h.fails.set(ROUTES, routingError);
    expect(await errorOf(open())).toBe(routingError);
    expect(unhandled).toEqual([]);
  });

  it.each([LAST4, SLACK_URL, LAST_ALERT])(
    '%s, after the routes have failed: the page throws the Slack read’s error',
    async (name) => {
      const release = hold(name);
      h.fails.set(name, slackError);
      h.fails.set(SITES, routingError);
      const page = errorOf(open());
      await vi.waitFor(() => expect(h.own).toEqual(expect.arrayContaining([name, SITES])), 4_000);
      // The routes' failure waits here with only the page's own handler on it.
      await settle();
      expect(unhandled).toEqual([]);
      release();
      expect(await page).toBe(slackError);
      expect(unhandled).toEqual([]);
    },
  );

  it('the routes, after a Slack read has ended the page: nothing is left unhandled', async () => {
    const release = hold(SITES);
    h.fails.set(LAST4, slackError);
    h.fails.set(SITES, routingError);
    expect(await errorOf(open())).toBe(slackError);
    expect(h.own).toContain(SITES);
    release();
    await settle();
    expect(unhandled).toEqual([]);
  });

  it('building the view throws, and the routes fail before or after: the view’s error', async () => {
    const viewError = new Error('the view');
    for (const late of [false, true]) {
      h.own.length = 0;
      h.settled = false;
      h.holds.clear();
      h.viewFails = viewError;
      h.fails.set(SITES, routingError);
      const release = late ? hold(SITES) : () => {};
      expect(await errorOf(open())).toBe(viewError);
      expect(h.own).toContain(SITES);
      release();
      await settle();
      expect(unhandled).toEqual([]);
    }
  });

  it('the query and the routes: the query’s error', async () => {
    const queryError = new Error('the query');
    const searchParams = Promise.reject(queryError);
    searchParams.catch(() => {});
    h.fails.set(SITES, routingError);
    expect(await errorOf(IntegrationsPage({ searchParams }))).toBe(queryError);
    expect(unhandled).toEqual([]);
  });
});

describe('the webhook and the deploy hooks (issue #767)', () => {
  const HOOKS = 'session deploy_hooks';
  const TITLES = ['Webhook for Zapier, Make, n8n and your own tools', 'Deploy hook'];
  let proSite: { id: string; host: string };
  beforeAll(async () => {
    proSite = await keptSite(h.db, pro.accountId);
  });

  /** One load: its markup, its own calls and how many calls it made in all. */
  async function load() {
    h.own.length = 0;
    h.every = 0;
    h.settled = false;
    const page = await html();
    return { page, own: [...h.own].sort(), every: h.every };
  }
  const switchOn = () => vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', '1');

  it('with the switch off, or in preview for another person, the screen and its calls are the same', async () => {
    // One instant for every render, so two renders of one screen are the same markup.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
    try {
      for (const [p, own] of [
        [pro, SLACK_READS],
        [free, [LAST4]],
        [w.owner, [...SLACK_READS, ...ROUTING_READS]],
      ] as const) {
        as(p, p.accountId === w.owner.accountId ? w.accountId : p.accountId);
        const off = await load();
        expect(off.own).toEqual([...own].sort());
        for (const title of TITLES) expect(off.page).not.toContain(title);
        vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', 'preview');
        vi.stubEnv('V2_SPRINT_PREVIEW_USERS', bare.id);
        expect(await load()).toEqual(off);
        for (const value of ['0', 'true', 'on']) {
          vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', value);
          expect(await load()).toEqual(off);
        }
        vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', '');
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('on, Pro and Agency make two calls more, through the session alone', async () => {
    for (const [p, accountId] of [
      [pro, pro.accountId],
      [w.owner, w.accountId],
    ] as const) {
      as(p, accountId);
      vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', '');
      const off = await load();
      switchOn();
      const on = await load();
      expect(on.own).toEqual([...off.own, WEBHOOKS, HOOKS].sort());
      expect(on.every).toBe(off.every + 2);
      for (const title of TITLES) expect(on.page).toContain(title);
    }
  });

  it('on, a seat scoped to one client makes one more; a Free owner one for a kept webhook, and one with a site', async () => {
    const bareFree = await person(h.db, 'bare-free');
    await keptSite(h.db, free.accountId);
    for (const [p, accountId, more, listsHooks] of [
      [scoped, w.accountId, [HOOKS], true],
      [bareFree, bareFree.accountId, [WEBHOOKS], false],
      [free, free.accountId, [WEBHOOKS, HOOKS], false],
    ] as const) {
      as(p, accountId);
      vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', '');
      const off = await load();
      switchOn();
      const on = await load();
      expect(on.own).toEqual([...off.own, ...more].sort());
      expect(on.every).toBe(off.every + more.length);
      expect(on.page).not.toContain(TITLES[0]);
      expect(on.page).not.toContain('A webhook is still saved from your paid plan');
      expect(on.page.includes(TITLES[1]!)).toBe(listsHooks);
    }
  });

  it('are read together, beside the Slack reads', async () => {
    switchOn();
    as(pro, pro.accountId);
    const release = [LAST4, WEBHOOKS, HOOKS].map(hold);
    const page = open();
    await vi.waitFor(() => expect(h.own).toHaveLength(3), 4_000);
    expect([...h.own].sort()).toEqual([LAST4, HOOKS, WEBHOOKS].sort());
    release.forEach((go) => go());
    await page;
  });

  it('hands its components no address, token hash or Vault id, and nothing as just created', async () => {
    switchOn();
    as(pro, pro.accountId);
    await h.db.query(`select public.save_webhook_destination($1, null, 'w', $2, $3)`, [
      pro.accountId,
      CLIENT_HOOK,
      SIGNING,
    ]);
    const hash = 'ab'.repeat(32);
    await h.db.query(
      `insert into public.deploy_hooks (site_id, token_hash, provider) values ($1, $2, 'generic')`,
      [proSite.id, hash],
    );
    const { rows } = await h.db.query<{ id: string }>(`select id from vault.secrets`);
    const el = await open();
    const props = JSON.stringify(el.props);
    expect(props).toContain('hooks.client.example');
    expect(props).toContain('api/hooks/deploy/••••••••');
    expect(props).not.toContain('justCreated');
    for (const text of [renderToStaticMarkup(el), props]) {
      expect(text).not.toMatch(/Canary/);
      expect(text).not.toContain(hash);
      for (const { id } of rows) expect(text).not.toContain(id);
    }
  });

  it.each([WEBHOOKS, HOOKS])('when %s fails, the page throws that error', async (name) => {
    switchOn();
    as(pro, pro.accountId);
    const error = new Error('the read');
    h.fails.set(name, error);
    expect(await errorOf(open())).toBe(error);
    expect(unhandled).toEqual([]);
  });

  it('a read of theirs that fails after a Slack read has ended the page leaves nothing unhandled', async () => {
    switchOn();
    as(pro, pro.accountId);
    const slackError = new Error('the Slack read');
    const release = hold(HOOKS);
    h.fails.set(LAST4, slackError);
    h.fails.set(HOOKS, new Error('the read'));
    expect(await errorOf(open())).toBe(slackError);
    release();
    await settle();
    expect(unhandled).toEqual([]);
  });
});
