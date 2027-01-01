/**
 * POST /api/billing/upgrade. The session client, the service-role client, the Stripe client and the
 * portal configuration are fakes; the handler (lib/billing/upgrade-v2.ts) runs for real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  ACCOUNT: '0b8c6f8e-3c55-4d1b-9a7a-2f0c4f9d6c11',
  user: { id: 'u1' } as { id: string } | null,
  role: 'owner',
  state: 'pro',
  admin: 0,
  sub: {} as Record<string, unknown>,
  /** Each Stripe call, by name. */
  stripe: [] as string[],
  sessions: [] as unknown[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@sentry/nextjs', () => ({ captureMessage: () => undefined }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => {
    const seats: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown) =>
        ok({ data: [{ account_id: h.ACCOUNT, role: h.role }], error: null }),
    };
    seats.select = seats.eq = () => seats;
    return {
      auth: { getUser: async () => ({ data: { user: h.user } }) },
      from: () => seats,
      rpc: async () => ({ data: h.role, error: null }),
    };
  },
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    h.admin += 1;
    return {};
  },
}));
vi.mock('@/lib/billing/checkout-v2', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/billing/checkout-v2')>()),
  supabaseCheckoutAccounts: () => ({
    read: async () => ({
      snapshot: { state: h.state, tier: 'pro', subscriptionId: 'sub_1' },
      stripeCustomerId: 'cus_1',
    }),
  }),
}));
vi.mock('@/lib/billing/stripe-catalog', async () => {
  const { fakeCatalog } = await import('@/lib/billing/catalog.fake');
  return { accountCatalog: () => fakeCatalog() };
});
vi.mock('@/lib/billing/upgrade-config', () => ({
  accountUpgradeConfiguration: async (renewal: string) => `bpc_${renewal}`,
}));
vi.mock('@/lib/billing/stripe-account', () => ({
  // A call this names nothing for (a checkout, an update) throws.
  stripeAccount: () => ({
    subscriptions: {
      retrieve: async () => {
        h.stripe.push('subscriptions.retrieve');
        return h.sub;
      },
    },
    billingPortal: {
      sessions: {
        create: async (p: unknown) => {
          h.stripe.push('billingPortal.sessions.create');
          h.sessions.push(p);
          return { url: 'https://billing.stripe.com/p/session/up' };
        },
      },
    },
  }),
}));

import { stripeSubscription } from '@/lib/billing/stripe.fake';
import { POST } from './route';

const SITE = 'https://crawlmouse.com';
const FORM = 'application/x-www-form-urlencoded';
const post = (body: string, type = FORM) =>
  POST(
    new Request(`${SITE}/api/billing/upgrade`, {
      method: 'POST',
      headers: { origin: SITE, 'content-type': type },
      body,
    }),
  );
const answered = async (body = 'interval=month', type = FORM) => {
  const res = await post(body, type);
  return [res.status, res.headers.get('location')];
};

beforeEach(() => {
  h.user = { id: 'u1' };
  h.role = 'owner';
  h.state = 'pro';
  h.admin = 0;
  h.stripe = [];
  h.sessions = [];
  h.sub = stripeSubscription({
    id: 'sub_1',
    customer: 'cus_1',
    status: 'active',
    plan: 'pro',
    interval: 'month',
    seats: 0,
    sites: 0,
    trialEnd: null,
    periodEnd: 4_070_908_800,
    cancelAtPeriodEnd: false,
  }) as never;
  vi.stubEnv('NEXT_PUBLIC_BASE_URL', SITE);
  for (const on of [
    'V2_BILLING',
    'V2_AGENCY_SALES',
    'V2_CHECKS_PUBLIC',
    'V2_PRO_TO_AGENCY_UPGRADE',
  ])
    vi.stubEnv(on, '1');
  vi.stubEnv('V2_BILLING_ONLY_USER', '');
  vi.stubEnv('V2_SPRINT_PREVIEW_USERS', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('POST /api/billing/upgrade', () => {
  it('401 without a session', async () => {
    h.user = null;
    expect((await post('{"interval":"month"}', 'application/json')).status).toBe(401);
    expect(await answered()).toEqual([303, `${SITE}/login?next=%2Fsettings%2Fplan`]);
    expect(h.admin).toBe(0);
  });

  it.each(['V2_BILLING', 'V2_AGENCY_SALES', 'V2_CHECKS_PUBLIC', 'V2_PRO_TO_AGENCY_UPGRADE'])(
    '404 with %s off, before any read',
    async (flag) => {
      vi.stubEnv(flag, '');
      expect(await answered()).toEqual([404, null]);
      expect([h.admin, h.stripe]).toEqual([0, []]);
    },
  );

  it('at `preview`, answers the listed users alone', async () => {
    vi.stubEnv('V2_PRO_TO_AGENCY_UPGRADE', 'preview');
    expect((await answered())[0]).toBe(404);
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', 'u1');
    expect((await answered())[0]).toBe(303);
  });

  it('sends the owner’s form to Stripe’s confirmation; JSON gets the address', async () => {
    expect(await answered(`interval=year&accountId=${h.ACCOUNT}`)).toEqual([
      303,
      'https://billing.stripe.com/p/session/up',
    ]);
    expect(h.sessions[0]).toMatchObject({
      configuration: 'bpc_now',
      flow_data: {
        subscription_update_confirm: {
          subscription: 'sub_1',
          items: [{ price: 'price_crawlmouse_agency_yearly' }],
        },
      },
    });
    const res = await post('{"interval":"month"}', 'application/json');
    expect(await res.json()).toEqual({ url: 'https://billing.stripe.com/p/session/up' });
  });

  it('a double submit opens two pages for one change, and starts no subscription', async () => {
    const both = await Promise.all([answered(), answered()]);
    expect(both.map(([status]) => status)).toEqual([303, 303]);
    expect(h.sessions[0]).toEqual(h.sessions[1]);
    expect(new Set(h.stripe)).toEqual(
      new Set(['subscriptions.retrieve', 'billingPortal.sessions.create']),
    );
  });

  it('a manager of the account the request names is refused before any Stripe call', async () => {
    h.role = 'account_manager';
    const named = `interval=month&accountId=${h.ACCOUNT}`;
    for (const body of [named, 'interval=month'])
      expect(await answered(body)).toEqual([303, '/dashboard?notice=plan_owner_only']);
    const res = await post(
      JSON.stringify({ interval: 'month', accountId: h.ACCOUNT }),
      'application/json',
    );
    expect([res.status, await res.json()]).toEqual([403, { error: 'not_owner' }]);
    expect([h.admin, h.stripe]).toEqual([0, []]);
  });

  it.each<[string, () => void, string, number]>([
    ['past due', () => (h.state = 'past_due'), 'past_due', 409],
    ['on Agency', () => (h.state = 'agency'), 'on_agency', 409],
    ['set to end', () => (h.sub.cancel_at_period_end = true), 'ending', 409],
    [
      'while paying is kept to someone else',
      () => vi.stubEnv('V2_BILLING_ONLY_USER', 'u2'),
      'unavailable',
      403,
    ],
  ])('%s: the form goes back to Settings › Plan with why', async (_, change, code, status) => {
    change();
    expect(await answered()).toEqual([303, `${SITE}/settings/plan?upgrade=${code}`]);
    const res = await post('{"interval":"month"}', 'application/json');
    expect([res.status, await res.json()]).toEqual([status, { error: code }]);
    expect(h.sessions).toEqual([]);
  });

  it('a body with no interval, or a price in it, is invalid', async () => {
    for (const body of ['', 'interval=week', 'interval=month&price=price_x'])
      expect(await answered(body)).toEqual([303, `${SITE}/settings/plan?upgrade=invalid`]);
  });
});
