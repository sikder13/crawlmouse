/**
 * /api/sites/[id]/alert-route (issue #647) on PGlite with every migration and the routing schema
 * applied. The name lookup is a stand-in, so nothing here reaches a network, and an assertion on a
 * stored address compares inside the database or as a boolean, so no address is printed.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  admins: 0,
  resolved: ['93.184.215.14'] as string[],
  fetched: 0,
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
  return { supabaseServer: async () => sessionOver(h.db, h.user) };
});
vi.mock('@/lib/supabase/admin', async () => {
  const { adminOver } = await import('@/lib/v2/account/sites-test-support');
  return {
    supabaseAdmin: () => {
      h.admins += 1;
      return adminOver(h.db);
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
import { ADDRESS_FUNCTION, ROUTING_TABLES } from '@/lib/v2/agency/test-support/routing-schema';
import { GET, POST, PUT } from './route';

const ORIGIN = 'https://crawlmouse.com';
const SLACK = 'https://hooks.slack.com/services/T0/B0/test1234';
const HOOK = 'https://hooks.client.example/in/abcd';

let owner: Person;
let stranger: Person;
let site: { id: string; host: string };
let theirs: { id: string; host: string };

const as = (p: Pick<Person, 'id' | 'email'> | null) => {
  h.user = p && { id: p.id, email: p.email };
  h.admins = 0;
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

/** A stored webhook of an account; its two secrets are in the Vault stand-in. */
async function webhook(accountId: string, siteId: string | null): Promise<string> {
  const { rows: made } = await h.db.query<{ id: string }>(
    `insert into public.webhook_destinations
       (account_id, site_id, label, url_vault_secret_id, signing_vault_secret_id, url_host, url_last4)
     values ($1, $2, 'w', vault.create_secret('stored-a'), vault.create_secret('stored-b'),
             'hooks.stored.example', 'wxyz') returning id`,
    [accountId, siteId],
  );
  return made[0]!.id;
}

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  await h.db.exec(ROUTING_TABLES);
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
  await h.db.exec(ADDRESS_FUNCTION);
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
    // Unlinked, and still the account's.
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

  it('disconnecting removes the client’s own addresses and their secrets', async () => {
    const before = await count('vault.secrets');
    await put(site.id, { enabled: true, slackWebhookUrl: SLACK, webhookUrl: HOOK });
    expect(await count('vault.secrets')).toBe(before + 3);
    const res = await form(site.id, { enabled: 'on', clearSlack: 'on', clearWebhook: 'on' });
    expect(res.headers.get('location')).toBe('/settings/integrations?saved=1');
    expect((await rows(site.id))[0]).toMatchObject({
      enabled: true,
      slack_last4: null,
      webhook_destination_id: null,
    });
    expect(await count('vault.secrets')).toBe(before);
  });

  it('without the database function, a save with an address is a 503 and changes nothing', async () => {
    await h.db.exec(
      `drop function public.set_client_route_addresses(uuid, uuid, text, text, boolean)`,
    );
    const res = await put(site.id, {
      enabled: true,
      contacts: ['a@b.example'],
      slackWebhookUrl: SLACK,
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ code: 'address_unavailable' });
    expect(await rows(site.id)).toEqual([]);
    expect((await put(site.id, { enabled: true, contacts: ['a@b.example'] })).status).toBe(200);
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
