/**
 * A customer who went back to Free and buys again, over PGlite with every migration: the webhook's
 * deletion leaves nothing that stops a purchase, Pricing offers both plans, the checkout uses the
 * Stripe customer the account has, and the sites paused when the plan ended run again, oldest first
 * and up to the new plan's limit. No site is removed.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { postgrestOver } from '../../__tests__/helpers/postgrest-pglite';
import { pricingView, type PricingFlags } from '../v2/view/pricing';
import { fakeCatalog } from './catalog.fake';
import { checkoutV2, supabaseCheckoutAccounts, type CheckoutDeps } from './checkout-v2';
import { FREE_START, next } from './state-machine';
import { payloads, stripeEvent, type FakeSubscription } from './stripe.fake';
import { webhookWorld, type WebhookWorld } from './webhook-db.pglite';

vi.mock('server-only', () => ({}));

const T0 = 4_070_908_800;
const HOUR = 3600;
const NOW = new Date('2099-06-01T00:00:00Z');
const INTERVALS = ['month', 'year'] as const;
const FLAGS: PricingFlags = {
  accountDoor: true,
  checksPublic: true,
  billing: true,
  agencySales: true,
  directBuy: true,
  upgrade: true,
};

let w: WebhookWorld;
beforeAll(async () => {
  w = await webhookWorld();
}, 120_000);
afterAll(async () => {
  await w?.db.close();
});

let n = 0;
async function buyer() {
  const id = `ret${++n}`;
  const customer = `cus_${id}`;
  const accountId = await w.account(customer);
  let events = 0;
  const buy = async (plan: 'pro' | 'agency', at: number): Promise<FakeSubscription> => {
    const sub = w.stripe.put({
      id: `sub_${id}_${++events}`,
      customer,
      status: 'active',
      plan,
      interval: 'month',
      seats: 0,
      sites: 0,
      trialEnd: null,
      periodEnd: at + 30 * 24 * HOUR,
      cancelAtPeriodEnd: false,
    });
    await w.deliver(
      stripeEvent(
        'checkout.session.completed',
        payloads.checkout({
          session: `cs_${sub.id}`,
          accountId,
          customer,
          subscription: sub.id,
          created: at - 30,
        }),
        { id: `evt_${sub.id}_buy`, created: at },
      ),
    );
    return sub;
  };
  /** The period of a cancelled subscription ends: Stripe deletes it. */
  const end = async (sub: FakeSubscription, at: number) => {
    w.stripe.update(sub.id, { status: 'canceled', cancelAtPeriodEnd: true });
    await w.deliver(
      stripeEvent('customer.subscription.deleted', payloads.subscription(w.stripe.get(sub.id)), {
        id: `evt_${sub.id}_end`,
        created: at,
      }),
    );
  };
  const account = async () =>
    (
      await w.db.query<{ state: string; current_subscription_id: string | null }>(
        `select state, current_subscription_id from public.accounts where id = $1`,
        [accountId],
      )
    ).rows[0]!;
  /** Each site by its number, oldest first: the reason it is paused, or null while it runs. */
  const sites = async () =>
    (
      await w.db.query<{ paused_reason: string | null; removed_at: Date | null }>(
        `select paused_reason, removed_at from public.sites where account_id = $1 order by created_at`,
        [accountId],
      )
    ).rows.map((s) => (s.removed_at === null ? s.paused_reason : 'removed'));
  return { accountId, customer, buy, end, account, sites };
}

describe('after the paid period has ended', () => {
  it.each([
    ['pro', 5],
    ['agency', 7],
  ] as const)('Agency, cancelled, Free, then %s: %i of 7 sites run', async (plan, running) => {
    const b = await buyer();
    const first = await b.buy('agency', T0);
    for (let i = 0; i < 7; i++) {
      await w.db.query(
        `insert into public.sites (account_id, host, schedule_cadence, schedule_iso_weekday,
                                   schedule_hour_local, created_at)
         values ($1, $2, 'weekly', 1, 6, now() - make_interval(hours => $3))`,
        [b.accountId, `s${i}.example`, 100 - i],
      );
    }
    await b.end(first, T0 + 10 * HOUR);
    expect(await b.account()).toEqual({ state: 'free', current_subscription_id: null });
    expect(await b.sites()).toEqual([null, ...Array(6).fill('trial_ended')]);

    // Pricing sells both plans, on both intervals, to the account as it is stored.
    const accounts = supabaseCheckoutAccounts(postgrestOver(w.db));
    const stored = (await accounts.read(b.accountId))!;
    for (const interval of INTERVALS) {
      const { plans } = pricingView(
        {
          kind: 'signed_in',
          account: {
            id: b.accountId,
            owner: true,
            tier: 'free',
            snapshot: stored.snapshot,
            customer: stored.stripeCustomerId,
            followed: null,
          },
          agency: { held: false, used: null },
        },
        interval,
        NOW,
        FLAGS,
      );
      for (const tier of ['pro', 'agency'] as const) {
        const card = plans.find((p) => p.tier === tier)!;
        expect([card.action, card.buy]).toContainEqual(
          expect.objectContaining({
            action: '/api/billing/checkout',
            fields: { plan: tier, interval, accountId: b.accountId },
          }),
        );
      }
    }

    // The checkout opens for the customer the account has, and makes no other.
    const createCustomer = vi.fn();
    const createSession = vi.fn(async (_: { customer?: string }) => ({ url: 'https://c.test/' }));
    const deps = {
      accounts,
      catalog: fakeCatalog(),
      origin: 'https://crawlmouse.com',
      now: () => NOW,
      report: vi.fn(),
      stripe: {
        customers: { create: createCustomer },
        checkout: {
          sessions: { list: async function* () {}, expire: vi.fn(), create: createSession },
        },
      },
    } as unknown as CheckoutDeps;
    expect(
      await checkoutV2(deps, {
        accountId: b.accountId,
        userId: 'u1',
        email: 'a@example.com',
        plan,
        interval: 'year',
      }),
    ).toEqual({ ok: true, url: 'https://c.test/' });
    expect(createCustomer).not.toHaveBeenCalled();
    expect(createSession.mock.calls[0]![0].customer).toBe(b.customer);

    const second = await b.buy(plan, T0 + 20 * HOUR);
    expect(await b.account()).toEqual({ state: plan, current_subscription_id: second.id });
    expect(await b.sites()).toEqual(
      Array.from({ length: 7 }, (_, i) => (i < running ? null : 'trial_ended')),
    );
    expect(w.stripe.alerts).toEqual([]);
  });
});

describe('after a trial with no card has ended', () => {
  it('either plan can be bought at once, on either interval', () => {
    const started = next(FREE_START, {
      type: 'trial_started',
      variant: 'no_card',
      at: new Date('2026-12-01T00:00:00Z'),
    } as never).state;
    const ended = next(started, {
      type: 'trial_expired',
      at: new Date('2026-12-20T00:00:00Z'),
    } as never).state;
    expect(ended).toMatchObject({ state: 'free', subscriptionId: null });
    expect(ended.trialUsedAt).not.toBeNull();
    for (const interval of INTERVALS) {
      const { plans } = pricingView(
        {
          kind: 'signed_in',
          account: { id: 'a', owner: true, tier: 'free', snapshot: ended, customer: null },
          agency: { held: false, used: null },
        },
        interval,
        new Date('2026-12-20T00:01:00Z'),
        FLAGS,
      );
      for (const tier of ['pro', 'agency'] as const) {
        const card = plans.find((p) => p.tier === tier)!;
        expect([card.action, card.buy]).toContainEqual(
          expect.objectContaining({
            action: '/api/billing/checkout',
            fields: { plan: tier, interval, accountId: 'a' },
          }),
        );
      }
    }
  });
});
