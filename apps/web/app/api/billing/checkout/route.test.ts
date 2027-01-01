import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// POST /api/billing/checkout with V2_BILLING=1 (CC-03 D6). The session client, the service-role
// client and both Stripe clients are fakes; the order of the checks, the refusals and the answers are
// the route's own, and the handler (lib/billing/checkout-v2.ts) runs for real behind them.

const h = vi.hoisted(() => {
  const ACCOUNT = '0b8c6f8e-3c55-4d1b-9a7a-2f0c4f9d6c11';
  const log: string[] = [];
  const state = {
    user: { id: 'u1', email: 'owner@example.com' } as unknown,
    seats: [{ account_id: ACCOUNT, role: 'owner' }] as unknown[],
    role: 'owner' as unknown,
    personal: [] as unknown[],
    snapshot: null as unknown,
  };
  const seatsChain: Record<string, unknown> = {
    then: (resolve: (v: unknown) => unknown) => resolve({ data: state.seats, error: null }),
  };
  seatsChain.select = seatsChain.eq = () => seatsChain;
  // What ownedAccountId's accounts read answers, whatever filters it sends: the accounts this test
  // calls personal. The read itself runs against the schema in app/api/account/email/route.test.ts.
  const accountsChain: Record<string, unknown> = {
    then: (resolve: (v: unknown) => unknown) => resolve({ data: state.personal, error: null }),
  };
  accountsChain.select = accountsChain.eq = accountsChain.in = () => accountsChain;
  const session = {
    auth: {
      getUser: async () => {
        log.push('getUser');
        return { data: { user: state.user }, error: null };
      },
    },
    from: (table: string) => {
      log.push(`session.from ${table}`);
      return table === 'accounts' ? accountsChain : seatsChain;
    },
    rpc: async (fn: string, args: unknown) => {
      log.push(`rpc ${fn} ${JSON.stringify(args)}`);
      return { data: state.role, error: null };
    },
  };
  const v1Stripe = new Proxy(
    {},
    {
      get(_, prop) {
        log.push(`v1 stripe.${String(prop)}`);
        throw new Error('the v1 Stripe client was reached');
      },
    },
  );
  return { ACCOUNT, log, state, session, v1Stripe, capture: vi.fn(), sessionsCreate: vi.fn() };
});

vi.mock('server-only', () => ({}));
vi.mock('@sentry/nextjs', () => ({ captureMessage: h.capture }));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => h.session }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    h.log.push('supabaseAdmin');
    return { tag: 'admin' };
  },
}));
vi.mock('@/lib/stripe', () => ({ stripe: h.v1Stripe }));
vi.mock('@/lib/billing/stripe-account', () => ({
  stripeAccount: () => ({
    customers: { create: async () => ({ id: 'cus_new' }) },
    checkout: {
      sessions: {
        list: () => (async function* () {})(),
        expire: async () => ({}),
        create: async (params: unknown) => {
          h.log.push('stripe.checkout.sessions.create');
          h.sessionsCreate(params);
          return { url: 'https://checkout.stripe.com/c/pay/cs_v2' };
        },
      },
    },
  }),
}));
vi.mock('@/lib/billing/stripe-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/billing/stripe-catalog')>()),
  accountCatalog: () => ({
    priceFor: async (plan: string, interval: string) => {
      if (plan === 'agency' && interval === 'year') {
        const { CatalogError } = await import('@/lib/billing/stripe-catalog');
        throw new CatalogError('unresolved lookup keys: crawlmouse_agency_yearly');
      }
      return `price_${plan}_${interval}`;
    },
    planOfPrice: async () => null,
  }),
}));
vi.mock('@/lib/billing/checkout-v2', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/billing/checkout-v2')>()),
  supabaseCheckoutAccounts: (admin: { tag: string }) => {
    h.log.push(`accounts over ${admin.tag}`);
    return {
      read: async () => ({ snapshot: h.state.snapshot, stripeCustomerId: 'cus_1' }),
      bindCustomer: async () => true,
    };
  },
}));

import { FREE_START } from '@/lib/billing/state-machine';
import { pricingView } from '@/lib/v2/view/pricing';
import { POST } from './route';

const SITE = 'https://crawlmouse.com';
const { ACCOUNT } = h;
const OTHER = '7d2f1c4a-9e3b-4b8a-8c1d-5e6f7a8b9c0d';

const form = (body: string) =>
  POST(
    new Request(`${SITE}/api/billing/checkout`, {
      method: 'POST',
      headers: { origin: SITE, 'content-type': 'application/x-www-form-urlencoded' },
      body,
    }),
  );
const json = (body: unknown) =>
  POST(
    new Request(`${SITE}/api/billing/checkout`, {
      method: 'POST',
      headers: { origin: SITE, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

const stripeWrites = () => h.log.filter((l) => l.includes('stripe'));

beforeEach(() => {
  process.env.V2_BILLING = '1';
  process.env.V2_AGENCY_SALES = '1';
  // Production's combination once billing opens. The v1 purchase guard (CC-45) applies only while
  // V2_BILLING is off, so every case below must answer as it did before the guard.
  process.env.V2_CHECKS_PUBLIC = '1';
  process.env.NEXT_PUBLIC_BASE_URL = SITE;
  h.log.length = 0;
  h.state.user = { id: 'u1', email: 'owner@example.com' };
  h.state.seats = [{ account_id: ACCOUNT, role: 'owner' }];
  h.state.role = 'owner';
  h.state.personal = [];
  h.state.snapshot = FREE_START;
  h.capture.mockReset();
  h.sessionsCreate.mockReset();
});

/** The same fields, posted by a script: a refusal is then its status and code. */
const script = (fields: string) =>
  POST(
    new Request(`${SITE}/api/billing/checkout`, {
      method: 'POST',
      headers: { origin: SITE, 'content-type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new URLSearchParams(fields))),
    }),
  );

describe('POST /api/billing/checkout, V2_BILLING=1', () => {
  it('sends a refused form back to Settings › Plan with why, before any Stripe call', async () => {
    h.state.snapshot = { ...FREE_START, subscriptionId: 'sub_1' } as never;
    const res = await form('plan=pro&interval=month');
    expect([res.status, res.headers.get('location')]).toEqual([
      303,
      `${SITE}/settings/plan?billing=subscription_open`,
    ]);
    expect(h.sessionsCreate).not.toHaveBeenCalled();
  });

  it('401 auth_required without a session, and nothing else', async () => {
    h.state.user = null;
    const res = await script('plan=pro&interval=month');
    expect([res.status, await res.json()]).toEqual([401, { error: 'auth_required' }]);
    expect(h.log).toEqual(['getUser']);
  });

  it('checks the session, the owner seat and member_role, and only then makes the service-role client', async () => {
    const res = await form('plan=pro&interval=month');
    expect(res.status).toBe(303);
    expect(h.log.slice(0, 5)).toEqual([
      'getUser',
      'session.from seats',
      `rpc member_role {"p_account":"${ACCOUNT}"}`,
      'supabaseAdmin',
      'accounts over admin',
    ]);
  });

  it('answers a form with a 303 to Stripe, and never reaches the v1 Stripe client', async () => {
    const res = await form('plan=pro&interval=month');
    expect([res.status, res.headers.get('location')]).toEqual([
      303,
      'https://checkout.stripe.com/c/pay/cs_v2',
    ]);
    expect(h.log.some((l) => l.startsWith('v1 '))).toBe(false);
    expect(h.sessionsCreate.mock.calls[0]![0]).toMatchObject({
      customer: 'cus_1',
      client_reference_id: ACCOUNT,
      line_items: [{ price: 'price_pro_month', quantity: 1 }],
      success_url: `${SITE}/settings/plan?checkout=done`,
    });
    // The signed-in user, not the account, is PostHog's person (CC-41 D3).
    const metadata = { account_id: ACCOUNT, posthog_person_distinct_id: 'u1' };
    expect(h.sessionsCreate.mock.calls[0]![0]).toMatchObject({
      metadata,
      subscription_data: { metadata },
    });
  });

  // #498: the form Pricing renders beside the trial, posted as a browser sends it.
  it('the direct Pro purchase opens Checkout in subscription mode, with no trial', async () => {
    const plan = pricingView(
      {
        kind: 'signed_in',
        account: { id: ACCOUNT, owner: true, tier: 'free', snapshot: FREE_START, customer: null },
        agency: { held: false, used: null },
      },
      'month',
      new Date('2026-12-24T12:00:00Z'),
      { accountDoor: true, checksPublic: true, billing: true, agencySales: false },
    ).plans.find((p) => p.tier === 'pro')!;
    if (plan.buy?.kind !== 'form') throw new Error('no direct purchase form');
    expect(plan.buy.action).toBe('/api/billing/checkout');
    const res = await form(new URLSearchParams(plan.buy.fields).toString());
    expect(res.status).toBe(303);
    expect(h.sessionsCreate).toHaveBeenCalledTimes(1);
    const params = h.sessionsCreate.mock.calls[0]![0];
    expect(params).toMatchObject({
      mode: 'subscription',
      client_reference_id: ACCOUNT,
      line_items: [{ price: 'price_pro_month', quantity: 1 }],
    });
    // Nothing in what Stripe is sent names a trial, at any depth, and no promo code is offered.
    expect(JSON.stringify(params)).not.toMatch(/trial|promotion|discount/i);
  });

  describe('while paying is kept to one user (V2_BILLING_ONLY_USER)', () => {
    afterEach(() => {
      delete process.env.V2_BILLING_ONLY_USER;
    });

    it('refuses anyone else before any account or Stripe call', async () => {
      process.env.V2_BILLING_ONLY_USER = 'someone-else';
      const res = await json({ plan: 'pro', interval: 'month' });
      expect([res.status, await res.json()]).toEqual([403, { error: 'billing_not_open' }]);
      expect(h.log).toEqual(['getUser']);
      expect(h.sessionsCreate).not.toHaveBeenCalled();
    });

    it('lets that user buy', async () => {
      process.env.V2_BILLING_ONLY_USER = 'u1';
      const res = await json({ plan: 'pro', interval: 'month' });
      expect(res.status).toBe(200);
      expect(h.sessionsCreate).toHaveBeenCalledTimes(1);
    });
  });

  describe('with Agency not on sale', () => {
    beforeEach(() => {
      delete process.env.V2_AGENCY_SALES;
    });

    it.each(['month', 'year'])(
      'refuses Agency (%s) before any account or Stripe call',
      async (interval) => {
        const res = await json({ plan: 'agency', interval });
        expect([res.status, await res.json()]).toEqual([403, { error: 'agency_not_open' }]);
        // The session alone was read: the refusal comes before the account's role is asked.
        expect(h.log).toEqual(['getUser']);
        expect(h.sessionsCreate).not.toHaveBeenCalled();
      },
    );

    it('refuses a form post too', async () => {
      const res = await script('plan=agency&interval=month');
      expect([res.status, await res.json()]).toEqual([403, { error: 'agency_not_open' }]);
      expect(h.log).toEqual(['getUser']);
      expect(h.sessionsCreate).not.toHaveBeenCalled();
    });

    it('still sells Pro', async () => {
      const res = await json({ plan: 'pro', interval: 'month' });
      expect(res.status).toBe(200);
      expect(h.sessionsCreate).toHaveBeenCalledTimes(1);
    });
  });

  it('answers JSON with {url}', async () => {
    const res = await json({ plan: 'agency', interval: 'month' });
    expect([res.status, await res.json()]).toEqual([
      200,
      { url: 'https://checkout.stripe.com/c/pay/cs_v2' },
    ]);
  });

  it.each([
    ['a v1 price id', { priceId: 'price_v1_monthly' }],
    ['no interval', { plan: 'pro' }],
    ['a plan that is not sold', { plan: 'team', interval: 'month' }],
    ['a price id beside the plan', { plan: 'pro', interval: 'month', priceId: 'price_x' }],
  ])('400 invalid for %s, before any account check or Stripe call', async (_, body) => {
    const res = await json(body);
    expect([res.status, await res.json()]).toEqual([400, { error: 'invalid' }]);
    expect(h.log).toEqual(['getUser']);
  });

  it('400 invalid for a body that is neither a form nor JSON', async () => {
    const res = await POST(
      new Request(`${SITE}/api/billing/checkout`, {
        method: 'POST',
        headers: { origin: SITE, 'content-type': 'text/plain' },
        body: 'plan=pro&interval=month',
      }),
    );
    expect([res.status, await res.json()]).toEqual([400, { error: 'invalid' }]);
    expect(h.log).toEqual(['getUser']);
  });

  describe('a caller who is not the owner is refused before any Stripe call', () => {
    it('403 not_owner with no owner seat (a manager, or no seat)', async () => {
      h.state.seats = [];
      const res = await script('plan=pro&interval=month');
      expect([res.status, await res.json()]).toEqual([403, { error: 'not_owner' }]);
      expect(h.log).toEqual(['getUser', 'session.from seats']);
    });

    it.each([
      ['a manager', 'account_manager'],
      ['a developer', 'developer'],
      ['not a member', null],
    ])('403 not_owner for %s of the account the request names', async (_, role) => {
      h.state.role = role;
      const res = await script(`plan=pro&interval=month&accountId=${OTHER}`);
      expect([res.status, await res.json()]).toEqual([403, { error: 'not_owner' }]);
      expect(h.log).toEqual(['getUser', `rpc member_role {"p_account":"${OTHER}"}`]);
    });

    it('an owner of two accounts naming neither acts on the one their switcher names, and on neither when it names a third', async () => {
      h.state.seats = [
        { account_id: ACCOUNT, role: 'owner' },
        { account_id: OTHER, role: 'owner' },
      ];
      const withChoice = (accountId: string) =>
        POST(
          new Request(`${SITE}/api/billing/checkout`, {
            method: 'POST',
            headers: {
              origin: SITE,
              'content-type': 'application/x-www-form-urlencoded',
              cookie: `theme=dark; cm_account=${accountId}`,
            },
            body: 'plan=pro&interval=month',
          }),
        );
      await withChoice(OTHER);
      expect(h.log).toContain(`rpc member_role {"p_account":"${OTHER}"}`);
      h.log.length = 0;
      const third = await withChoice('9a1e2d3c-4b5a-4c6d-8e7f-0a1b2c3d4e5f');
      expect([third.status, third.headers.get('location')]).toEqual([
        303,
        '/dashboard?notice=account_ambiguous',
      ]);
      expect(h.log.filter((l) => l.startsWith('rpc member_role'))).toEqual([]);
    });

    // Q26: Settings' Choose Pro names no account; with the Agency trial's second owner seat it
    // acts on the personal (default) account.
    it('an owner of two accounts naming neither checks out the personal one', async () => {
      h.state.seats = [
        { account_id: ACCOUNT, role: 'owner' },
        { account_id: OTHER, role: 'owner' },
      ];
      h.state.personal = [{ id: OTHER }];
      const res = await form('plan=pro&interval=month');
      expect(res.status).toBe(303);
      expect(h.log.slice(0, 5)).toEqual([
        'getUser',
        'session.from seats',
        'session.from accounts',
        `rpc member_role {"p_account":"${OTHER}"}`,
        'supabaseAdmin',
      ]);
    });

    it('409 account_ambiguous for an owner of two accounts naming neither, neither personal', async () => {
      h.state.seats = [
        { account_id: ACCOUNT, role: 'owner' },
        { account_id: OTHER, role: 'owner' },
      ];
      const res = await script('plan=pro&interval=month');
      expect([res.status, await res.json()]).toEqual([409, { error: 'account_ambiguous' }]);
      expect(stripeWrites()).toEqual([]);
      expect(h.log).not.toContain('supabaseAdmin');
    });
  });

  it('acts on the account the request names, once member_role says owner', async () => {
    const res = await form(`plan=pro&interval=year&accountId=${OTHER}`);
    expect(res.status).toBe(303);
    expect(h.log).not.toContain('session.from seats');
    expect(h.sessionsCreate.mock.calls[0]![0]).toMatchObject({ client_reference_id: OTHER });
  });

  it('409 subscription_open with {next: portal} for an account that follows a subscription', async () => {
    h.state.snapshot = { ...FREE_START, subscriptionId: 'sub_1kept' };
    const res = await script('plan=pro&interval=month');
    expect([res.status, await res.json()]).toEqual([
      409,
      { error: 'subscription_open', next: 'portal' },
    ]);
    expect(stripeWrites()).toEqual([]);
  });

  it('503 billing_unavailable when the catalog cannot be resolved, as a Sentry error', async () => {
    const res = await script('plan=agency&interval=year');
    expect([res.status, await res.json()]).toEqual([503, { error: 'billing_unavailable' }]);
    expect(h.capture.mock.calls).toEqual([
      [
        'billing.catalog-unavailable',
        {
          level: 'error',
          tags: { signal: 'billing.catalog-unavailable' },
          extra: { reason: 'unresolved lookup keys: crawlmouse_agency_yearly' },
        },
      ],
    ]);
    expect(stripeWrites()).toEqual([]);
  });
});
