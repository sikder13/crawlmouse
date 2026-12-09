import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Lane e2: a 429 from our own buckets says when the next link can be asked for, as the account
// routes do (`tooSoonTo`, lib/v2/account/route.ts): `nextAllowedAt` in the body, `Retry-After` in
// seconds. Each bucket's answer is set per test; Supabase and Turnstile are mocked.
vi.mock('server-only', () => ({}));
const otp = { error: null as null | { status: number; message: string } };
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({ auth: { signInWithOtp: async () => otp } }),
}));
const buckets: Record<string, { allowed: boolean; remaining: number; resetAt: Date }> = {};
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async (key: string) =>
    buckets[key.split(':')[1]!] ?? { allowed: true, remaining: 3, resetAt: new Date(0) },
}));
vi.mock('@/lib/client-ip', () => ({ getClientIp: () => '203.0.113.4' }));
vi.mock('@/lib/turnstile-gate', () => ({ turnstileGate: async () => 'allow' }));
vi.mock('@/lib/turnstile', () => ({ verifyTurnstileToken: async () => true }));

import { POST } from './route';

const ORIGIN = 'https://crawlmouse.com';
const NOW = Date.parse('2026-12-08T15:21:30.000Z');
const call = () =>
  POST(
    new Request(`${ORIGIN}/api/auth/magic-link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ email: 'a@b.com' }),
    }),
  );
const denied = (iso: string) => ({ allowed: false, remaining: 0, resetAt: new Date(iso) });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  for (const k of Object.keys(buckets)) delete buckets[k];
  otp.error = null;
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.V2_ACCOUNT_DOOR;
});

describe.each([
  ['door off', false],
  ['door on', true],
])('a refused request says when the next is allowed (%s)', (_name, door) => {
  beforeEach(() => {
    if (door) process.env.V2_ACCOUNT_DOOR = '1';
  });

  it('the address’s bucket: its window’s end, and the seconds to it, rounded up', async () => {
    buckets.email = denied('2026-12-08T16:00:00.000Z');
    const res = await call();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({
      error: 'Too many sign-in requests. Try again later.',
      code: 'rate_limited',
      nextAllowedAt: '2026-12-08T16:00:00.000Z',
    });
    expect(res.headers.get('retry-after')).toBe(String(38 * 60 + 30));
  });

  it('the network’s bucket alone', async () => {
    buckets.ip = denied('2026-12-08T15:21:30.400Z');
    const res = await call();
    expect((await res.json()).nextAllowedAt).toBe('2026-12-08T15:21:30.400Z');
    expect(res.headers.get('retry-after')).toBe('1');
  });

  it('both refused: the later of the two, since one alone would still refuse', async () => {
    buckets.email = denied('2026-12-08T16:00:00.000Z');
    buckets.ip = denied('2026-12-08T17:00:00.000Z');
    const res = await call();
    expect((await res.json()).nextAllowedAt).toBe('2026-12-08T17:00:00.000Z');
    expect(res.headers.get('retry-after')).toBe(String(98 * 60 + 30));
  });

  it('an allowed bucket’s window never counts', async () => {
    buckets.email = denied('2026-12-08T16:00:00.000Z');
    buckets.ip = { allowed: true, remaining: 2, resetAt: new Date('2026-12-08T18:00:00.000Z') };
    expect((await (await call()).json()).nextAllowedAt).toBe('2026-12-08T16:00:00.000Z');
  });
});

describe('a refusal whose wait we do not know', () => {
  it('Supabase’s own limit (door on): 429 with no time and no Retry-After', async () => {
    process.env.V2_ACCOUNT_DOOR = '1';
    otp.error = { status: 429, message: 'rate limit' };
    const res = await call();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({
      error: 'Too many sign-in requests. Try again later.',
      code: 'rate_limited',
    });
    expect(res.headers.get('retry-after')).toBeNull();
  });
});
