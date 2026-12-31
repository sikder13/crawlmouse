import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// /api/sites/[id]/deploy-hook (issue #763) over PGlite with every migration applied. The caller's session
// is the PostgREST stand-in signed in as them, so row security, is_member_for_site and seat_may answer.

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  log: [] as string[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', async () => {
  const { sessionOver } = await import('@/lib/v2/account/sites-test-support');
  return {
    supabaseServer: async () => {
      h.log.push('session');
      return sessionOver(h.db, h.user);
    },
  };
});
vi.mock('@/lib/supabase/admin', async () => {
  const { adminOver } = await import('@/lib/v2/account/sites-test-support');
  return {
    supabaseAdmin: () => {
      h.log.push('supabaseAdmin');
      return adminOver(h.db);
    },
  };
});

import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import { scrubDoorSecrets } from '@/lib/auth/sentry-scrub';
import { parseSiteHook } from '@/lib/v2/account/site-deploy-hook';
import {
  addSeat,
  keptSite,
  makePaid,
  person,
  type Person,
} from '@/lib/v2/account/sites-test-support';
import { hashToken } from '@/lib/v2/account/tokens';
import { DELETE, GET, POST, PUT } from './route';

const ORIGIN = 'https://crawlmouse.com';

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
beforeEach(() => {
  h.user = null;
  h.log.length = 0;
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', '1');
  vi.stubEnv('V2_SPRINT_PREVIEW_USERS', '');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const HANDLERS = { GET, POST, PUT, DELETE };
type Verb = keyof typeof HANDLERS;
const VERBS = Object.keys(HANDLERS) as Verb[];

interface Said {
  status: number;
  body: { hook?: unknown; address?: string; code?: string; gate?: string };
}
const call = async (verb: Verb, id: string, body: unknown = {}): Promise<Said> => {
  const res = await HANDLERS[verb](
    new Request(`${ORIGIN}/api/sites/${id}/deploy-hook`, {
      method: verb,
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      ...(verb === 'GET' ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve({ id }) },
  );
  return { status: res.status, body: await res.json() };
};
const as = (p: Pick<Person, 'id' | 'email'> | null) => {
  h.user = p && { id: p.id, email: p.email };
};
const stored = async (siteId?: string) =>
  (
    await h.db.query<Record<string, unknown>>(
      `select * from public.deploy_hooks where $1::uuid is null or site_id = $1 order by created_at, id`,
      [siteId ?? null],
    )
  ).rows;
const active = async (siteId: string) =>
  (await stored(siteId)).filter((r) => r.revoked_at === null);
const tokenOf = (said: Said) => parseSiteHook(said.body.address!.split('/').at(-1)!)!.token;

async function world(tier: 'pro' | 'agency' | 'free' = 'agency') {
  const owner = await person(h.db, 'hook');
  if (tier !== 'free') await makePaid(h.db, owner.accountId, tier);
  const site = await keptSite(h.db, owner.accountId);
  as(owner);
  return { owner, site };
}
const seated = async (
  accountId: string,
  role: 'developer' | 'account_manager',
  sites?: string[],
) => {
  const p = await person(h.db, role);
  await addSeat(h.db, accountId, p, role, sites);
  return p;
};

describe('the switch', () => {
  it('is a 404 on every method with the switch off, and reads and writes nothing', async () => {
    const { site } = await world();
    const before = await stored();
    for (const value of ['', '0', 'on', 'true']) {
      vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', value);
      for (const verb of VERBS) {
        expect(await call(verb, site.id)).toEqual({ status: 404, body: { code: 'not_found' } });
      }
    }
    vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', '1');
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    for (const verb of VERBS) expect((await call(verb, site.id)).status).toBe(404);
    expect(h.log).toEqual([]);
    expect(await stored()).toEqual(before);
  });

  it('in preview it is on for a listed user id, and not for an unlisted one or a listed email', async () => {
    const listed = await world();
    const other = await world();
    vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', `${listed.owner.id},${other.owner.email}`);
    for (const user of [null, other.owner, { id: other.owner.id, email: listed.owner.email }]) {
      as(user);
      for (const verb of VERBS) expect((await call(verb, other.site.id)).status).toBe(404);
    }
    expect(h.log).not.toContain('supabaseAdmin');
    expect(await stored(other.site.id)).toEqual([]);
    as(listed.owner);
    expect((await call('POST', listed.site.id)).status).toBe(201);
  });
});

describe('who may', () => {
  it('an anonymous caller is 401 on every method', async () => {
    const { site } = await world();
    as(null);
    for (const verb of VERBS) {
      expect(await call(verb, site.id)).toEqual({ status: 401, body: { code: 'auth_required' } });
    }
    expect(h.log).not.toContain('supabaseAdmin');
  });

  it('a developer seat is 403 role_refused on every method, and nothing is written', async () => {
    const { owner, site } = await world();
    await call('POST', site.id);
    const before = await stored();
    as(await seated(owner.accountId, 'developer'));
    h.log.length = 0;
    for (const verb of VERBS) {
      expect(await call(verb, site.id)).toEqual({ status: 403, body: { code: 'role_refused' } });
    }
    expect(h.log).not.toContain('supabaseAdmin');
    expect(await stored()).toEqual(before);
  });

  it('another account’s site, one outside the seat, a removed one and no site are one 404', async () => {
    const theirs = await world();
    await call('POST', theirs.site.id);
    const mine = await world();
    const gone = await keptSite(h.db, mine.owner.accountId, { removed_at: '2026-12-01' });
    const scoped = await seated(mine.owner.accountId, 'account_manager', [mine.site.id]);
    const outside = await keptSite(h.db, mine.owner.accountId);
    const before = await stored();
    for (const [who, id] of [
      [mine.owner, theirs.site.id],
      [mine.owner, gone.id],
      [mine.owner, randomUUID()],
      [mine.owner, 'nope'],
      [scoped, outside.id],
    ] as const) {
      as(who);
      for (const verb of VERBS) {
        expect(await call(verb, id)).toEqual({ status: 404, body: { code: 'not_found' } });
      }
    }
    expect(await stored()).toEqual(before);
    as(scoped);
    expect((await call('POST', mine.site.id)).status).toBe(201);
  });

  it.each(['owner', 'account_manager'] as const)('the %s may use every method', async (who) => {
    const { owner, site } = await world();
    if (who !== 'owner') as(await seated(owner.accountId, who));
    expect((await call('POST', site.id)).status).toBe(201);
    expect((await call('PUT', site.id)).status).toBe(200);
    expect((await call('GET', site.id)).status).toBe(200);
    expect(await call('DELETE', site.id)).toEqual({ status: 200, body: { hook: null } });
  });

  it('a plan without deploy hooks is 402 to create or rotate, and may still read and delete', async () => {
    const { owner, site } = await world('free');
    const refused = {
      status: 402,
      body: { code: 'upgrade_required', gate: 'stagingAndDeployHooks' },
    };
    expect(await call('POST', site.id)).toEqual(refused);
    expect(await stored(site.id)).toEqual([]);
    // As after a downgrade: the hook was made on a paid plan.
    await h.db.query(
      `insert into public.deploy_hooks (site_id, token_hash, provider) values ($1, $2, 'vercel')`,
      [site.id, hashToken(owner.id)],
    );
    expect(await call('PUT', site.id)).toEqual(refused);
    expect((await call('GET', site.id)).body.hook).toMatchObject({ siteId: site.id });
    expect((await call('DELETE', site.id)).status).toBe(200);
  });

  it('a staging site is 409: its hook is signed, not stored', async () => {
    const { owner, site } = await world();
    const staging = await keptSite(h.db, owner.accountId, { staging_of_site_id: site.id });
    for (const verb of VERBS) {
      expect(await call(verb, staging.id)).toEqual({ status: 409, body: { code: 'staging_site' } });
    }
    expect(await stored(staging.id)).toEqual([]);
  });
});

describe('one hook per site', () => {
  it('is created with its address, of which only the token’s hash is stored', async () => {
    const { site } = await world();
    const said = await call('POST', site.id, { label: '  Production deploys ' });
    const hook = { siteId: site.id, host: site.host, label: 'Production deploys' };
    expect(said).toEqual({
      status: 201,
      body: {
        hook,
        address: expect.stringMatching(
          new RegExp(`^https?://[^/]+/api/hooks/deploy/${site.id}\\.[A-Za-z0-9_-]{43}$`),
        ),
      },
    });
    const token = tokenOf(said);
    const rows = await stored(site.id);
    expect(rows).toMatchObject([{ token_hash: hashToken(token), label: 'Production deploys' }]);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(await call('POST', site.id)).toEqual({ status: 409, body: { code: 'hook_exists' } });
    expect(await stored(site.id)).toEqual(rows);
  });

  it('is rotated: the old one ends, the label stays, and another token is in force', async () => {
    const { site } = await world();
    const first = tokenOf(await call('POST', site.id, { label: 'Shop' }));
    const said = await call('PUT', site.id);
    expect(said.status).toBe(200);
    expect(said.body.hook).toMatchObject({ label: 'Shop' });
    expect(tokenOf(said)).not.toBe(first);
    expect(await active(site.id)).toMatchObject([{ token_hash: hashToken(tokenOf(said)) }]);
    expect(await stored(site.id)).toHaveLength(2);
    expect((await call('PUT', site.id, { label: 'New' })).body.hook).toMatchObject({
      label: 'New',
    });
    expect(await active(site.id)).toHaveLength(1);
  });

  it('stays one when creations or rotations race', async () => {
    const { site } = await world();
    const made = await Promise.all(Array.from({ length: 4 }, () => call('POST', site.id)));
    expect(made.map((m) => m.status).sort()).toEqual([201, 409, 409, 409]);
    const turned = await Promise.all(Array.from({ length: 4 }, () => call('PUT', site.id)));
    const won = turned.filter((t) => t.status === 200);
    expect(won.length).toBeGreaterThan(0);
    // One is in force, and it is one a caller was given.
    const [row] = await active(site.id);
    expect(await active(site.id)).toHaveLength(1);
    expect(won.map((t) => hashToken(tokenOf(t)))).toContain(row!.token_hash);
  });

  it('is deleted, after which there is none to read, rotate or delete', async () => {
    const { site } = await world();
    for (const verb of ['PUT', 'DELETE'] as const) {
      expect((await call(verb, site.id)).status).toBe(404);
    }
    await call('POST', site.id);
    expect(await call('DELETE', site.id)).toEqual({ status: 200, body: { hook: null } });
    expect(await call('GET', site.id)).toEqual({ status: 200, body: { hook: null } });
    expect((await call('PUT', site.id)).status).toBe(404);
    expect((await call('DELETE', site.id)).status).toBe(404);
    expect((await call('POST', site.id)).status).toBe(201);
  });

  it.each(['vercel', 'netlify', 'cloudflare', 'github', 'generic'])(
    'reads and rotates a stored %s hook',
    async (provider) => {
      const { site } = await world();
      await h.db.query(
        `insert into public.deploy_hooks (site_id, token_hash, provider, label) values ($1, $2, $3, 'L')`,
        [site.id, hashToken(site.id), provider],
      );
      expect((await call('GET', site.id)).body.hook).toMatchObject({ label: 'L' });
      expect((await call('PUT', site.id)).status).toBe(200);
      expect(await active(site.id)).toMatchObject([{ provider, label: 'L' }]);
    },
  );

  it.each([
    { label: '' },
    { label: '   ' },
    { label: 'l'.repeat(121) },
    { label: 7 },
    { label: 'a\u0000b' },
    { siteId: randomUUID() },
    { token: 'mine' },
    [],
  ])('refuses the body %j, and leaves the hook in force', async (body) => {
    const { site } = await world();
    const token = tokenOf(await call('POST', site.id));
    expect(await call('PUT', site.id, body)).toEqual({ status: 400, body: { code: 'invalid' } });
    expect(await active(site.id)).toMatchObject([{ token_hash: hashToken(token) }]);
  });
});

describe('the token is shown once', () => {
  it('a later read has the site and label alone, and nothing logged or thrown holds the token', async () => {
    const logged: unknown[] = [];
    for (const m of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, m).mockImplementation((...a) => void logged.push(a));
    }
    const { site } = await world();
    const said = await call('POST', site.id, { label: 'Shop' });
    const token = tokenOf(said);
    const later = [
      await call('GET', site.id),
      await call('POST', site.id),
      await call('PUT', site.id, { label: '' }),
    ];
    expect(later[0]).toEqual({
      status: 200,
      body: { hook: { siteId: site.id, host: site.host, label: 'Shop' } },
    });
    for (const text of [JSON.stringify(later), JSON.stringify(logged)]) {
      expect(text).not.toContain(token);
      expect(text).not.toContain(hashToken(token));
      expect(text).not.toContain('token_hash');
    }
    // An event that names the address, as the SDK attaches a request's URL.
    const event = scrubDoorSecrets({
      request: { url: said.body.address!, headers: {} },
      breadcrumbs: [{ data: { url: `https://db.example/rest?token_hash=eq.${hashToken(token)}` } }],
    });
    expect(JSON.stringify(event)).not.toContain(token);
    expect(JSON.stringify(event)).not.toContain(hashToken(token));
  });

  it('a signed-in owner cannot select the hash from the table', async () => {
    const { owner, site } = await world();
    await call('POST', site.id);
    const { sessionOver } = await import('@/lib/v2/account/sites-test-support');
    const { data, error } = await sessionOver(h.db, owner)
      .from('deploy_hooks')
      .select('token_hash')
      .eq('site_id', site.id);
    expect(data).toBeNull();
    expect(error).toMatchObject({ code: '42501' });
  });
});
