/** The middleware's part of the staging Supabase call counter (issue #699). */
import { NextRequest, type NextFetchEvent } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REQUEST_ID_HEADER, isRequestId } from '@/lib/supabase/call-recorder';
import { middleware } from '@/middleware';

const LAB = 'nahlai.tech+cmlab2@gmail.com';
const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');

let sent: string[];
let lines: string[];
let email: string;

beforeEach(() => {
  sent = [];
  lines = [];
  email = LAB;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('VERCEL_TARGET_ENV', 'staging');
  vi.stubEnv('V2_STAGING_SUPABASE_COUNTER', '1');
  vi.spyOn(console, 'log').mockImplementation((l: string) => void lines.push(l));
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input));
    sent.push(`${init?.method ?? 'GET'} ${pathname}`);
    const user = { id: 'u1', email, aud: 'authenticated' };
    return Response.json(
      pathname === '/auth/v1/token'
        ? { ...session(3600), refresh_token: 'rotated-secret', user }
        : user,
    );
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function session(expiresIn: number) {
  const exp = Math.floor(Date.now() / 1000) + expiresIn;
  return {
    access_token: `${b64({ alg: 'HS256' })}.${b64({ exp, sub: 'u1' })}.sig`,
    refresh_token: 'refresh-secret',
    expires_at: exp,
    expires_in: expiresIn,
    token_type: 'bearer',
  };
}

async function run(
  path: string,
  { expiresIn = 3600, signedIn = true, headers = {}, method = 'GET' } = {},
) {
  const req = new NextRequest(`https://staging.example.com${path}`, { headers, method });
  if (signedIn) req.cookies.set('sb-db-auth-token', `base64-${b64(session(expiresIn))}`);
  const waited: Promise<unknown>[] = [];
  const event = { waitUntil: (p: Promise<unknown>) => void waited.push(p) };
  const res = await middleware(req, event as unknown as NextFetchEvent);
  await Promise.all(waited);
  return { res, forwarded: res.headers.get(`x-middleware-request-${REQUEST_ID_HEADER}`) };
}

describe('on staging', () => {
  it('counts the session check under the id the browser and the server part get', async () => {
    const { res, forwarded } = await run('/sites/abc-123?token=secret', {
      headers: { 'sec-fetch-dest': 'document' },
    });
    const id = res.headers.get(REQUEST_ID_HEADER);
    expect(isRequestId(id)).toBe(true);
    expect(forwarded).toBe(id);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({
      part: 'middleware',
      requestId: id,
      route: '/sites/:rest',
      load: 'full',
      prefetch: null,
      callCount: 1,
      byKind: { auth: 1 },
      calls: [{ client: 'user', method: 'GET', endpoint: 'auth/user', ok: true }],
    });
    expect(lines[0]).not.toMatch(/secret|abc-123|cmlab/);
  });

  it('counts a session refresh, and the rotated cookie still rides on the response', async () => {
    const { res, forwarded } = await run('/dashboard', { expiresIn: -60 });
    expect(sent).toEqual(['POST /auth/v1/token', 'GET /auth/v1/user']);
    const line = JSON.parse(lines[0]!);
    expect(line.calls.map((c: { endpoint: string }) => c.endpoint)).toEqual([
      'auth/token',
      'auth/user',
    ]);
    expect(line.rounds).toBe(2);
    expect(res.cookies.get('sb-db-auth-token')?.value).toBeTruthy();
    expect(forwarded).toBe(line.requestId);
    expect(lines[0]).not.toContain('secret');
  });

  it('replaces an id the caller sent, on a page and on an API route', async () => {
    const spoofed = crypto.randomUUID();
    for (const path of ['/dashboard', '/api/me']) {
      const { res, forwarded } = await run(path, { headers: { [REQUEST_ID_HEADER]: spoofed } });
      expect(res.headers.get(REQUEST_ID_HEADER)).not.toBe(spoofed);
      expect(forwarded).toBe(res.headers.get(REQUEST_ID_HEADER));
    }
  });

  it('marks a prefetch the browser names', async () => {
    await run('/dashboard', { headers: { 'sec-purpose': 'prefetch;prerender' } });
    expect(JSON.parse(lines[0]!).prefetch).toBe(true);
  });

  it('writes nothing for another user or a signed-out visitor', async () => {
    email = 'person@example.com';
    await run('/dashboard');
    await run('/', { signedIn: false });
    expect(lines).toEqual([]);
  });
});

describe('off', () => {
  it.each([
    ['production', { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production' }],
    ['production named staging', { VERCEL_ENV: 'production' }],
    ['another preview', { VERCEL_TARGET_ENV: 'preview' }],
    ['the switch unset', { V2_STAGING_SUPABASE_COUNTER: '' }],
  ])('%s: no line, no id, and the same calls', async (_name, env) => {
    await run('/dashboard');
    const counted = sent.splice(0);
    lines.length = 0;
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const page = await run('/dashboard');
    const api = await run('/api/me');
    expect(sent).toEqual(counted);
    expect(lines).toEqual([]);
    for (const { res, forwarded } of [page, api]) {
      expect(res.headers.get(REQUEST_ID_HEADER)).toBeNull();
      expect(forwarded).toBeNull();
    }
    expect(api.res.headers.get('x-middleware-override-headers')).toBeNull();
  });
});
