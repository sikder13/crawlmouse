/**
 * /api/sites/[id]/alert-route (issues #647 and #713) on PGlite with every migration applied, the
 * Vault delivery functions among them. The name lookup is a stand-in, so nothing here reaches a
 * network, and an assertion on a stored address compares inside the database or as a boolean, so no
 * address is printed.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  admins: 0,
  resolved: ['93.184.215.14'] as string[],
  fetched: 0,
  /** Each request of the caller's session and of the service role, as the calls that built it. */
  asked: [] as [method: string, ...args: unknown[]][][],
  sent: [] as [method: string, ...args: unknown[]][][],
}));

vi.mock('server-only', () => ({}));
vi.mock('node:dns', async (original) => {
  const real = await original<typeof import('node:dns')>();
  const promises = {
    ...real.promises,
    lookup: async () => h.resolved.map((address) => ({ address, family: 4 })),
  };
  return { ...real, promises, default: { ...real, promises } };
});
vi.mock('@/lib/supabase/server', async () => {
  const { sessionOver } = await import('@/lib/v2/account/sites-test-support');
  return { supabaseServer: async () => sessionOver(h.db, h.user, h.asked) };
});
vi.mock('@/lib/supabase/admin', async () => {
  const { adminOver } = await import('@/lib/v2/account/sites-test-support');
  return {
    supabaseAdmin: () => {
      h.admins += 1;
      return adminOver(h.db, h.sent);
    },
  };
});

import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import {
  addSeat,
  keptSite,
  makePaid,
  person,
  type Person,
} from '@/lib/v2/account/sites-test-support';
import { ClientRouteForm } from '@/components/v2/screens/integrations/ClientRouteForm';
import { clientRouteFormView } from '@/lib/v2/view/client-routing';
import { GET, POST, PUT } from './route';

const ORIGIN = 'https://crawlmouse.com';
const SLACK = 'https://hooks.slack.com/services/T0/B0/test1234';
const HOOK = 'https://hooks.client.example/in/abcd';
const SLACK_2 = 'https://hooks.slack.com/services/T0/B0/other5678';
const HOOK_2 = 'https://second.client.example/in/efgh';

let owner: Person;
let stranger: Person;
let site: { id: string; host: string };
let theirs: { id: string; host: string };

const as = (p: Pick<Person, 'id' | 'email'> | null) => {
  h.user = p && { id: p.id, email: p.email };
  h.admins = 0;
  h.asked.length = 0;
  h.sent.length = 0;
};
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const url = (id: string) => `${ORIGIN}/api/sites/${id}/alert-route`;
const get = (id: string) => GET(new Request(url(id)), ctx(id));
const put = (id: string, body: unknown) =>
  PUT(
    new Request(url(id), {
      method: 'PUT',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    ctx(id),
  );
const form = (id: string, fields: Record<string, string>) =>
  POST(
    new Request(url(id), {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _method: 'PUT', ...fields }).toString(),
    }),
    ctx(id),
  );
const rows = async (id: string) =>
  (
    await h.db.query<Record<string, unknown>>(
      `select account_id, enabled, email_recipients, slack_last4, slack_channel_label,
              webhook_destination_id
         from public.client_alert_routes where site_id = $1`,
      [id],
    )
  ).rows;
const count = async (sql: string) =>
  (await h.db.query<{ n: number }>(`select count(*)::int n from ${sql}`)).rows[0]!.n;

/** A stored webhook of an account, as the database's own function stores one. */
async function webhook(accountId: string, siteId: string | null): Promise<string> {
  const { rows: made } = await h.db.query<{ id: string }>(
    `select public.save_webhook_destination($1, $2, 'w', 'https://hooks.stored.example/in/wxyz',
                                            $3) ->> 'id' as id`,
    [accountId, siteId, 's'.repeat(43)],
  );
  return made[0]!.id;
}

/** The functions and tables the service role was asked for, in order. */
const sent = () => h.sent.map(([first]) => String(first![1]));

/** What the Vault holds for a site's route and its linked webhook, against the addresses expected. */
async function held(siteId: string, slack: string | null, hook: string | null) {
  const { rows: found } = await h.db.query<{
    slack: boolean;
    hook: boolean;
    signing: string | null;
  }>(
    `select (select s.secret from vault.secrets s where s.id = r.slack_vault_secret_id)
              is not distinct from $2 as slack,
            (select s.secret from vault.secrets s where s.id = w.url_vault_secret_id)
              is not distinct from $3 as hook,
            (select s.secret from vault.secrets s where s.id = w.signing_vault_secret_id) as signing
       from public.client_alert_routes r
       left join public.webhook_destinations w on w.id = r.webhook_destination_id
      where r.site_id = $1`,
    [siteId, slack, hook],
  );
  return found[0]!;
}

/** Whether either table holds `text` in any column of any row. */
const inTables = async (text: string) =>
  (await count(`(select to_jsonb(r)::text t from public.client_alert_routes r
                 union all select to_jsonb(w)::text from public.webhook_destinations w) x
                where position('${text}' in t) > 0`)) > 0;

/** Runs `body` while the database lacks the function. */
async function without(fn: string, body: () => Promise<void>) {
  await h.db.exec(`alter function public.${fn} rename to ${fn}_away`);
  try {
    await body();
  } finally {
    await h.db.exec(`alter function public.${fn}_away rename to ${fn}`);
  }
}

/** The fields a browser sends for the client's form as the page draws it, with `typed` typed in. */
async function submitted(id: string, typed: Record<string, string> = {}) {
  const page = renderToStaticMarkup(
    createElement(ClientRouteForm, { form: clientRouteFormView(await (await get(id)).json()) }),
  );
  const attr = (tag: string, name: string) => tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1];
  const fields: Record<string, string> = {};
  for (const [tag] of page.matchAll(/<input[^>]*>/g)) {
    const name = attr(tag, 'name')!;
    if (attr(tag, 'type') !== 'checkbox') fields[name] = attr(tag, 'value') ?? '';
    else if (/ checked=/.test(tag)) fields[name] = 'on';
  }
  expect(page).toContain(`action="/api/sites/${id}/alert-route"`);
  return { ...fields, ...typed };
}

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  owner = await person(h.db, 'owner');
  await makePaid(h.db, owner.accountId, 'agency');
  stranger = await person(h.db, 'stranger');
  await makePaid(h.db, stranger.accountId, 'agency');
  theirs = await keptSite(h.db, stranger.accountId);
}, 300_000);
afterAll(async () => h.db?.close());

beforeEach(async () => {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_AGENCY_TODAY', '1');
  h.resolved = ['93.184.215.14'];
  h.fetched = 0;
  vi.stubGlobal('fetch', async () => {
    h.fetched += 1;
    throw new Error('no request is made here');
  });
  site = await keptSite(h.db, owner.accountId);
  as(owner);
});
afterEach(() => {
  // X5: neither a read nor a save sends anything, to a contact or to an address.
  expect(h.fetched).toBe(0);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the switch', () => {
  it.each([[''], ['0'], ['preview']])(
    'V2_AGENCY_TODAY at %j is a 404, and writes nothing',
    async (v) => {
      vi.stubEnv('V2_AGENCY_TODAY', v);
      vi.stubEnv('V2_SPRINT_PREVIEW_USERS', randomUUID());
      expect((await get(site.id)).status).toBe(404);
      expect((await put(site.id, { enabled: true })).status).toBe(404);
      expect((await form(site.id, { enabled: 'on' })).status).toBe(404);
      expect(await rows(site.id)).toEqual([]);
      expect(h.admins).toBe(0);
    },
  );

  it('X9: `preview` is on for a listed user, not for another seat of their account', async () => {
    vi.stubEnv('V2_AGENCY_TODAY', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', owner.id);
    expect((await get(site.id)).status).toBe(200);
    const colleague = await person(h.db, 'colleague');
    await addSeat(h.db, owner.accountId, colleague, 'account_manager');
    as(colleague);
    expect((await get(site.id)).status).toBe(404);
    expect((await put(site.id, { enabled: true })).status).toBe(404);
    expect(await rows(site.id)).toEqual([]);
  });
});

describe('who may read and save', () => {
  it('R1: an anonymous GET and PUT are a 401', async () => {
    as(null);
    expect((await get(site.id)).status).toBe(401);
    expect((await put(site.id, { enabled: true })).status).toBe(401);
    expect(h.admins).toBe(0);
  });

  it('R2: an Agency owner reads and saves a client’s route, in one row', async () => {
    expect(await (await get(site.id)).json()).toEqual({
      siteId: site.id,
      host: site.host,
      route: null,
    });
    const res = await put(site.id, { enabled: true, contacts: ['Ops@Client.example'] });
    expect(res.status).toBe(200);
    const route = {
      enabled: true,
      contacts: ['ops@client.example'],
      slackLast4: null,
      slackLabel: null,
      webhookHost: null,
    };
    expect((await res.json()).route).toEqual(route);
    expect((await (await get(site.id)).json()).route).toEqual(route);
    expect((await put(site.id, { enabled: false })).status).toBe(200);
    expect(await rows(site.id)).toEqual([
      {
        account_id: owner.accountId,
        enabled: false,
        email_recipients: ['ops@client.example'],
        slack_last4: null,
        slack_channel_label: null,
        webhook_destination_id: null,
      },
    ]);
  });

  it('a first save that does not name the switch leaves client alerts off', async () => {
    expect((await put(site.id, { contacts: ['a@b.example'] })).status).toBe(200);
    expect((await rows(site.id))[0]).toMatchObject({ enabled: false });
  });

  it('R3: another account’s client is a 404 on GET and PUT, with nothing read or written', async () => {
    for (const res of [
      await get(theirs.id),
      await put(theirs.id, { enabled: true }),
      await form(theirs.id, { enabled: 'on' }),
    ]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ code: 'not_found' });
    }
    expect(h.admins).toBe(0);
    expect(await rows(theirs.id)).toEqual([]);
  });

  it('a malformed id and a removed site are a 404', async () => {
    expect((await get('not-an-id')).status).toBe(404);
    await h.db.query(`update public.sites set removed_at = now() where id = $1`, [site.id]);
    expect((await put(site.id, { enabled: true })).status).toBe(404);
  });

  it('R5: Pro and Free are a 403, and nothing is written', async () => {
    for (const tier of ['free', 'pro'] as const) {
      const p = await person(h.db, tier);
      if (tier === 'pro') await makePaid(h.db, p.accountId, 'pro');
      const own = await keptSite(h.db, p.accountId);
      as(p);
      expect((await get(own.id)).status).toBe(403);
      const res = await put(own.id, { enabled: true });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ code: 'agency_required' });
      expect(await rows(own.id)).toEqual([]);
      expect(h.admins).toBe(0);
    }
  });

  it('R6: a developer is refused, and a scoped manager reaches only the site their seat covers', async () => {
    const outside = await keptSite(h.db, owner.accountId);
    const developer = await person(h.db, 'dev');
    await addSeat(h.db, owner.accountId, developer, 'developer');
    as(developer);
    expect((await get(site.id)).status).toBe(403);
    expect((await put(site.id, { enabled: true })).status).toBe(403);

    const manager = await person(h.db, 'scoped');
    await addSeat(h.db, owner.accountId, manager, 'account_manager', [site.id]);
    as(manager);
    expect((await get(outside.id)).status).toBe(404);
    expect((await put(outside.id, { enabled: true })).status).toBe(404);
    expect(h.admins).toBe(0);
    expect(await rows(outside.id)).toEqual([]);
    expect(await rows(site.id)).toEqual([]);
    expect((await put(site.id, { enabled: true })).status).toBe(200);
    expect(await rows(site.id)).toHaveLength(1);
  });
});

describe('what is refused', () => {
  it('R4: another account’s webhook is refused by the app, and by the foreign key without it', async () => {
    const other = await webhook(stranger.accountId, theirs.id);
    const res = await put(site.id, { enabled: true, webhookDestinationId: other });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: 'webhook_unknown' });
    expect(await rows(site.id)).toEqual([]);
    await expect(
      h.db.query(
        `insert into public.client_alert_routes (account_id, site_id, webhook_destination_id)
         values ($1, $2, $3)`,
        [owner.accountId, site.id, other],
      ),
    ).rejects.toThrow(/client_alert_routes_webhook_account_fkey/);
  });

  it('another client’s webhook of the same account is refused; the account’s own is linked', async () => {
    const neighbour = await keptSite(h.db, owner.accountId);
    const id = await webhook(owner.accountId, neighbour.id);
    expect((await put(site.id, { webhookDestinationId: id })).status).toBe(400);
    const shared = await webhook(owner.accountId, null);
    expect((await put(site.id, { webhookDestinationId: shared })).status).toBe(200);
    expect((await put(site.id, { clearWebhook: true })).status).toBe(200);
    expect((await rows(site.id))[0]).toMatchObject({ webhook_destination_id: null });
    // Unlinked, and still the account's, with its secrets.
    expect(await count(`public.webhook_destinations where id = '${shared}'`)).toBe(1);
  });

  it.each([
    ['a malformed email', { contacts: ['nope'] }],
    ['an email over 254 characters', { contacts: [`${'a'.repeat(250)}@b.example`] }],
    ['eleven contacts', { contacts: Array.from({ length: 11 }, (_, i) => `p${i}@b.example`) }],
    ['an injected header', { contacts: ['a@b.example\r\nBcc: x@y.example'] }],
  ])('R7: %s is a 400, and nothing is saved', async (_name, body) => {
    const res = await put(site.id, { enabled: true, ...body });
    expect(res.status).toBe(400);
    expect(await rows(site.id)).toEqual([]);
    expect(h.admins).toBe(0);
  });

  it('R8: a Slack address off Slack’s webhook host, or one that resolves privately, is a 400', async () => {
    const bad = await put(site.id, {
      enabled: true,
      slackWebhookUrl: 'https://hooks.slack.com.evil.example/services/T0/B0/x',
    });
    expect(bad.status).toBe(400);
    h.resolved = ['169.254.169.254'];
    const inside = await put(site.id, { enabled: true, slackWebhookUrl: SLACK });
    expect(inside.status).toBe(400);
    expect(await inside.json()).toEqual({ code: 'slack_address_refused' });
    const hook = await put(site.id, { enabled: true, webhookUrl: HOOK });
    expect(await hook.json()).toEqual({ code: 'webhook_address_refused' });
    expect(await rows(site.id)).toEqual([]);
    expect(h.admins).toBe(0);
  });
});

describe('addresses', () => {
  it('R9: a stored address is in the Vault, and no answer holds it or its secret’s id', async () => {
    const res = await put(site.id, {
      enabled: true,
      slackWebhookUrl: SLACK,
      slackLabel: '#client',
      webhookUrl: HOOK,
    });
    expect(res.status).toBe(200);
    const texts = [await res.text(), await (await get(site.id)).text()];
    const ids = await h.db.query<{
      a: string;
      b: string;
      c: string;
      slack: boolean;
      hook: boolean;
    }>(
      `select r.slack_vault_secret_id a, w.url_vault_secret_id b, w.signing_vault_secret_id c,
              (select secret from vault.secrets where id = r.slack_vault_secret_id) = $2 slack,
              (select secret from vault.secrets where id = w.url_vault_secret_id) = $3 hook
         from public.client_alert_routes r
         join public.webhook_destinations w on w.id = r.webhook_destination_id
        where r.site_id = $1`,
      [site.id, SLACK, HOOK],
    );
    const { a, b, c, slack, hook } = ids.rows[0]!;
    expect([slack, hook]).toEqual([true, true]);
    for (const text of texts) {
      expect(JSON.parse(text).route).toEqual({
        enabled: true,
        contacts: [],
        slackLast4: '1234',
        slackLabel: '#client',
        webhookHost: 'hooks.client.example',
      });
      for (const secret of [SLACK, HOOK, a, b, c, '/services/', 'vault'])
        expect(text.includes(secret)).toBe(false);
    }
  });

  it('keeps, replaces and clears each address, in the Vault alone and in one secret each', async () => {
    const before = await count('vault.secrets');
    const logged: string[] = [];
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const)
      vi.spyOn(console, m).mockImplementation((...a) => void logged.push(a.map(String).join(' ')));
    const answers: string[] = [];
    const save = async (body: Record<string, unknown>) => {
      const res = await put(site.id, body);
      expect(res.status).toBe(200);
      answers.push(await res.text());
      return JSON.parse(answers.at(-1)!).route as Record<string, unknown>;
    };

    await save({ enabled: true, slackWebhookUrl: SLACK, slackLabel: '#one', webhookUrl: HOOK });
    const first = await held(site.id, SLACK, HOOK);
    expect([first.slack, first.hook]).toEqual([true, true]);
    expect(/^[\w-]{43}$/.test(first.signing!)).toBe(true);
    const [row] = await rows(site.id);
    expect(await count('vault.secrets')).toBe(before + 3);

    // Kept: neither address is sent.
    expect(await save({ contacts: ['a@b.example'] })).toEqual({
      enabled: true,
      contacts: ['a@b.example'],
      slackLast4: '1234',
      slackLabel: '#one',
      webhookHost: 'hooks.client.example',
    });
    const kept = await held(site.id, SLACK, HOOK);
    expect([kept.slack, kept.hook, kept.signing === first.signing]).toEqual([true, true, true]);

    // Replaced: the same destination and secrets, with new text; the signing secret stays.
    expect(
      await save({ slackWebhookUrl: SLACK_2, slackLabel: '#two', webhookUrl: HOOK_2 }),
    ).toEqual({
      enabled: true,
      contacts: ['a@b.example'],
      slackLast4: '5678',
      slackLabel: '#two',
      webhookHost: 'second.client.example',
    });
    const second = await held(site.id, SLACK_2, HOOK_2);
    expect([second.slack, second.hook, second.signing === first.signing]).toEqual([
      true,
      true,
      true,
    ]);
    expect((await rows(site.id))[0]!.webhook_destination_id).toBe(row!.webhook_destination_id);
    expect(await count('vault.secrets')).toBe(before + 3);
    for (const text of [SLACK, SLACK_2, HOOK, HOOK_2, first.signing!])
      expect(await inTables(text)).toBe(false);

    // Cleared one at a time: each takes its own secrets and leaves the other's.
    expect(await save({ clearSlack: true })).toMatchObject({
      slackLast4: null,
      slackLabel: null,
      webhookHost: 'second.client.example',
    });
    expect(await count('vault.secrets')).toBe(before + 2);
    expect(await save({ clearWebhook: true })).toMatchObject({ webhookHost: null });
    expect(await count('vault.secrets')).toBe(before);

    vi.restoreAllMocks();
    for (const text of [...answers, ...logged])
      for (const secret of [SLACK, SLACK_2, HOOK, HOOK_2, first.signing!, '/services/', '/in/'])
        expect(text.includes(secret)).toBe(false);
  });

  it('the form’s two ticks clear both, with a stored channel name still in its field', async () => {
    const before = await count('vault.secrets');
    await put(site.id, {
      enabled: true,
      slackWebhookUrl: SLACK,
      slackLabel: '#client',
      webhookUrl: HOOK,
    });
    const fields = await submitted(site.id, { clearSlack: 'on', clearWebhook: 'on' });
    expect(fields).toMatchObject({ enabled: 'on', slackLabel: '#client' });
    const res = await form(site.id, fields);
    expect(res.headers.get('location')).toBe('/settings/integrations?saved=1');
    expect((await rows(site.id))[0]).toMatchObject({
      enabled: true,
      slack_last4: null,
      slack_channel_label: null,
      webhook_destination_id: null,
    });
    expect(await count('vault.secrets')).toBe(before);
  });

  it('a client’s own webhook takes the place of the account’s, which stays as it was', async () => {
    const shared = await webhook(owner.accountId, null);
    await put(site.id, { enabled: true, webhookDestinationId: shared });
    expect((await put(site.id, { webhookUrl: HOOK })).status).toBe(200);
    const own = (await rows(site.id))[0]!.webhook_destination_id;
    expect(own === null || own === shared).toBe(false);
    expect(
      await count(
        `public.webhook_destinations where id = '${shared}' and url_host = 'hooks.stored.example'`,
      ),
    ).toBe(1);
  });

  it('a channel name needs a Slack address: without one the save is a 400 and writes nothing', async () => {
    const res = await put(site.id, { enabled: true, slackLabel: '#client', webhookUrl: HOOK });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: 'invalid' });
    expect(await rows(site.id)).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it('an emptied channel name stays: the function has no way to clear one alone', async () => {
    await put(site.id, { enabled: true, slackWebhookUrl: SLACK, slackLabel: '#client' });
    expect((await form(site.id, await submitted(site.id, { slackLabel: '' }))).status).toBe(303);
    expect((await rows(site.id))[0]).toMatchObject({ slack_channel_label: '#client' });
  });

  it('a webhook address only the database refuses is a 400, and nothing is saved', async () => {
    const res = await put(site.id, { enabled: true, webhookUrl: 'https://a!b.client.example/in' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: 'webhook_address_refused' });
    expect(sent()).toEqual(['save_webhook_destination']);
    expect(await rows(site.id)).toEqual([]);
  });
});

describe('without a database function', () => {
  const counts = async () => [
    await count('public.client_alert_routes'),
    await count('public.webhook_destinations'),
    await count('vault.secrets'),
  ];

  it.each([
    ['contacts alone', { contacts: ['a@b.example'] }],
    ['a Slack address', { slackWebhookUrl: SLACK }],
    ['a new webhook address', { webhookUrl: HOOK }],
  ])('save_client_alert_route: %s is a 503 and leaves nothing behind', async (_name, body) => {
    const before = await counts();
    await without('save_client_alert_route', async () => {
      const res = await put(site.id, { enabled: true, ...body });
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ code: 'address_unavailable' });
    });
    expect(await counts()).toEqual(before);
  });

  it('save_webhook_destination: a webhook address is a 503, and the route is not written', async () => {
    const before = await counts();
    await without('save_webhook_destination', async () => {
      const res = await form(site.id, { enabled: 'on', webhookUrl: HOOK });
      expect(res.headers.get('location')).toContain('error=address_unavailable');
    });
    expect(sent()).toEqual(['save_webhook_destination']);
    expect(await counts()).toEqual(before);
  });
});

describe('every save is save_client_alert_route', () => {
  it('from the live form and from a JSON PUT, and the reloaded form holds what was saved', async () => {
    const typed = {
      enabled: 'on',
      contacts: 'a@b.example, c@d.example',
      slackWebhookUrl: SLACK,
      slackLabel: '#client',
      webhookUrl: HOOK,
    };
    const first = await submitted(site.id, typed);
    expect(first).toMatchObject({ _method: 'PUT' });
    as(owner);
    expect((await form(site.id, first)).status).toBe(303);
    expect(sent()).toEqual(['save_webhook_destination', 'save_client_alert_route']);
    expect(await submitted(site.id)).toEqual({
      _method: 'PUT',
      ...typed,
      slackWebhookUrl: '',
      webhookUrl: '',
    });

    as(owner);
    expect((await put(site.id, { enabled: false, contacts: [] })).status).toBe(200);
    expect(sent()).toEqual(['save_client_alert_route']);
    expect(await submitted(site.id)).not.toHaveProperty('enabled');
    expect(await rows(site.id)).toHaveLength(1);
  });

  it('asks 5 database requests for a form’s contacts alone, and 7 or 8 with a webhook address', async () => {
    const asks = async (save: () => Promise<Response>) => {
      as(owner);
      const res = await save();
      expect([200, 303]).toContain(res.status);
      return { session: h.asked.length, service: h.sent.length };
    };
    const typed = (over: Record<string, string>) => ({
      enabled: 'on',
      contacts: 'a@b.example',
      slackWebhookUrl: '',
      slackLabel: '',
      webhookUrl: '',
      ...over,
    });
    // The site, the seat, the role and the plan are four of the session's.
    expect(await asks(() => form(site.id, typed({})))).toEqual({ session: 4, service: 1 });
    expect(await asks(() => form(site.id, typed({ slackWebhookUrl: SLACK })))).toEqual({
      session: 4,
      service: 1,
    });
    expect(
      await asks(() => form(site.id, typed({ slackWebhookUrl: SLACK, webhookUrl: HOOK }))),
    ).toEqual({ session: 5, service: 2 });
    // A name sent with no address is checked against the stored route first.
    expect(await asks(() => form(site.id, typed({ slackLabel: '#client' })))).toEqual({
      session: 5,
      service: 1,
    });
    expect(
      await asks(() => form(site.id, typed({ slackLabel: '#client', webhookUrl: HOOK_2 }))),
    ).toEqual({ session: 6, service: 2 });
    expect(await asks(() => form(site.id, typed({ clearWebhook: 'on' })))).toEqual({
      session: 5,
      service: 2,
    });
    // A JSON save also answers with the route it reads back.
    expect(await asks(() => put(site.id, { enabled: true, contacts: [] }))).toEqual({
      session: 5,
      service: 1,
    });
  });
});

describe('the form', () => {
  it('saves and goes back to Integrations; a refused one goes back to the open form', async () => {
    const ok = await form(site.id, {
      enabled: 'on',
      contacts: 'a@b.example, c@d.example',
      slackWebhookUrl: '',
      slackLabel: '',
      webhookUrl: '',
    });
    expect([ok.status, ok.headers.get('location')]).toEqual([
      303,
      '/settings/integrations?saved=1',
    ]);
    expect((await rows(site.id))[0]).toMatchObject({
      enabled: true,
      email_recipients: ['a@b.example', 'c@d.example'],
    });
    const no = await form(site.id, { contacts: 'nope' });
    expect(no.headers.get('location')).toBe(
      `/settings/integrations?client=${site.id}&error=invalid#client-route`,
    );
    expect((await rows(site.id))[0]).toMatchObject({ enabled: true });
  });

  it('a POST that does not name PUT changes nothing', async () => {
    const res = await form(site.id, { _method: 'DELETE', enabled: 'on' });
    expect(res.headers.get('location')).toContain('error=method_not_allowed');
    expect(await rows(site.id)).toEqual([]);
  });
});
