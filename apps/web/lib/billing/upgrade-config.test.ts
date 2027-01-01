import type Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { fakeCatalog } from './catalog.fake';
import { portalDrift } from './portal-config';
import { agencyPrices, upgradeConfiguration, upgradeDrift } from './upgrade-config';

type Configuration = Stripe.BillingPortal.Configuration;

const MONTH = 'price_crawlmouse_agency_monthly';
const YEAR = 'price_crawlmouse_agency_yearly';
const PRICES = [MONTH, YEAR];

/** What Stripe is sent, written out independently of the module. */
const sent = (renewal: 'now' | 'unchanged') => ({
  payment_method_update: { enabled: true },
  subscription_update: {
    enabled: true,
    default_allowed_updates: ['price'],
    products: [{ product: 'prod_agency', prices: PRICES }],
    proration_behavior: 'always_invoice',
    billing_cycle_anchor: renewal,
  },
  invoice_history: { enabled: false },
  subscription_cancel: { enabled: false },
  customer_update: { enabled: false },
});

/** A Stripe that keeps what it is given and, as Stripe may, answers without the products. */
function stripeKeeping(kept: Configuration[] = []) {
  const answer = (id: string, p: { features?: unknown; metadata?: unknown }) => {
    const features = structuredClone(p.features) as ReturnType<typeof sent>;
    delete (features.subscription_update as { products?: unknown }).products;
    return { id, metadata: p.metadata, features } as unknown as Configuration;
  };
  const create = vi.fn(async (p: Stripe.BillingPortal.ConfigurationCreateParams) => {
    const c = answer(`bpc_${kept.length + 1}`, p);
    kept.push(c);
    return c;
  });
  const update = vi.fn(async (id: string, p: Stripe.BillingPortal.ConfigurationUpdateParams) => {
    const c = answer(id, p);
    kept[kept.findIndex((k) => k.id === id)] = c;
    return c;
  });
  return {
    create,
    update,
    source: {
      prices: { retrieve: async () => ({ product: 'prod_agency' }) },
      billingPortal: {
        configurations: {
          list: () =>
            (async function* () {
              yield* kept;
            })(),
          create,
          update,
        },
      },
    },
  };
}

describe('upgradeConfiguration', () => {
  it('sells Agency’s two prices', async () => {
    expect(await agencyPrices(fakeCatalog())).toEqual(PRICES);
  });

  it.each([
    ['unchanged', 'portal_pro_to_agency'],
    ['now', 'portal_pro_to_agency_new_period'],
  ] as const)('%s: made once under its own key, then found', async (renewal, key) => {
    const s = stripeKeeping();
    const id = await upgradeConfiguration(s.source, PRICES, renewal);
    expect(s.create.mock.calls).toEqual([
      [
        {
          features: sent(renewal),
          metadata: { crawlmouse_prices: PRICES.join(','), crawlmouse_key: key },
        },
      ],
    ]);
    expect(await upgradeConfiguration(s.source, PRICES, renewal)).toBe(id);
    expect(s.create).toHaveBeenCalledTimes(1);
    expect(s.update).not.toHaveBeenCalled();
  });

  it('keeps the two apart, and neither is the configuration Manage billing opens', async () => {
    const kept: Configuration[] = [];
    const s = stripeKeeping(kept);
    const a = await upgradeConfiguration(s.source, PRICES, 'unchanged');
    const b = await upgradeConfiguration(s.source, PRICES, 'now');
    expect(a).not.toBe(b);
    for (const c of kept) {
      expect(c.metadata!.crawlmouse_key).not.toBe('portal_v2_billing');
      expect(portalDrift(c)).toContain('subscription_update is on');
    }
  });

  it('is written again when the catalog’s prices change', async () => {
    const s = stripeKeeping();
    const id = await upgradeConfiguration(s.source, PRICES, 'now');
    expect(await upgradeConfiguration(s.source, ['price_new', YEAR], 'now')).toBe(id);
    expect(s.update.mock.calls[0]![1]).toMatchObject({
      metadata: { crawlmouse_prices: `price_new,${YEAR}` },
      features: {
        subscription_update: { products: [{ prices: ['price_new', YEAR] }] },
      },
    });
  });
});

describe('upgradeDrift', () => {
  const config = (change: Record<string, unknown> = {}, update: Record<string, unknown> = {}) =>
    ({
      id: 'bpc_1',
      metadata: { crawlmouse_prices: PRICES.join(',') },
      features: {
        ...sent('unchanged'),
        ...change,
        subscription_update: { ...sent('unchanged').subscription_update, ...update },
      },
    }) as unknown as Configuration;

  it('is empty for the upgrade’s own, with a null renewal date read as unchanged', () => {
    expect(upgradeDrift(config(), PRICES, 'unchanged')).toEqual([]);
    expect(upgradeDrift(config({}, { billing_cycle_anchor: null }), PRICES, 'unchanged')).toEqual(
      [],
    );
  });

  it.each<[string, Configuration]>([
    ['cancelling on', config({ subscription_cancel: { enabled: true } })],
    ['a card change off', config({ payment_method_update: { enabled: false } })],
    ['the update off', config({}, { enabled: false })],
    ['quantities allowed', config({}, { default_allowed_updates: ['price', 'quantity'] })],
    ['no proration', config({}, { proration_behavior: 'none' })],
    ['a new period', config({}, { billing_cycle_anchor: 'now' })],
    [
      'a wait for the period end',
      config({}, { schedule_at_period_end: { conditions: [{ type: 'shortening_interval' }] } }),
    ],
    ['another price', config({}, { products: [{ product: 'p', prices: [MONTH, 'price_x'] }] })],
  ])('names %s', (_, c) => {
    expect(upgradeDrift(c, PRICES, 'unchanged')).toHaveLength(1);
  });
});
