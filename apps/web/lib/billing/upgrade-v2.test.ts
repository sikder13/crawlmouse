import type Stripe from 'stripe';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { fakeCatalog } from './catalog.fake';
import { FREE_START, type EntitlementSnapshot } from './state-machine';
import { stripeSubscription, type FakeSubscription } from './stripe.fake';
import { CatalogError } from './stripe-catalog';
import { parseUpgrade, upgradeToAgency, type UpgradeDeps } from './upgrade-v2';

const ACCOUNT = '0b8c6f8e-3c55-4d1b-9a7a-2f0c4f9d6c11';
const ORIGIN = 'https://crawlmouse.com';
const PRO: EntitlementSnapshot = {
  ...FREE_START,
  state: 'pro',
  tier: 'pro',
  subscriptionId: 'sub_1',
};

let snapshot: EntitlementSnapshot;
let customer: string | null;
let sub: FakeSubscription;
let extra: Partial<Stripe.Subscription>;
const retrieve = vi.fn(
  async (_id: string) => ({ ...stripeSubscription(sub), ...extra }) as Stripe.Subscription,
);
const create = vi.fn(async (_p: Stripe.BillingPortal.SessionCreateParams) => ({
  url: 'https://billing.stripe.com/p/session/x',
}));
const report = vi.fn();
const configuration = vi.fn(async (renewal: string) => `bpc_${renewal}`);

const deps = (): UpgradeDeps => ({
  accounts: { read: async () => ({ snapshot, stripeCustomerId: customer }) },
  stripe: { subscriptions: { retrieve }, billingPortal: { sessions: { create } } },
  catalog: fakeCatalog(),
  configuration,
  origin: ORIGIN,
  report,
});
const run = (interval: 'month' | 'year' = 'month') =>
  upgradeToAgency(deps(), { accountId: ACCOUNT, interval });

beforeEach(() => {
  snapshot = PRO;
  customer = 'cus_1';
  extra = {};
  sub = {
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
  };
  vi.clearAllMocks();
});

describe('parseUpgrade', () => {
  it('takes an interval and at most the account', () => {
    const parse = (fields: Record<string, unknown>) => parseUpgrade({ kind: 'form', fields });
    expect(parse({ interval: 'year', accountId: ACCOUNT })).toEqual({
      interval: 'year',
      accountId: ACCOUNT,
    });
    for (const bad of [{}, { interval: 'week' }, { interval: 'month', price: 'price_x' }]) {
      expect(parse(bad)).toBeNull();
    }
  });
});

describe('upgradeToAgency', () => {
  it.each([
    ['month', 'month', 'price_crawlmouse_agency_monthly', 'bpc_unchanged'],
    ['month', 'year', 'price_crawlmouse_agency_yearly', 'bpc_now'],
    ['year', 'year', 'price_crawlmouse_agency_yearly', 'bpc_unchanged'],
    ['year', 'month', 'price_crawlmouse_agency_monthly', 'bpc_now'],
  ] as const)('Pro by the %s to Agency by the %s', async (from, to, price, config) => {
    sub.interval = from;
    expect(await run(to)).toEqual({ ok: true, url: 'https://billing.stripe.com/p/session/x' });
    expect(create.mock.calls).toEqual([
      [
        {
          customer: 'cus_1',
          configuration: config,
          return_url: `${ORIGIN}/settings/plan?upgrade=left`,
          flow_data: {
            type: 'subscription_update_confirm',
            subscription_update_confirm: {
              subscription: 'sub_1',
              items: [{ id: 'si_sub_1_base', price, quantity: 1 }],
            },
            after_completion: {
              type: 'redirect',
              redirect: { return_url: `${ORIGIN}/settings/plan?upgrade=confirmed` },
            },
          },
        },
      ],
    ]);
  });

  it('asked twice, opens the same change to the one subscription twice', async () => {
    await run();
    await run();
    expect(create.mock.calls[0]).toEqual(create.mock.calls[1]);
  });

  it.each<[string, Partial<EntitlementSnapshot>, string]>([
    ['on Agency', { state: 'agency', tier: 'agency' }, 'on_agency'],
    ['past due', { state: 'past_due' }, 'past_due'],
    ['on a Pro trial', { state: 'pro_trial', subscriptionId: null }, 'not_pro'],
    ['on Free', { state: 'free', tier: 'free', subscriptionId: null }, 'not_pro'],
  ])('refuses an account %s, with no Stripe call', async (_, change, code) => {
    snapshot = { ...PRO, ...change };
    expect(await run()).toEqual({ ok: false, status: 409, code });
    expect(retrieve).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it.each<[string, () => void, string]>([
    ['past due', () => (sub.status = 'past_due'), 'past_due'],
    ['trialing', () => (sub.status = 'trialing'), 'not_active'],
    ['set to end with its period', () => (sub.cancelAtPeriodEnd = true), 'ending'],
    ['set to end on a date', () => (extra = { cancel_at: 4_070_908_800 }), 'ending'],
    ['on Agency already', () => (sub.plan = 'agency'), 'on_agency'],
  ])('refuses a subscription Stripe holds as %s', async (_, change, code) => {
    change();
    expect(await run()).toEqual({ ok: false, status: 409, code });
    expect(create).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it.each<[string, () => void]>([
    ['no customer', () => (customer = null)],
    ['another customer’s subscription', () => (sub.customer = 'cus_2')],
    ['prices that are not ours', () => (sub.priceIds = ['price_other'])],
    [
      'the prices not listed',
      () => configuration.mockRejectedValueOnce(new CatalogError('unresolved lookup keys')),
    ],
    [
      'Stripe refusing the session',
      () =>
        create.mockRejectedValueOnce(
          Object.assign(new Error('No such customer cus_1'), {
            type: 'StripeInvalidRequestError',
            code: 'resource_missing',
          }),
        ),
    ],
  ])('says it is unavailable, and reports, for %s', async (_, change) => {
    change();
    expect(await run()).toEqual({ ok: false, status: 503, code: 'unavailable' });
    expect(report).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(report.mock.calls)).not.toContain('cus_1');
  });
});
