import { beforeEach, describe, expect, it, vi } from 'vitest';

// CTO note 189 (owner-approved §5 change): a network may ask for 30 sign-in links an hour, an
// address for 3. The limiter here counts per bucket and refuses past the limit the route passes, so
// these tests read the numbers the route actually uses, not the constants beside them.
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({ auth: { signInWithOtp: async () => ({ error: null }) } }),
}));
const counts = new Map<string, number>();
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async (key: string, limit: number) => {
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    return {
      allowed: n <= limit,
      remaining: Math.max(0, limit - n),
      resetAt: new Date('2026-12-09T23:42:00.000Z'),
    };
  },
}));
vi.mock('@/lib/client-ip', () => ({ getClientIp: () => '100.58.170.196' }));
vi.mock('@/lib/turnstile-gate', () => ({ turnstileGate: async () => 'allow' }));
vi.mock('@/lib/turnstile', () => ({ verifyTurnstileToken: async () => true }));

import { POST } from './route';

const ORIGIN = 'https://crawlmouse.com';
const ask = (email: string) =>
  POST(
    new Request(`${ORIGIN}/api/auth/magic-link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ email }),
    }),
  );

beforeEach(() => counts.clear());

describe('sign-in link limits (note 189)', () => {
  it('lets one network ask 30 times an hour, each for a new address, and refuses the 31st', async () => {
    for (let i = 1; i <= 30; i++) {
      expect((await ask(`person${i}@agency.example`)).status, `request ${i}`).toBe(200);
    }
    const refused = await ask('person31@agency.example');
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({
      code: 'rate_limited',
      nextAllowedAt: '2026-12-09T23:42:00.000Z',
    });
  });

  it('still lets one address ask 3 times an hour, and refuses the 4th', async () => {
    for (let i = 1; i <= 3; i++) {
      expect((await ask('owner@agency.example')).status, `request ${i}`).toBe(200);
    }
    expect((await ask('owner@agency.example')).status).toBe(429);
  });
});
