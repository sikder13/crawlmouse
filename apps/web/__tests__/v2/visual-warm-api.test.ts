import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The visual warm-up (tests/visual/warm-routes.ts) compiles the API routes a spec calls before any
// test's clock starts. Without it, rule-breaks-controls.spec.ts's bad-address test was the first
// request to /api/auth/magic-link in its job, and its alert waited out 15 s while `next dev`
// compiled the route (CI runs 50460041586 and 50468606296). The warm-up's request must be one the
// route refuses before it spends a rate-limit bucket or sends a link.

const { checkRateLimit, signInWithOtp } = vi.hoisted(() => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true })),
  signInWithOtp: vi.fn(async () => ({ error: null })),
}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({ auth: { signInWithOtp } }),
}));

import { POST } from '../../app/api/auth/magic-link/route';
import { API_WARMUPS } from '../../../../tests/visual/part';

const VISUAL = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../tests/visual');

describe('the API routes the visual warm-up compiles', () => {
  beforeEach(() => {
    checkRateLimit.mockClear();
    signInWithOtp.mockClear();
  });

  it('warms /api/auth/magic-link from the share that checks the Log in preview', () => {
    expect(API_WARMUPS).toContainEqual(
      expect.objectContaining({ page: '/v2-preview/screens/login', route: '/api/auth/magic-link' }),
    );
  });

  it('sends magic-link a request it refuses as invalid_email, spending no bucket and no link', async () => {
    const w = API_WARMUPS.find((a) => a.route === '/api/auth/magic-link')!;
    const res = await POST(
      new Request(`http://localhost${w.route}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(w.body),
      }),
    );
    expect(res.status).toBe(400);
    expect(res.status).toBe(w.status);
    const json = (await res.json()) as { code?: string };
    expect(json.code).toBe('invalid_email');
    expect(json.code).toBe(w.code);
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(signInWithOtp).not.toHaveBeenCalled();
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  // A spec that waits for an API request it lets through to the server must have that route warmed,
  // or the route compiles inside the test. Read from the specs themselves.
  it('covers every API route a visual spec waits for', () => {
    const waited = new Set<string>();
    for (const f of readdirSync(VISUAL).filter((n) => n.endsWith('.spec.ts'))) {
      const source = readFileSync(join(VISUAL, f), 'utf8');
      for (const m of source.matchAll(
        /waitFor(?:Request|Response)\(\s*['"`]\*\*(\/api\/[^'"`?]+)/g,
      ))
        waited.add(m[1]!);
    }
    expect([...waited]).toContain('/api/auth/magic-link');
    for (const route of waited) expect(API_WARMUPS.map((w) => w.route)).toContain(route);
  });
});
