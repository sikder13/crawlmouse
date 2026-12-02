import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));
vi.mock('@/lib/stripe', () => ({ stripe: {} }));

import { GET } from './route';

describe('GET /billing, signed out', () => {
  it('sends the caller to sign in, and back to /billing after', async () => {
    const res = await GET(new Request('https://crawlmouse.com/billing'));
    expect(res.headers.get('location')).toBe('https://crawlmouse.com/login?next=%2Fbilling');
  });
});
