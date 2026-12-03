/** lib/supabase/bounded-fetch.ts: a read is bounded and asked once more; a write is never retried. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { READ_TIMEOUT_MS, ReadTimeoutError, boundedFetch } from './bounded-fetch';

const URL_ = 'https://db.example.supabase.co/rest/v1/link_edges?check_id=eq.c&select=*';
const ok = () => new Response('[]', { status: 200 });

/** A fetch that never answers until its signal aborts, as a stalled connection behaves. */
const stalled = (calls: { n: number }) =>
  ((_input: RequestInfo | URL, init?: RequestInit) => {
    calls.n++;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
    });
  }) as typeof fetch;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('boundedFetch', () => {
  it('a read that stalls is abandoned, asked once more, and throws when that stalls too', async () => {
    const calls = { n: 0 };
    const f = boundedFetch(stalled(calls));
    const got = f(URL_, { method: 'GET' }).catch((e) => e);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    expect(calls.n).toBe(2);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    const err = await got;
    expect(err).toBeInstanceOf(ReadTimeoutError);
    expect(err.message).toBe(
      `supabase read timed out: /rest/v1/link_edges (2 attempts of ${READ_TIMEOUT_MS} ms)`,
    );
    // The query's values (here a check id) are not in the message.
    expect(err.message).not.toContain('check_id');
  });

  it('a read that fails twice ends as an abort, so postgrest-js does not ask it three more times', async () => {
    let n = 0;
    const f = boundedFetch((async () => {
      n++;
      throw new TypeError('fetch failed');
    }) as typeof fetch);
    const err = await f(URL_).catch((e) => e);
    expect(n).toBe(2);
    expect(err.name).toBe('AbortError');
    expect(err.message).toBe('supabase read failed: /rest/v1/link_edges (2 attempts)');
  });

  it('a read that fails once and then answers is answered', async () => {
    let n = 0;
    const f = boundedFetch((async () => {
      n++;
      if (n === 1) throw new TypeError('fetch failed');
      return ok();
    }) as typeof fetch);
    const res = await f(URL_);
    expect(res.status).toBe(200);
    expect(n).toBe(2);
  });

  it('a read that stalls once and then answers is answered, within two timeouts', async () => {
    let n = 0;
    const first = stalled({ n: 0 });
    const f = boundedFetch(((input: RequestInfo | URL, init?: RequestInit) => {
      n++;
      return n === 1 ? first(input, init) : Promise.resolve(ok());
    }) as typeof fetch);
    const got = f(URL_);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    expect((await got).status).toBe(200);
    expect(n).toBe(2);
  });

  it.each(['POST', 'PATCH', 'PUT', 'DELETE'])(
    'a %s is passed through once, never bounded or asked again, so a write cannot apply twice',
    async (method) => {
      let n = 0;
      const f = boundedFetch((async (_input: RequestInfo | URL, init?: RequestInit) => {
        n++;
        expect(init?.signal).toBeUndefined();
        throw new TypeError('fetch failed');
      }) as typeof fetch);
      await expect(f(URL_, { method, body: '{}' })).rejects.toThrow('fetch failed');
      expect(n).toBe(1);
    },
  );

  it('an RPC (a POST) that stalls is not abandoned by the read bound', async () => {
    const calls = { n: 0 };
    let settled = false;
    const f = boundedFetch(stalled(calls));
    void f('https://db.example.supabase.co/rest/v1/rpc/persist_built_check', {
      method: 'POST',
    }).finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS * 3);
    expect(settled).toBe(false);
    expect(calls.n).toBe(1);
  });

  it('a read the caller aborts is not asked again', async () => {
    const calls = { n: 0 };
    const f = boundedFetch(stalled(calls));
    const controller = new AbortController();
    const got = f(URL_, { signal: controller.signal }).catch((e) => e);
    controller.abort(new Error('caller'));
    expect(await got).toEqual(new Error('caller'));
    expect(calls.n).toBe(1);
  });
});
