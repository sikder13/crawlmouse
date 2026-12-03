/**
 * The service-role client bounds its reads (lib/supabase/bounded-fetch.ts, e1 note 035): a select whose
 * connection stalls ends in a timeout error after two attempts, and an insert is sent once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { READ_TIMEOUT_MS } from './bounded-fetch';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example.supabase.co');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key-for-tests');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** A global fetch that never answers until aborted, counting calls by method. */
function stallEverything() {
  const calls: string[] = [];
  vi.stubGlobal('fetch', (_input: RequestInfo | URL, init?: RequestInit) => {
    calls.push((init?.method ?? 'GET').toUpperCase());
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
    });
  });
  return calls;
}

describe('supabaseAdmin', () => {
  it('a select that stalls is asked twice, then answers with a timeout error, in two timeouts', async () => {
    const calls = stallEverything();
    const { supabaseAdmin } = await import('./admin');
    // A query starts when it is awaited: Promise.resolve starts it now, before the clock moves.
    const got = Promise.resolve(supabaseAdmin().from('checks').select('id').eq('id', 'c'));
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS * 2);
    const { data, error } = await got;
    expect(data).toBeNull();
    // An abort, so postgrest-js does not add its own three retries: two requests in all.
    expect(error?.message).toBe(
      `AbortError: supabase read timed out: /rest/v1/checks (2 attempts of ${READ_TIMEOUT_MS} ms)`,
    );
    expect(calls).toEqual(['GET', 'GET']);
  });

  it('an insert that stalls is sent once and not abandoned by the read bound', async () => {
    const calls = stallEverything();
    const { supabaseAdmin } = await import('./admin');
    let settled = false;
    void Promise.resolve(supabaseAdmin().from('checks').insert({ id: 'c' })).finally(
      () => (settled = true),
    );
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS * 3);
    expect(settled).toBe(false);
    expect(calls).toEqual(['POST']);
  });
});
