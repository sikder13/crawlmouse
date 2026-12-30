/**
 * The server's half of the staging call counter, through the real clients (server.ts, admin.ts,
 * session-user.ts and the internal-user lookup) and Next's own request store and `after()`. Only the
 * network is a stand-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Next's stores need this global before their module loads; its own server sets it the same way.
const als = await vi.hoisted(async () => {
  const { AsyncLocalStorage } = await import('node:async_hooks');
  (globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage = AsyncLocalStorage;
  return { cookies: new AsyncLocalStorage<{ name: string; value: string }[]>() };
});
vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => als.cookies.getStore() ?? [], set: () => {} }),
}));

import { workAsyncStorage } from 'next/dist/server/app-render/work-async-storage.external';
import { workUnitAsyncStorage } from 'next/dist/server/app-render/work-unit-async-storage.external';
import { defaultInternalLookup } from '../v2/ops/internal-marker';
import { supabaseAdmin } from './admin';
import { REQUEST_ID_HEADER } from './call-recorder';
import { noteRequestStart } from './request-start';
import { supabaseServer } from './server';
import { sessionUser } from './session-user';

const LAB1 = 'nahlai.tech+cmlab1@gmail.com';
const LAB2 = 'nahlai.tech+cmlab2@gmail.com';
const ID = '7d2f5b7e-3c1b-4a57-9a7e-0a1b2c3d4e5f';

let sent: string[];
let lines: string[];
/** Answers for paths a test wants to fail, taken in order. */
let failures: Record<string, Array<Response | Error>>;

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
/** The session cookie of `email`; the Auth stand-in reads the person from the token. */
function cookiesOf(email: string | null) {
  if (email === null) return [];
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const access_token = `${b64({ alg: 'HS256' })}.${b64({ exp, email, sub: ID })}.sig`;
  const session = { access_token, refresh_token: 'r', expires_at: exp, token_type: 'bearer' };
  return [{ name: 'sb-db-auth-token', value: `base64-${b64(session)}` }];
}

beforeEach(() => {
  sent = [];
  lines = [];
  failures = {};
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key');
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('VERCEL_TARGET_ENV', 'staging');
  vi.stubEnv('V2_STAGING_SUPABASE_COUNTER', '1');
  vi.spyOn(console, 'log').mockImplementation((l: string) => void lines.push(l));
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input));
    sent.push(`${init?.method ?? 'GET'} ${pathname}`);
    await new Promise((r) => setTimeout(r, 2));
    const failure = failures[pathname]?.shift();
    if (failure instanceof Error) throw failure;
    if (failure) return failure;
    if (pathname === '/auth/v1/user') {
      const token = new Headers(init?.headers).get('authorization')!.split('.')[1]!;
      const { email } = JSON.parse(Buffer.from(token, 'base64url').toString());
      return Response.json({ id: ID, email, aud: 'authenticated' });
    }
    return Response.json([]);
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface Asked {
  email?: string | null;
  headers?: Record<string, string>;
  route?: string;
  prefetch?: boolean;
  type?: 'request' | 'prerender-legacy';
}

/** Runs `work` as one request of Next's, then what it left for `after()`, as the server does. */
async function request<T>(work: () => Promise<T>, asked: Asked = {}): Promise<T> {
  const { email = LAB1, headers = {}, route = '/sites/[id]', prefetch, type = 'request' } = asked;
  const later: Array<() => unknown> = [];
  const store = {
    route,
    isPrefetchRequest: prefetch,
    afterContext: { after: (task: () => unknown) => later.push(task) },
  };
  const unit = { type, phase: 'render', headers: new Headers(headers) };
  return als.cookies.run(cookiesOf(email), () =>
    workAsyncStorage.run(store as never, () =>
      workUnitAsyncStorage.run(unit as never, async () => {
        try {
          return await work();
        } finally {
          for (const task of later) await task();
        }
      }),
    ),
  );
}
const line = (i = 0) => JSON.parse(lines[i]!);

/** A page's worth of each kind of call. */
async function page() {
  await supabaseAdmin().from('settings').select('id');
  const { session, user } = await sessionUser();
  await Promise.all([session.from('sites').select('id'), session.from('seats').select('id')]);
  await supabaseAdmin().from('checks').insert({ id: 'c' });
  await supabaseAdmin().rpc('claim', { p: 'secret-value' });
  await supabaseAdmin().storage.from('reports').download(`${ID}/r.pdf`);
  return user?.email;
}

describe('a lab user’s request on staging', () => {
  it('is one line with its reads, writes, RPCs, Auth, Storage and the internal lookup', async () => {
    const seen = await request(async () => {
      const email = await page();
      await defaultInternalLookup({ kind: 'any', id: crypto.randomUUID() });
      return email;
    });
    expect(seen).toBe(LAB1);
    expect(lines).toHaveLength(1);
    expect(line()).toMatchObject({
      part: 'server',
      route: '/sites/[id]',
      callCount: 8,
      byKind: { read: 3, auth: 1, write: 1, rpc: 2, storage: 1 },
      rounds: 7,
    });
    expect(line().callCount).toBe(sent.length);
    const named = line().calls.map((c: { client: string; endpoint: string }) => [
      c.client,
      c.endpoint,
    ]);
    // The first call was made before the user was known.
    expect(named[0]).toEqual(['service', 'settings']);
    expect(named).toContainEqual(['user', 'auth/user']);
    expect(named).toContainEqual(['service', 'rpc/is_internal_subject']);
    expect(named).toContainEqual(['service', 'storage/object/reports/:path']);
    expect(lines[0]).not.toMatch(/secret-value|service-role-key|cmlab|7d2f5b7e|Bearer|select=/);
  });

  it('counts each attempt of a read that is asked again', async () => {
    failures['/rest/v1/sites'] = [new TypeError('socket closed')];
    const { data, error } = await request(async () => {
      const { session } = await sessionUser();
      return session.from('sites').select('id');
    });
    expect([data, error]).toEqual([[], null]);
    expect(line()).toMatchObject({ callCount: 3, retries: 1, repeatedReads: [] });
  });

  it('counts a session refresh', async () => {
    failures['/auth/v1/user'] = [Response.json({ code: 503, msg: 'busy' }, { status: 503 })];
    await request(async () => {
      const client = await supabaseServer();
      await client.auth.getUser();
      await client.auth.getUser();
    });
    expect(line().calls.map((c: { status: number }) => c.status)).toEqual([503, 200]);
  });

  it('takes the middleware’s id, times from the request’s arrival, and marks a prefetch', async () => {
    const id = crypto.randomUUID();
    noteRequestStart({ request: { headers: { [REQUEST_ID_HEADER]: id } } });
    await new Promise((r) => setTimeout(r, 30));
    await request(page, {
      headers: { [REQUEST_ID_HEADER]: id, 'sec-fetch-dest': 'empty' },
      prefetch: true,
    });
    expect(line()).toMatchObject({
      requestId: id,
      totalFrom: 'request',
      load: 'client',
      prefetch: true,
    });
    expect(line().totalMs).toBeGreaterThanOrEqual(29);
  });

  it('replaces an id that is not one of ours', async () => {
    await request(page, { headers: { [REQUEST_ID_HEADER]: 'spoofed secret' } });
    expect(lines[0]).not.toContain('spoofed');
    expect(line()).toMatchObject({ totalFrom: 'first-call', prefetch: false });
  });

  it('keeps two requests at once apart', async () => {
    const twice = async () => {
      const { session } = await sessionUser();
      await session.from('fixes').select('id');
      await session.from('fixes').select('id');
    };
    await Promise.all([
      request(page, { email: LAB1, route: '/a' }),
      request(twice, { email: LAB2, route: '/b' }),
      request(page, { email: 'person@example.com', route: '/c' }),
    ]);
    const by = Object.fromEntries(lines.map((l) => [JSON.parse(l).route, JSON.parse(l)]));
    expect(Object.keys(by).sort()).toEqual(['/a', '/b']);
    expect(by['/a']).toMatchObject({ callCount: 7, repeatedReads: [] });
    expect(by['/b']).toMatchObject({
      callCount: 3,
      repeatedReads: [{ client: 'user', method: 'GET', endpoint: 'fixes', times: 2 }],
    });
  });
});

describe('nothing is written, and the same calls are made', () => {
  const OFF: Record<string, Record<string, string>> = {
    'the switch off': { V2_STAGING_SUPABASE_COUNTER: '' },
    'production with the switch at 1': {
      VERCEL_ENV: 'production',
      VERCEL_TARGET_ENV: 'production',
    },
    'production with the switch at preview': {
      VERCEL_ENV: 'production',
      V2_STAGING_SUPABASE_COUNTER: 'preview',
    },
    'another preview': { VERCEL_TARGET_ENV: 'preview' },
    'no known environment': { VERCEL_ENV: '', VERCEL_TARGET_ENV: '' },
  };

  it.each(Object.entries(OFF))('with %s', async (_name, env) => {
    await request(page);
    const counted = sent.splice(0);
    expect(lines.splice(0)).toHaveLength(1);
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    await request(page);
    expect(lines).toEqual([]);
    expect(sent).toEqual(counted);
  });

  it('for another user, a signed-out visitor, and a page being prerendered', async () => {
    await request(page, { email: 'person@example.com' });
    await request(page, { email: null });
    await request(page, { type: 'prerender-legacy' });
    expect(lines).toEqual([]);
  });

  it('outside a request', async () => {
    const { error } = await supabaseAdmin().from('sites').select('id');
    expect(error).toBeNull();
    expect(sent).toEqual(['GET /rest/v1/sites']);
    expect(lines).toEqual([]);
  });

  it('and an error reaches the caller as it does with the counter off', async () => {
    const refused = () => Response.json({ message: 'no', code: '42501' }, { status: 403 });
    const ask = () => request(async () => supabaseAdmin().from('sites').select('id'));
    failures['/rest/v1/sites'] = [refused(), refused()];
    const on = await ask();
    vi.stubEnv('V2_STAGING_SUPABASE_COUNTER', '');
    const off = await ask();
    expect(on.status).toBe(403);
    expect(on).toEqual(off);
  });
});
