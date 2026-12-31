import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebhookDeps, WebhookRetry } from '@/lib/v2/monitor/webhook';
import type { PostWebhook } from '@/lib/v2/monitor/webhook-post';
import type { VaultRefusal, WebhookVault } from '@/lib/v2/monitor/webhook-vault';

// /api/integrations/webhook (issue #659) over PGlite: every migration, then the issue's two tables. The
// caller's session is the PostgREST stand-in signed in as them, the service role is the stand-in as
// service_role. The Vault is in memory, DNS is a function, and the receiver is on this machine.

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  log: [] as string[],
  dns: [] as string[],
  /** Runs while a host is being resolved. */
  resolving: async (): Promise<void> => undefined,
  vault: null as unknown as WebhookVault,
  post: null as unknown as PostWebhook,
  retries: [] as WebhookRetry[],
  counted: new Map<string, number>(),
  /** Each table query and function call a request makes, by its table or function. */
  calls: [] as string[],
}));

vi.mock('@/__tests__/helpers/postgrest-pglite', async (original) => {
  const real = await original<typeof import('@/__tests__/helpers/postgrest-pglite')>();
  return {
    ...real,
    postgrestOver: (...args: Parameters<typeof real.postgrestOver>) => {
      const client = real.postgrestOver(...args);
      return {
        ...client,
        from: (...a: Parameters<typeof client.from>) => (h.calls.push(a[0]), client.from(...a)),
        rpc: (...a: Parameters<typeof client.rpc>) => (h.calls.push(a[0]), client.rpc(...a)),
      };
    },
  };
});

vi.mock('@/lib/supabase/server', async () => {
  const { postgrestOver } = await import('@/__tests__/helpers/postgrest-pglite');
  return {
    supabaseServer: async () => {
      h.log.push('session');
      return {
        ...postgrestOver(h.db, h.user ? { as: { userId: h.user.id } } : {}),
        auth: { getUser: async () => ({ data: { user: h.user }, error: null }) },
      };
    },
  };
});
vi.mock('@/lib/supabase/admin', async () => {
  const { postgrestOver } = await import('@/__tests__/helpers/postgrest-pglite');
  return {
    supabaseAdmin: () => {
      h.log.push('supabaseAdmin');
      return postgrestOver(h.db);
    },
  };
});
vi.mock('@/lib/v2/account/viewer', async () => {
  const { postgrestOver } = await import('@/__tests__/helpers/postgrest-pglite');
  const { readViewer } = await import('@/lib/v2/account/viewer-read');
  return {
    loadViewer: async () =>
      readViewer(
        {
          session: postgrestOver(h.db, { as: { userId: h.user!.id } }),
          admin: postgrestOver(h.db),
          now: () => new Date(),
        },
        h.user!,
      ),
  };
});
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async (
    key: string,
    limit: number,
    _ms: number,
    opts: { failClosed?: boolean },
  ) => {
    expect(opts).toEqual({ failClosed: true });
    h.counted.set(key, (h.counted.get(key) ?? 0) + 1);
    return { allowed: h.counted.get(key)! <= limit };
  },
}));
vi.mock('@/lib/v2/monitor/webhook-post', async (original) => {
  const real = await original<typeof import('@/lib/v2/monitor/webhook-post')>();
  return {
    ...real,
    hostResolver: () =>
      real.hostResolver(async () => {
        await h.resolving();
        return h.dns;
      }),
  };
});
vi.mock('@/lib/v2/monitor/webhook-wiring', async (original) => {
  const real = await original<typeof import('@/lib/v2/monitor/webhook-wiring')>();
  return {
    webhookDeps: (...args: Parameters<typeof real.webhookDeps>): WebhookDeps => ({
      ...real.webhookDeps(...args),
      vault: h.vault,
      post: (...a) => h.post(...a),
      scheduler: { schedule: async (r) => void h.retries.push(r) },
      log: () => undefined,
    }),
  };
});

import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import { personalAccount, signUp } from '@/__tests__/helpers/v2-check-tables';
import { PUBLIC_IP, receiver } from '@/lib/v2/monitor/test-support/webhook-receiver';
import { addWebhookTables, memoryVault } from '@/lib/v2/monitor/test-support/webhook-world';
import { webhookPoster } from '@/lib/v2/monitor/webhook-post';
import { verifyWebhook } from '@/lib/v2/monitor/webhook-sign';
import { supabaseWebhookVault, WebhookVaultRefused } from '@/lib/v2/monitor/webhook-vault';
import { DELETE, GET, POST, PUT } from './route';

const ORIGIN = 'https://crawlmouse.com';
const PATH = `${ORIGIN}/api/integrations/webhook`;
const HOOK = 'https://receiver.lab.crawlmouse.com/in/path-value?key=query-value';

let mem: ReturnType<typeof memoryVault>;
beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  await addWebhookTables(h.db);
  mem = memoryVault(() => h.db);
}, 300_000);
afterAll(async () => h.db.close());

beforeEach(() => {
  h.user = null;
  h.log.length = 0;
  h.dns = [PUBLIC_IP];
  h.resolving = async () => undefined;
  h.vault = mem.vault;
  h.post = async () => ({ ok: true, httpStatus: 200 });
  h.retries.length = 0;
  h.counted.clear();
  h.calls.length = 0;
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', '1');
  vi.stubEnv('V2_SPRINT_PREVIEW_USERS', '');
  vi.stubEnv('TRIAL_LEDGER_PEPPER', 'p'.repeat(32));
});

type Body = Record<string, unknown>;
const send = (method: string, body: unknown = {}, query = '') =>
  new Request(`${PATH}${query}`, {
    method,
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
  });
const call = {
  GET: (b: Body = {}) =>
    GET(send('GET', null, Object.keys(b).length ? `?${new URLSearchParams(b as never)}` : '')),
  PUT: (b: Body = {}) => PUT(send('PUT', { url: HOOK, ...b })),
  POST: (b: Body = {}) => POST(send('POST', b)),
  DELETE: (b: Body = {}) => DELETE(send('DELETE', b)),
};
type Verb = keyof typeof call;
const VERBS = Object.keys(call) as Verb[];

const run = async (sql: string, params: unknown[] = []) =>
  (await h.db.query<Record<string, unknown>>(sql, params)).rows;
/** Every row the route could write, to compare before and after. */
const stored = async () => ({
  destinations: await run(`select * from public.webhook_destinations order by id`),
  deliveries: await run(`select * from public.incident_deliveries order by id`),
  secrets: [...mem.secrets],
});

async function owner(tier: 'free' | 'pro' | 'agency' = 'pro') {
  const email = `${randomUUID()}@example.com`;
  const id = await signUp(h.db, email);
  const { accountId } = await personalAccount(h.db, id);
  await run(
    `update public.accounts set state = $2, tier = $2, trial_variant = null, trial_ends_at = null,
       current_subscription_id = $3,
       state_history = state_history || jsonb_build_object('state', $2::text, 'since', now()) where id = $1`,
    [accountId, tier, tier === 'free' ? null : `sub_${accountId}`],
  );
  const site = async () =>
    (
      await run(`insert into public.sites (account_id, host) values ($1, $2) returning id`, [
        accountId,
        `${randomUUID().slice(0, 8)}.lab.crawlmouse.com`,
      ])
    )[0]!.id as string;
  return { user: { id, email }, accountId, siteId: await site(), site };
}

/** The account's paid plan ends. Its webhooks stay. */
const downgrade = (accountId: string) =>
  run(
    `update public.accounts set state = 'free', tier = 'free', current_subscription_id = null,
       site_limit = 1, seat_limit = 1, competitor_limit = 0,
       state_history = state_history || jsonb_build_array(jsonb_build_object('state', 'free', 'since',
         greatest(now(), (state_history -> -1 ->> 'since')::timestamptz + interval '1 millisecond')::text))
     where id = $1`,
    [accountId],
  );

/** A person with a seat on the account, acting in it; scoped to `sites` when given. */
async function seated(accountId: string, role: 'developer' | 'account_manager', sites?: string[]) {
  const guest = await owner('free');
  const seat = randomUUID();
  await run(
    `insert into public.seats (id, account_id, user_id, invited_email, role, status, accepted_at, client_scope_all)
     values ($1, $2, $3, $4, $5, 'active', now(), $6)`,
    [seat, accountId, guest.user.id, guest.user.email, role, sites === undefined],
  );
  for (const site of sites ?? []) {
    await run(`insert into public.seat_sites (seat_id, site_id, account_id) values ($1, $2, $3)`, [
      seat,
      site,
      accountId,
    ]);
  }
  await run(`update public.users set default_account_id = $1 where id = $2`, [
    accountId,
    guest.user.id,
  ]);
  return guest.user;
}

const destinationId = async (accountId: string, siteId: string | null = null) =>
  (
    await run(
      `select id from public.webhook_destinations where account_id = $1 and site_id is not distinct from $2`,
      [accountId, siteId],
    )
  )[0]?.id as string;

describe('the switch', () => {
  it('is a 404 on every method with the switch off, and reads and writes nothing', async () => {
    const a = await owner();
    h.user = a.user;
    const before = await stored();
    for (const value of ['', '0', 'on', 'true']) {
      vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', value);
      for (const verb of VERBS) {
        const res = await call[verb]();
        expect([verb, res.status, await res.json()]).toEqual([verb, 404, { code: 'not_found' }]);
      }
    }
    vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', '1');
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    for (const verb of VERBS) expect((await call[verb]()).status).toBe(404);
    expect(h.log).toEqual([]);
    expect(await stored()).toEqual(before);
  });

  it('X9: in preview it is on for a listed user id, and not for an unlisted one or a listed email', async () => {
    const listed = await owner();
    const other = await owner();
    vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', `${listed.user.id},${other.user.email}`);
    const before = await stored();
    for (const user of [null, other.user, { id: other.user.id, email: listed.user.email }]) {
      h.user = user;
      for (const verb of VERBS) expect((await call[verb]()).status).toBe(404);
    }
    expect(h.log).not.toContain('supabaseAdmin');
    expect(await stored()).toEqual(before);
    h.user = listed.user;
    expect((await call.PUT()).status).toBe(201);
    expect(await (await call.POST()).json()).toMatchObject({ test: 'sent' });
  });
});

describe('who may', () => {
  it('an anonymous caller is 401 on every method', async () => {
    for (const verb of VERBS) {
      const res = await call[verb]();
      expect([res.status, await res.json()]).toEqual([401, { code: 'auth_required' }]);
    }
    expect(h.log).not.toContain('supabaseAdmin');
  });

  it('a Free account is 402 on every method but DELETE, with a webhook kept or none, and nothing is saved', async () => {
    const never = await owner('free');
    const kept = await owner();
    h.user = kept.user;
    await call.PUT();
    await downgrade(kept.accountId);
    const before = await stored();
    for (const { user, siteId } of [never, kept]) {
      h.user = user;
      for (const verb of ['GET', 'PUT', 'POST'] as const) {
        for (const target of [{}, { siteId }]) {
          const res = await call[verb](target);
          expect([verb, res.status, await res.json()]).toEqual([
            verb,
            402,
            { code: 'upgrade_required', gate: 'webhook' },
          ]);
        }
      }
    }
    expect(await stored()).toEqual(before);
  });

  it.each(['the account', 'a site', 'its id'])(
    'a Free owner deletes the webhook kept from a paid plan, named by %s, and no other',
    async (by) => {
      const a = await owner();
      h.user = a.user;
      await call.PUT();
      await call.PUT({ siteId: a.siteId });
      const wide = await destinationId(a.accountId);
      const own = await destinationId(a.accountId, a.siteId);
      await downgrade(a.accountId);
      const [target, gone, left] = {
        'the account': [{}, wide, own] as const,
        'a site': [{ siteId: a.siteId }, own, wide] as const,
        'its id': [{ destinationId: own }, own, wide] as const,
      }[by]!;
      const res = await call.DELETE(target);
      expect([res.status, await res.json()]).toEqual([200, { webhook: null }]);
      const ids = await run(`select id from public.webhook_destinations where account_id = $1`, [
        a.accountId,
      ]);
      expect(ids).toEqual([{ id: left }]);
      expect(gone).not.toBe(left);
      const again = await call.DELETE(target);
      expect([again.status, await again.json()]).toEqual([404, { code: 'not_found' }]);
    },
  );

  it('on Free, DELETE is still refused to everyone who could not delete it on a paid plan', async () => {
    const a = await owner('agency');
    const outside = await a.site();
    h.user = a.user;
    await call.PUT();
    await call.PUT({ siteId: outside });
    const wide = { destinationId: await destinationId(a.accountId) };
    const out = { destinationId: await destinationId(a.accountId, outside) };
    const developer = await seated(a.accountId, 'developer');
    const scoped = await seated(a.accountId, 'account_manager', [a.siteId]);
    const other = await owner('free');
    await downgrade(a.accountId);
    const before = await stored();
    type User = { id: string; email: string } | null;
    const refused = async (user: User, target: Body, status: number, code: string) => {
      h.user = user;
      const res = await call.DELETE(target);
      expect([target, res.status, await res.json()]).toEqual([target, status, { code }]);
    };

    await refused(null, wide, 401, 'auth_required');
    await refused(developer, {}, 403, 'role_refused');
    await refused(developer, wide, 403, 'role_refused');
    await refused(scoped, {}, 403, 'scoped_seat');
    for (const target of [wide, out, { siteId: outside }]) {
      await refused(scoped, target, 404, 'not_found');
      await refused(other.user, target, 404, 'not_found');
    }
    await refused(other.user, {}, 404, 'not_found');
    await refused(a.user, { destinationId: randomUUID() }, 404, 'not_found');
    await refused(a.user, { accountId: a.accountId }, 400, 'invalid');

    vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', other.user.id);
    for (const user of [null, a.user]) await refused(user, wide, 404, 'not_found');
    vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', '');
    for (const user of [null, a.user]) await refused(user, wide, 404, 'not_found');
    expect(await stored()).toEqual(before);
  });

  it('a developer seat is 403 role_refused on every method, and nothing is written', async () => {
    const a = await owner('agency');
    h.user = a.user;
    await call.PUT();
    const before = await stored();
    h.user = await seated(a.accountId, 'developer');
    for (const verb of VERBS) {
      const res = await call[verb]();
      expect([res.status, await res.json()]).toEqual([403, { code: 'role_refused' }]);
    }
    expect(await stored()).toEqual(before);
  });

  it.each(['pro', 'agency', 'account_manager'] as const)(
    'a %s owner or an account manager may use every method',
    async (who) => {
      const a = await owner(who === 'pro' ? 'pro' : 'agency');
      h.user = who === 'account_manager' ? await seated(a.accountId, who) : a.user;
      for (const target of [{}, { siteId: a.siteId }]) {
        expect((await call.PUT(target)).status).toBe(201);
        expect((await call.GET(target)).status).toBe(200);
        expect((await call.POST(target)).status).toBe(200);
        expect((await call.DELETE(target)).status).toBe(200);
      }
      expect(await destinationId(a.accountId)).toBeUndefined();
    },
  );

  it('another account’s site or webhook is the same 404 as one that does not exist, and is not touched', async () => {
    const mine = await owner();
    const theirs = await owner();
    h.user = theirs.user;
    await call.PUT();
    await call.PUT({ siteId: theirs.siteId });
    const ids = [
      { siteId: theirs.siteId },
      { destinationId: await destinationId(theirs.accountId) },
      { destinationId: await destinationId(theirs.accountId, theirs.siteId) },
      { siteId: randomUUID() },
      { destinationId: randomUUID() },
    ];
    const before = await stored();
    h.user = mine.user;
    for (const target of ids) {
      for (const verb of VERBS) {
        const res = await call[verb](target);
        expect([res.status, await res.json()]).toEqual([404, { code: 'not_found' }]);
      }
    }
    expect(await stored()).toEqual(before);
    expect(await (await call.GET()).json()).toEqual({ account: null, sites: {} });
  });

  it('a manager scoped to some sites has those sites’ webhooks, not another site’s or the account-wide one', async () => {
    const a = await owner('agency');
    const outside = await a.site();
    h.user = a.user;
    await call.PUT({ label: 'Everything' });
    await call.PUT({ siteId: outside, label: 'Outside' });
    const wide = await destinationId(a.accountId);
    const out = await destinationId(a.accountId, outside);
    const before = await stored();
    h.user = await seated(a.accountId, 'account_manager', [a.siteId]);
    for (const verb of VERBS) {
      for (const target of [{ siteId: outside }, { destinationId: out }, { destinationId: wide }]) {
        expect((await call[verb](target)).status).toBe(404);
      }
    }
    for (const verb of ['PUT', 'POST', 'DELETE'] as const) {
      const res = await call[verb]();
      expect([res.status, await res.json()]).toEqual([403, { code: 'scoped_seat' }]);
    }
    expect(await stored()).toEqual(before);
    expect((await call.PUT({ siteId: a.siteId, label: 'Inside' })).status).toBe(201);
    const seen = await (await call.GET()).json();
    expect(Object.keys(seen)).toEqual(['sites']);
    expect(Object.keys(seen.sites)).toEqual([a.siteId]);
  });

  it('a removed site is a 404', async () => {
    const a = await owner();
    h.user = a.user;
    await run(`update public.sites set removed_at = now() where id = $1`, [a.siteId]);
    for (const verb of VERBS) expect((await call[verb]({ siteId: a.siteId })).status).toBe(404);
  });
});

describe('what may be asked', () => {
  it.each([
    ['an account id', { accountId: randomUUID() }],
    ['a Vault id', { url_vault_secret_id: randomUUID() }],
    ['a signing secret', { signingSecret: 'chosen' }],
    ['a site and a destination', { siteId: randomUUID(), destinationId: randomUUID() }],
    ['a malformed site id', { siteId: 'x' }],
  ])('refuses %s on every method with 400, and writes nothing', async (_, extra) => {
    const a = await owner();
    h.user = a.user;
    const before = await stored();
    for (const verb of VERBS) {
      const res = await call[verb](extra);
      expect([verb, res.status, await res.json()]).toEqual([verb, 400, { code: 'invalid' }]);
    }
    expect(await stored()).toEqual(before);
  });

  it.each([
    ['an empty label', { label: ' ' }],
    ['a long label', { label: 'x'.repeat(121) }],
    ['a label with a line break', { label: 'a\nb' }],
    ['an unknown level', { minLevel: 'all' }],
    ['a string for a switch', { enabled: 'true' }],
    ['rotateSecret false', { rotateSecret: false }],
  ])('refuses %s', async (_, extra) => {
    h.user = (await owner()).user;
    expect((await call.PUT(extra)).status).toBe(400);
  });

  it('refuses a form, a body that is no object, a change of nothing and a first save with no URL', async () => {
    h.user = (await owner()).user;
    const form = new Request(PATH, {
      method: 'PUT',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `url=${encodeURIComponent(HOOK)}`,
    });
    expect((await PUT(form)).status).toBe(400);
    expect((await PUT(send('PUT', [HOOK]))).status).toBe(400);
    expect((await PUT(send('PUT', {}))).status).toBe(400);
    const res = await PUT(send('PUT', { label: 'No URL' }));
    expect([res.status, await res.json()]).toEqual([400, { code: 'invalid', field: 'url' }]);
  });

  it.each([
    ['http://receiver.lab.crawlmouse.com/', [PUBLIC_IP], 'not_https'],
    ['https://127.0.0.1/', [PUBLIC_IP], 'ip_address'],
    ['https://user:pass@receiver.lab.crawlmouse.com/', [PUBLIC_IP], 'credentials'],
    [HOOK, ['10.0.0.1'], 'address_refused'],
    [HOOK, [PUBLIC_IP, '169.254.169.254'], 'address_refused'],
    [HOOK, [], 'dns_failed'],
  ])('refuses %s resolving to %j, plainly, and saves nothing', async (url, dns, reason) => {
    h.user = (await owner()).user;
    h.dns = dns;
    const before = await stored();
    const res = await call.PUT({ url });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({ code: 'webhook_url_refused', reason, message: expect.any(String) });
    expect(body.message).not.toMatch(/ENOTFOUND|getaddrinfo|Error|\d+\.\d+/);
    expect(await stored()).toEqual(before);
  });
});

describe('what is saved and shown', () => {
  const VIEW = {
    url_host: 'receiver.lab.crawlmouse.com',
    url_last4: 'alue',
    label: 'Ops',
    status: 'on',
    include_recovery: true,
  };

  it.each([true, false])(
    'every answer that shows a webhook has the stored include_recovery, here %s, and one with none stays null',
    async (value) => {
      const a = await owner();
      h.user = a.user;
      expect(await (await call.GET()).json()).toEqual({ account: null, sites: {} });
      expect(await (await call.GET({ siteId: a.siteId })).json()).toEqual({ webhook: null });

      const saved = async (accountId: string, siteId: string | null) =>
        (
          await run(
            `select include_recovery from public.webhook_destinations
              where account_id = $1 and site_id is not distinct from $2`,
            [accountId, siteId],
          )
        )[0]!.include_recovery;
      for (const target of [{}, { siteId: a.siteId }]) {
        const siteId = 'siteId' in target ? a.siteId : null;
        const shows = async (res: Response, status: number, want: boolean, secret: boolean) => {
          const body = await res.json();
          expect([res.status, body.webhook.include_recovery]).toEqual([status, want]);
          expect('signing_secret' in body).toBe(secret);
          expect(await saved(a.accountId, siteId)).toBe(want);
        };
        const put = (change: Body) => PUT(send('PUT', { ...target, ...change }));
        await shows(await put({ url: HOOK, includeRecovery: !value }), 201, !value, true);
        await shows(await put({ includeRecovery: value }), 200, value, false);
        await shows(await put({ label: 'Left out' }), 200, value, false);
        await shows(await put({ rotateSecret: true }), 200, value, true);
        await shows(await put({ label: 'Both', rotateSecret: true }), 200, value, true);
        await shows(await call.POST(target), 200, value, false);
      }
      const VIEWED = { ...VIEW, label: 'Both', include_recovery: value };
      expect(await (await call.GET({ siteId: a.siteId })).json()).toEqual({ webhook: VIEWED });
      expect(await (await call.GET()).json()).toEqual({
        account: VIEWED,
        sites: { [a.siteId]: VIEWED },
      });
      expect(await (await call.DELETE()).json()).toEqual({ webhook: null });
    },
  );

  it('K1: the secret is in the answers to creation and rotation alone, and no answer holds the URL or a Vault id', async () => {
    const a = await owner();
    h.user = a.user;
    const texts: string[] = [];
    const said = async (res: Response) => {
      expect(res.headers.get('cache-control')).toBe('no-store');
      texts.push(await res.clone().text());
      return res.json();
    };
    const made = await said(await call.PUT({ label: 'Ops' }));
    expect(made).toEqual({
      webhook: VIEW,
      signing_secret: expect.stringMatching(/^cmwh_[\w-]{43}$/),
    });
    const rotated = await said(await PUT(send('PUT', { rotateSecret: true })));
    expect(rotated.signing_secret).toMatch(/^cmwh_/);
    expect(rotated.signing_secret).not.toBe(made.signing_secret);
    expect(mem.secrets.get(await destinationId(a.accountId))).toEqual({
      url: HOOK,
      signingSecret: rotated.signing_secret,
    });
    const vaultIds = (
      await run(
        `select url_vault_secret_id u, signing_vault_secret_id s from public.webhook_destinations where account_id = $1`,
        [a.accountId],
      )
    )[0]!;
    texts.length = 0;

    expect(await said(await call.PUT())).toEqual({ webhook: VIEW });
    expect(await said(await PUT(send('PUT', { minLevel: 'urgent' })))).toEqual({ webhook: VIEW });
    expect(await said(await call.PUT({ siteId: a.siteId, label: 'Site' }))).toHaveProperty(
      'signing_secret',
    );
    texts.pop();
    expect(await said(await call.GET())).toEqual({
      account: VIEW,
      sites: { [a.siteId]: { ...VIEW, label: 'Site' } },
    });
    expect(await said(await call.GET({ siteId: a.siteId }))).toEqual({
      webhook: { ...VIEW, label: 'Site' },
    });
    expect(await said(await call.POST())).toEqual({ webhook: VIEW, test: 'sent' });
    h.post = async () => ({
      ok: false,
      httpStatus: 500,
      reason: 'http_error',
      errorCode: 'http_500',
    });
    const failed = await call.POST();
    expect(failed.status).toBe(502);
    texts.push(await failed.text());
    expect(await said(await call.DELETE())).toEqual({ webhook: null });
    const secrets = ['path-value', 'query-value', 'cmwh_', vaultIds.u, vaultIds.s, 'vault'];
    for (const text of texts) for (const s of secrets) expect(text).not.toContain(s as string);
  });

  it('changes only what was sent, and turns a webhook off and on', async () => {
    const a = await owner();
    h.user = a.user;
    await call.PUT({ label: 'Ops', minLevel: 'urgent', includeRecovery: false });
    const secret = mem.secrets.get(await destinationId(a.accountId));
    expect(await (await PUT(send('PUT', { enabled: false }))).json()).toEqual({
      webhook: { ...VIEW, status: 'off', include_recovery: false },
    });
    const off = await call.POST();
    expect([off.status, await off.json()]).toEqual([409, { code: 'webhook_off' }]);
    expect(
      await run(
        `select label, enabled, min_level, include_recovery from public.webhook_destinations where account_id = $1`,
        [a.accountId],
      ),
    ).toEqual([{ label: 'Ops', enabled: false, min_level: 'urgent', include_recovery: false }]);
    expect(mem.secrets.get(await destinationId(a.accountId))).toEqual(secret);
  });

  it.each(['account-wide', 'per-site'])(
    'saving again to the same %s scope changes the webhook it has: 200, the same id, no secret',
    async (kind) => {
      const a = await owner();
      h.user = a.user;
      const siteId = kind === 'per-site' ? a.siteId : null;
      const scope = siteId === null ? {} : { siteId };
      const made = await call.PUT({
        ...scope,
        label: 'Ops',
        enabled: false,
        minLevel: 'urgent',
        includeRecovery: false,
      });
      expect(made.status).toBe(201);
      const { signing_secret } = await made.json();
      const id = await destinationId(a.accountId, siteId);

      const url = 'https://other.lab.crawlmouse.com/in/path-moved';
      const again = await call.PUT({ ...scope, url });
      expect(again.status).toBe(200);
      expect(await again.json()).toEqual({
        webhook: {
          url_host: 'other.lab.crawlmouse.com',
          url_last4: 'oved',
          label: 'Ops',
          status: 'off',
          include_recovery: false,
        },
      });
      expect(
        await run(
          `select id, site_id, label, enabled, min_level, include_recovery
             from public.webhook_destinations where account_id = $1`,
          [a.accountId],
        ),
      ).toEqual([
        {
          id,
          site_id: siteId,
          label: 'Ops',
          enabled: false,
          min_level: 'urgent',
          include_recovery: false,
        },
      ]);
      expect(mem.secrets.get(id)).toEqual({ url, signingSecret: signing_secret });
    },
  );

  it.each(['account-wide', 'per-site'])(
    'two first saves that meet in the database (%s): one 201, one 200, one row, and only the stored secret shown',
    async (kind) => {
      const a = await owner();
      h.user = a.user;
      const siteId = kind === 'per-site' ? a.siteId : null;
      // Neither save reaches the database before both have found no webhook.
      let waiting = 0;
      let open = () => {};
      const both = new Promise<void>((resolve) => (open = resolve));
      h.vault = {
        ...mem.vault,
        save: async (s) => {
          if (++waiting === 2) open();
          await both;
          return mem.vault.save(s);
        },
      };
      const scope = siteId === null ? {} : { siteId };
      const saves = await Promise.all([
        call.PUT({ ...scope, minLevel: 'urgent' }),
        call.PUT({ ...scope, includeRecovery: false }),
      ]);
      expect(saves.map((r) => r.status).sort()).toEqual([200, 201]);
      const rows = await run(
        `select id, min_level, include_recovery from public.webhook_destinations where account_id = $1`,
        [a.accountId],
      );
      expect(rows).toEqual([
        { id: expect.any(String), min_level: 'urgent', include_recovery: false },
      ]);
      const shown = (await Promise.all(saves.map((r) => r.json()))).flatMap(
        (b) => b.signing_secret ?? [],
      );
      expect(shown).toEqual([mem.secrets.get(rows[0]!.id as string)!.signingSecret]);
    },
  );

  it('a first save overtaken while its host was resolved changes that webhook and keeps its secret', async () => {
    const a = await owner();
    h.user = a.user;
    let first: Response | undefined;
    h.resolving = async () => {
      h.resolving = async () => undefined;
      first = await call.PUT({ label: 'First' });
    };
    const second = await call.PUT({ minLevel: 'urgent' });
    expect([first!.status, second.status]).toEqual([201, 200]);
    const { signing_secret } = await first!.json();
    expect(await second.json()).toEqual({ webhook: { ...VIEW, label: 'First' } });
    expect(mem.secrets.get(await destinationId(a.accountId))!.signingSecret).toBe(signing_secret);
  });

  it('a rotation alone replaces the secret; with a new URL the two are one save, or neither', async () => {
    const a = await owner();
    h.user = a.user;
    const { signing_secret } = await (await call.PUT({ label: 'Ops' })).json();
    const id = await destinationId(a.accountId);
    const calls: string[] = [];
    h.vault = {
      ...mem.vault,
      save: async (s) => (
        calls.push(`save ${s.destinationId} ${s.signingSecret !== null}`),
        mem.vault.save(s)
      ),
      rotate: async (...args) => (calls.push(`rotate ${args[1]}`), mem.vault.rotate(...args)),
    };
    const alone = await PUT(send('PUT', { destinationId: id, rotateSecret: true }));
    expect(alone.status).toBe(200);
    const second = (await alone.json()).signing_secret;
    expect(second).not.toBe(signing_secret);
    expect(mem.secrets.get(id)).toEqual({ url: HOOK, signingSecret: second });

    const url = 'https://other.lab.crawlmouse.com/in/path-moved';
    const moved = await call.PUT({ url, rotateSecret: true });
    expect(moved.status).toBe(200);
    const body = await moved.json();
    expect(body.webhook).toMatchObject({ url_host: 'other.lab.crawlmouse.com', label: 'Ops' });
    expect(body.signing_secret).not.toBe(second);
    expect(mem.secrets.get(id)).toEqual({ url, signingSecret: body.signing_secret });
    expect(calls).toEqual([`rotate ${id}`, `save ${id} true`]);

    const before = await stored();
    h.dns = ['10.0.0.1'];
    expect((await call.PUT({ rotateSecret: true })).status).toBe(400);
    expect(await stored()).toEqual(before);
  });

  it('a webhook removed before its save or rotation lands is a 404, and is not made again', async () => {
    const a = await owner();
    h.user = a.user;
    const gone = async () => {
      await run(`delete from public.webhook_destinations where account_id = $1`, [a.accountId]);
    };
    h.vault = {
      ...mem.vault,
      save: async (s) => (await gone(), mem.vault.save(s)),
      rotate: async (...args) => (await gone(), mem.vault.rotate(...args)),
    };
    for (const change of [{ url: HOOK }, { label: 'New' }, { rotateSecret: true }]) {
      const made = await mem.vault.save({
        accountId: a.accountId,
        siteId: null,
        destinationId: null,
        label: 'Ops',
        url: HOOK,
        signingSecret: 's'.repeat(40),
        enabled: null,
        minLevel: null,
        includeRecovery: null,
      });
      const res = await PUT(send('PUT', { destinationId: made.id, ...change }));
      expect([res.status, await res.json()]).toEqual([404, { code: 'not_found' }]);
      expect(await destinationId(a.accountId)).toBeUndefined();
    }
  });

  it.each<[VaultRefusal, number, Body]>([
    ['not_found', 404, { code: 'not_found' }],
    ['invalid', 400, { code: 'invalid' }],
    ['upgrade_required', 402, { code: 'upgrade_required', gate: 'webhook' }],
  ])('the database’s refusal %s is a %i', async (why, status, body) => {
    const a = await owner();
    h.user = a.user;
    await call.PUT();
    const before = await stored();
    const refuse = async () => {
      throw new WebhookVaultRefused(why);
    };
    h.vault = { ...mem.vault, save: refuse, rotate: refuse };
    for (const res of [await call.PUT(), await PUT(send('PUT', { rotateSecret: true }))]) {
      expect([res.status, await res.json()]).toEqual([status, body]);
    }
    expect(await stored()).toEqual(before);
  });

  it('answers 503 and writes nothing while the Vault functions are missing, and still removes a webhook', async () => {
    const a = await owner();
    h.user = a.user;
    await call.PUT({ siteId: a.siteId });
    const missing = { data: null, error: { code: 'PGRST202', message: 'path-value' } };
    h.vault = supabaseWebhookVault({ rpc: async () => missing } as never);
    const before = await stored();
    for (const res of [
      await call.PUT(),
      await PUT(send('PUT', { siteId: a.siteId, rotateSecret: true })),
      await call.POST({ siteId: a.siteId }),
    ]) {
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({
        code: 'webhook_storage_unavailable',
        message: 'Webhooks cannot be saved or sent right now. Try again later.',
      });
    }
    expect(await stored()).toEqual(before);
    expect((await call.DELETE({ siteId: a.siteId })).status).toBe(200);
  });
});

describe('a test message', () => {
  it('G8: is stored as a test with no incident, for a site of the account', async () => {
    const a = await owner();
    h.user = a.user;
    await call.PUT();
    await call.POST();
    expect(
      await run(
        `select message_kind, incident_id, site_id, channel, status from public.incident_deliveries where account_id = $1`,
        [a.accountId],
      ),
    ).toEqual([
      {
        message_kind: 'test',
        incident_id: null,
        site_id: a.siteId,
        channel: 'webhook',
        status: 'sent',
      },
    ]);
  });

  it('ten a day per account, over all its webhooks; the eleventh sends nothing', async () => {
    const a = await owner();
    h.user = a.user;
    await call.PUT();
    await call.PUT({ siteId: a.siteId });
    let posts = 0;
    h.post = async () => (posts++, { ok: true, httpStatus: 200 });
    for (let i = 0; i < 10; i++) await call.POST(i % 2 ? {} : { siteId: a.siteId });
    const sent = posts;
    const res = await call.POST();
    expect([res.status, await res.json()]).toEqual([429, { code: 'rate_limited' }]);
    expect(posts).toBe(sent);
    expect([...h.counted.keys()]).toEqual([`webhook-test:account:${a.accountId}`]);
  });

  it('one that failed says so by its code, and is tried again', async () => {
    const a = await owner();
    h.user = a.user;
    await call.PUT();
    h.post = async () => ({ ok: false, httpStatus: null, reason: 'timeout', errorCode: 'timeout' });
    const res = await call.POST();
    expect([res.status, await res.json()]).toEqual([
      502,
      { code: 'webhook_failed', reason: 'timeout', retrying: true },
    ]);
    expect(h.retries).toHaveLength(1);
    expect((await (await call.GET()).json()).account.status).toBe('failing');
  });

  it('an account with no site has nothing to test against, and one with no webhook is a 404', async () => {
    const a = await owner();
    h.user = a.user;
    expect((await call.POST()).status).toBe(404);
    await call.PUT();
    await run(`update public.sites set removed_at = now() where account_id = $1`, [a.accountId]);
    const res = await call.POST();
    expect([res.status, await res.json()]).toEqual([409, { code: 'no_site' }]);
  });
});

describe('the database calls of a request', () => {
  it('are as many as these: a DELETE on Free makes those of a paid one, and the refused methods stop early', async () => {
    const a = await owner();
    h.user = a.user;
    const counts: Record<string, number> = {};
    const count = async (name: string, press: () => Promise<Response>) => {
      h.calls.length = 0;
      await press();
      counts[name] = h.calls.length;
    };
    const counted = { ...mem.vault };
    for (const name of ['save', 'rotate', 'read'] as const) {
      counted[name] = ((...args: never[]) => (
        h.calls.push(`vault ${name}`),
        (mem.vault[name] as (...a: never[]) => unknown)(...args)
      )) as never;
    }
    h.vault = counted;
    await count('PUT creates', () => call.PUT());
    await count('PUT changes', () => PUT(send('PUT', { label: 'New' })));
    await count('PUT rotates', () => PUT(send('PUT', { rotateSecret: true })));
    await count('GET all', () => call.GET());
    await count('GET one site', () => call.GET({ siteId: a.siteId }));
    await count('POST', () => call.POST());
    await count('DELETE', () => call.DELETE());
    await call.PUT();
    await downgrade(a.accountId);
    await count('GET on Free', () => call.GET());
    await count('PUT on Free', () => call.PUT());
    await count('POST on Free', () => call.POST());
    await count('DELETE on Free', () => call.DELETE());
    expect(counts).toEqual({
      'PUT creates': 8,
      'PUT changes': 6,
      'PUT rotates': 6,
      'GET all': 6,
      'GET one site': 7,
      POST: 15,
      DELETE: 6,
      'GET on Free': 3,
      'PUT on Free': 3,
      'POST on Free': 3,
      'DELETE on Free': 6,
    });
  });
});

describe('end to end', () => {
  it('saves a webhook, and its receiver gets a signed test message it can verify; with the switch off, a 404', async () => {
    const a = await owner();
    h.user = a.user;
    const lab = await receiver({ status: 204 });
    try {
      h.post = webhookPoster({ request: lab.request, resolve: async () => h.dns });
      const { signing_secret } = await (await call.PUT({ label: 'Lab' })).json();
      expect(await (await call.POST()).json()).toMatchObject({ test: 'sent' });
      expect(lab.got).toHaveLength(1);
      expect(lab.connected).toEqual([PUBLIC_IP]);
      const { headers, body } = lab.got[0]!;
      const got = {
        timestamp: headers['x-crawlmouse-timestamp'] as string,
        signature: headers['x-crawlmouse-signature'] as string,
        body,
      };
      expect(verifyWebhook(signing_secret, got, new Date())).toBe(true);
      const message = JSON.parse(body.toString());
      expect(message).toMatchObject({ message_kind: 'test', site_id: a.siteId, incident_id: null });
      expect(headers['x-crawlmouse-delivery']).toBe(message.delivery_id);

      vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', '');
      expect((await call.POST()).status).toBe(404);
      expect(lab.got).toHaveLength(1);
    } finally {
      await lab.close();
    }
  });
});
