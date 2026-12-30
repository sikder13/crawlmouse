/** lib/supabase/call-recorder.ts: when the counter is on, what a line holds, and what it never holds. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CallRecorder,
  MAX_CALLS_LISTED,
  endpointOf,
  isRequestId,
  observingUser,
  supabaseCounterEnabled,
  type RequestFacts,
} from './call-recorder';

const BASE = 'https://ref.supabase.co';
const LAB = { data: { user: { id: 'u1', email: 'nahlai.tech+cmlab1@gmail.com' } } };
const FACTS: RequestFacts = {
  part: 'server',
  requestId: '00000000-0000-4000-8000-000000000001',
  route: '/sites/[id]',
  load: 'full',
  prefetch: false,
  startedAt: 0,
  totalFrom: 'request',
};

const recorder = (lines: string[] = []) =>
  new CallRecorder(
    { ...FACTS, startedAt: performance.now() },
    { write: (l) => lines.push(l), quietMs: 5, settleMaxMs: 200 },
  );
const answering = (status = 200) =>
  vi.fn(async () => new Response(status === 204 ? null : '[]', { status }));

/** The line `use` leaves for a lab user. */
async function lineOf(use: (r: CallRecorder) => Promise<unknown>) {
  const lines: string[] = [];
  const r = recorder(lines);
  await use(r);
  r.sawUser(LAB);
  await r.flush();
  expect(lines).toHaveLength(1);
  return { raw: lines[0]!, line: JSON.parse(lines[0]!) };
}

afterEach(() => vi.unstubAllEnvs());

describe('supabaseCounterEnabled', () => {
  const VALUES = ['1', 'preview', ' 1 ', 'on', 'true', '', undefined];
  const on = (value: string | undefined, env: Record<string, string | undefined>) =>
    supabaseCounterEnabled({ V2_STAGING_SUPABASE_COUNTER: value, ...env });

  it.each(['1', 'preview', ' 1 '])('is on for %j on the staging environment', (value) => {
    expect(on(value, { VERCEL_ENV: 'preview', VERCEL_TARGET_ENV: 'staging' })).toBe(true);
  });

  it.each(VALUES)('production refuses %j', (value) => {
    for (const production of ['production', 'Production', ' production ']) {
      expect(on(value, { VERCEL_ENV: production, VERCEL_TARGET_ENV: 'production' })).toBe(false);
      expect(on(value, { VERCEL_ENV: production, VERCEL_TARGET_ENV: 'staging' })).toBe(false);
      expect(on(value, { VERCEL_ENV: 'preview', VERCEL_TARGET_ENV: production })).toBe(false);
      expect(on(value, { VERCEL_ENV: production })).toBe(false);
    }
  });

  it('is off on other previews, on an unknown environment and outside Vercel', () => {
    for (const env of [
      { VERCEL_ENV: 'preview', VERCEL_TARGET_ENV: 'preview' },
      { VERCEL_ENV: 'preview', VERCEL_TARGET_ENV: 'Staging' },
      { VERCEL_ENV: 'preview', VERCEL_TARGET_ENV: 'staging-2' },
      { VERCEL_ENV: 'preview' },
      { VERCEL_ENV: 'development', VERCEL_TARGET_ENV: 'development' },
      {},
    ]) {
      expect(on('1', env), JSON.stringify(env)).toBe(false);
    }
  });

  it('is off on staging without the switch, or with a value it does not know', () => {
    for (const value of [undefined, '', '0', 'on', 'true', 'off']) {
      expect(on(value, { VERCEL_ENV: 'preview', VERCEL_TARGET_ENV: 'staging' })).toBe(false);
    }
  });
});

describe('endpointOf', () => {
  const ID = '7d2f5b7e-3c1b-4a57-9a7e-0a1b2c3d4e5f';
  it.each([
    ['GET', '/rest/v1/sites?id=eq.secret', 'read', 'sites'],
    ['HEAD', '/rest/v1/checks?select=id', 'read', 'checks'],
    ['POST', '/rest/v1/checks', 'write', 'checks'],
    ['PATCH', `/rest/v1/sites?id=eq.${ID}`, 'write', 'sites'],
    ['POST', '/rest/v1/rpc/is_internal_subject', 'rpc', 'rpc/is_internal_subject'],
    ['GET', `/rest/v1/${ID}`, 'read', ':name'],
    ['GET', '/auth/v1/user', 'auth', 'auth/user'],
    ['POST', '/auth/v1/token?grant_type=refresh_token', 'auth', 'auth/token'],
    ['GET', `/auth/v1/admin/users/${ID}`, 'auth', 'auth/admin/users/:id'],
    [
      'GET',
      `/storage/v1/object/evidence/${ID}/page.html`,
      'storage',
      'storage/object/evidence/:path',
    ],
    [
      'POST',
      `/storage/v1/object/sign/reports/${ID}.pdf`,
      'storage',
      'storage/object/sign/reports/:path',
    ],
    ['POST', '/storage/v1/object/list/report-logos', 'storage', 'storage/object/list/report-logos'],
    ['GET', `/storage/v1/bucket/${ID}`, 'storage', 'storage/bucket/:bucket'],
    ['GET', '/functions/v1/secret', 'other', 'other'],
  ])('%s %s', (method, path, kind, endpoint) => {
    expect(endpointOf(`${BASE}${path}`, method)).toEqual({ kind, endpoint });
  });
  it('gives an address it cannot read no name', () => {
    expect(endpointOf('not a url', 'GET')).toEqual({ kind: 'other', endpoint: 'unknown' });
  });
});

describe('what a line holds', () => {
  it('counts each kind of call, with its answer', async () => {
    const { line } = await lineOf(async (r) => {
      await r.send('user', answering(), `${BASE}/auth/v1/user`);
      await r.send('user', answering(), `${BASE}/rest/v1/sites?select=id`);
      await r.send('service', answering(201), `${BASE}/rest/v1/checks`, { method: 'POST' });
      await r.send('service', answering(), `${BASE}/rest/v1/rpc/f`, { method: 'POST', body: '{}' });
      await r.send('service', answering(404), `${BASE}/storage/v1/object/reports/a.pdf`);
    });
    expect(line).toMatchObject({
      event: 'supabase.calls',
      part: 'server',
      requestId: FACTS.requestId,
      route: '/sites/[id]',
      callCount: 5,
      rounds: 5,
      retries: 0,
      byKind: { auth: 1, read: 1, write: 1, rpc: 1, storage: 1 },
      repeatedReads: [],
      callsOmitted: 0,
    });
    expect(line.calls.map((c: { ok: boolean; status: number }) => [c.ok, c.status])).toEqual([
      [true, 200],
      [true, 200],
      [true, 201],
      [true, 200],
      [false, 404],
    ]);
    expect(line.totalMs).toBeGreaterThanOrEqual(0);
  });

  it('puts calls sent together in one round, and names the longest', async () => {
    const after = (ms: number) => () =>
      new Promise<Response>((r) => setTimeout(() => r(new Response('[]')), ms));
    const { line } = await lineOf(async (r) => {
      const get = (table: string, ms: number) =>
        r.send('user', after(ms), `${BASE}/rest/v1/${table}`);
      await get('accounts', 1);
      // `seats` is sent once `sites` has answered, while `checks` is still out.
      await Promise.all([get('sites', 5).then(() => get('seats', 1)), get('checks', 60)]);
      await get('fixes', 1);
    });
    const rounds = line.calls.map((c: { endpoint: string; round: number }) => [
      c.endpoint,
      c.round,
    ]);
    expect(rounds).toEqual([
      ['accounts', 1],
      ['sites', 2],
      ['checks', 2],
      ['seats', 3],
      ['fixes', 4],
    ]);
    expect(line.rounds).toBe(4);
    expect(line.largest.endpoint).toBe('checks');
  });

  it('finds repeated identical reads, one after another or together, and tells a different read apart', async () => {
    const { line } = await lineOf(async (r) => {
      const get = (q: string, init?: RequestInit, client: 'user' | 'service' = 'user') =>
        r.send(client, answering(), `${BASE}/rest/v1/sites?id=eq.${q}`, init);
      await get('a');
      await Promise.all([get('a'), get('a')]);
      await get('b');
      await get('a', { headers: { Range: '0-9' } });
      await get('a', undefined, 'service');
      // A write sent twice is two writes, not a repeated read.
      await r.send('user', answering(), `${BASE}/rest/v1/t`, { method: 'POST', body: '1' });
      await r.send('user', answering(), `${BASE}/rest/v1/t`, { method: 'POST', body: '1' });
    });
    expect(line.repeatedReads).toEqual([
      { client: 'user', method: 'GET', endpoint: 'sites', times: 3 },
    ]);
    expect(line.calls.filter((c: { repeat?: true }) => c.repeat)).toHaveLength(2);
  });

  it('counts a retry as a call, and not as a repeated read', async () => {
    const { line } = await lineOf(async (r) => {
      const url = `${BASE}/rest/v1/sites`;
      await r.send('user', () => Promise.reject(new TypeError('down')), url).catch(() => {});
      await r.send('user', answering(503), url);
      await r.send('user', answering(), url);
    });
    expect(line).toMatchObject({ callCount: 3, retries: 2, repeatedReads: [] });
    expect(line.calls[0]).toMatchObject({ ok: false, status: null });
  });

  it('lists a bounded number of calls and says how many it left out', async () => {
    const { line } = await lineOf(async (r) => {
      for (let i = 0; i < MAX_CALLS_LISTED + 3; i++) {
        await r.send('user', answering(), `${BASE}/rest/v1/sites?n=${i}`);
      }
    });
    expect(line.callCount).toBe(MAX_CALLS_LISTED + 3);
    expect(line.calls).toHaveLength(MAX_CALLS_LISTED);
    expect(line.callsOmitted).toBe(3);
  });

  it('waits for a call the response left running, and ends the total at the response', async () => {
    const lines: string[] = [];
    const r = recorder(lines);
    r.sawUser(LAB);
    const slow = () => new Promise<Response>((ok) => setTimeout(() => ok(new Response('')), 60));
    void r.send('service', slow, `${BASE}/rest/v1/rpc/f`, { method: 'POST' });
    await r.flush();
    const line = JSON.parse(lines[0]!);
    expect(line.calls[0].durationMs).toBeGreaterThan(line.totalMs);
    expect(line.calls[0].ok).toBe(true);
  });
});

describe('what a line never holds', () => {
  it('no token, cookie, header, query value, body, row or object path', async () => {
    const secret = 'S3CRET';
    const { raw } = await lineOf(async (r) => {
      const headers = { Authorization: `Bearer ${secret}`, apikey: secret, Cookie: secret };
      const rows = async () => Response.json([{ email: secret }], { headers: { 'x-row': secret } });
      const send = (path: string, init?: RequestInit) =>
        r.send('user', rows, `${BASE}${path}`, { headers, ...init });
      await send(`/rest/v1/sites?host=eq.${secret}`);
      await send(`/rest/v1/sites?host=eq.${secret}`);
      await send('/rest/v1/checks', { method: 'POST', body: secret });
      await send(`/rest/v1/rpc/f?x=${secret}`, { method: 'POST', body: secret });
      await send(`/auth/v1/token?grant_type=${secret}`, { method: 'POST', body: secret });
      await send(`/auth/v1/admin/users/${secret}`);
      await send(`/storage/v1/object/reports/${secret}/${secret}.pdf?token=${secret}`);
      await r
        .send('user', () => Promise.reject(new Error(secret)), `${BASE}/rest/v1/seats`)
        .catch(() => {});
    });
    expect(raw).not.toContain(secret);
    expect(raw).not.toMatch(/cmlab|gmail|eq\.|grant_type|Bearer/);
  });
});

describe('whose requests are written', () => {
  const written = async (...answers: unknown[]) => {
    const lines: string[] = [];
    const r = recorder(lines);
    await r.send('service', answering(), `${BASE}/rest/v1/sites`);
    for (const a of answers) r.sawUser(a);
    await r.send('service', answering(), `${BASE}/rest/v1/checks`);
    await r.flush();
    return lines.map((l) => JSON.parse(l).callCount);
  };
  const user = (email?: string) => ({ data: { user: { id: 'u', email } } });

  it('writes both lab users, with the calls made before they were known', async () => {
    expect(await written(LAB)).toEqual([2]);
    expect(await written(user('Nahlai.Tech+cmlab2@gmail.com'))).toEqual([2]);
  });
  it('writes nothing for a signed-out visitor or anybody else', async () => {
    expect(await written()).toEqual([]);
    expect(await written({ data: { user: null } })).toEqual([]);
    expect(await written(null)).toEqual([]);
    expect(await written(user())).toEqual([]);
    expect(await written(user('nahlai.tech@gmail.com'))).toEqual([]);
    expect(await written(user('nahlai.tech+cmlab3@gmail.com'))).toEqual([]);
  });
  it('writes nothing once a request has answered as somebody else', async () => {
    expect(await written(LAB, user('person@example.com'))).toEqual([]);
    expect(await written(user('person@example.com'), LAB)).toEqual([]);
  });
});

describe('it changes nothing', () => {
  it('gives back the promise fetch gave, so the same response and the same error', async () => {
    const r = recorder();
    const response = new Response('body');
    const given = Promise.resolve(response);
    expect(r.send('user', () => given, `${BASE}/rest/v1/sites`)).toBe(given);
    expect(response.bodyUsed).toBe(false);
    const error = new Error('down');
    const failed = r.send('user', () => Promise.reject(error), `${BASE}/rest/v1/sites`);
    await expect(failed).rejects.toBe(error);
    const thrown = () => {
      throw error;
    };
    expect(() => r.send('user', thrown, `${BASE}/rest/v1/sites`)).toThrow(error);
  });

  it('sends each call once with the arguments it was given', async () => {
    const inner = answering();
    const init = { method: 'POST', body: 'x' };
    await recorder().send('user', inner, `${BASE}/rest/v1/sites`, init);
    expect(inner).toHaveBeenCalledTimes(1);
    expect((inner.mock.calls as unknown[][])[0]).toEqual([`${BASE}/rest/v1/sites`, init]);
    expect((inner.mock.calls as unknown[][])[0]![1]).toBe(init);
  });

  it('a log that throws does not reach the caller', async () => {
    const r = new CallRecorder(FACTS, {
      quietMs: 1,
      write: () => {
        throw new Error('log is down');
      },
    });
    r.sawUser(LAB);
    await expect(r.flush()).resolves.toBeUndefined();
  });

  it('observingUser asks once, and a failing observer or a failed ask changes no answer', async () => {
    const getUser = vi.fn(async () => LAB);
    const client = observingUser({ auth: { getUser } }, () => {
      throw new Error('observer');
    });
    expect(await client.auth.getUser()).toBe(LAB);
    expect(getUser).toHaveBeenCalledTimes(1);
    const down = new Error('auth is down');
    const failing = observingUser({ auth: { getUser: () => Promise.reject(down) } }, () => {});
    await expect(failing.auth.getUser()).rejects.toBe(down);
  });
});

it('a request id is a lower-case uuid', () => {
  expect(isRequestId(crypto.randomUUID())).toBe(true);
  for (const bad of ['', 'x', undefined, `${crypto.randomUUID()}\n`, ['a']]) {
    expect(isRequestId(bad)).toBe(false);
  }
});
