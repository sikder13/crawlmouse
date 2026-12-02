import { describe, it, expect, vi } from 'vitest';

// A signed-out reader of /verify/<id> is sent to sign in and brought back here, with the page's
// own validated `next` (the report being claimed) still on it.
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error('redirect'), { to });
  },
  notFound: () => {
    throw new Error('notFound');
  },
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));

import VerifyPage from './page';

const open = (id: string, sp: Record<string, string>) =>
  VerifyPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(sp) });
const nextOf = (to: string) => new URL(to, 'https://c.invalid').searchParams.get('next');

describe('/verify/[id], signed out', () => {
  it('returns here after sign-in, keeping the validated next', async () => {
    const err = await open('v1', { next: '/r/abc' }).catch((e: { to: string }) => e);
    expect(nextOf((err as { to: string }).to)).toBe('/verify/v1?next=%2Fr%2Fabc');
  });

  it('drops an off-origin next, and still returns here', async () => {
    const err = await open('v1', { next: '//evil.com' }).catch((e: { to: string }) => e);
    expect((err as { to: string }).to).toBe('/login?next=%2Fverify%2Fv1');
  });
});
