/**
 * The customer portal configurations the Pro to Agency upgrade opens (./upgrade-v2.ts). Each lets a
 * subscription change to Agency's monthly or yearly price at once, with the unused time credited and
 * the difference invoiced then, and lets the payer give another card when theirs is declined.
 * Everything else is off. They are configurations of their own: the one `Manage billing` opens
 * (./portal-config.ts) still refuses a plan change.
 *
 * There are two because Stripe keeps the billing date's rule on the configuration. A change that keeps
 * its interval keeps the renewal date (`unchanged`). A change between monthly and yearly starts a new
 * period now (`now`), said outright because Stripe's default differs by the subscription's billing
 * mode: a flexible one keeps its old date.
 *
 * Stripe may leave `products` out of a configuration it returns, so the prices one was written with are
 * kept in its metadata, and a change of price in the catalog is found there.
 */
import type Stripe from 'stripe';
import type { Catalog } from './catalog';
import { keptConfiguration, sameSet, type PortalConfigurationSource } from './portal-config';
import { stripeAccount } from './stripe-account';
import { accountCatalog } from './stripe-catalog';

type Configuration = Stripe.BillingPortal.Configuration;
type Features = Stripe.BillingPortal.ConfigurationCreateParams.Features;
type Product = Stripe.BillingPortal.ConfigurationCreateParams.Features.SubscriptionUpdate.Product;

/** What the change does to the renewal date: kept, or a new period from today. */
export type RenewalDate = 'unchanged' | 'now';

const KEY: Readonly<Record<RenewalDate, string>> = {
  unchanged: 'portal_pro_to_agency',
  now: 'portal_pro_to_agency_new_period',
};
const PRICES = 'crawlmouse_prices';
const ON: ReadonlySet<string> = new Set(['payment_method_update', 'subscription_update']);

/** The Stripe calls this module makes. */
export interface UpgradeConfigurationSource extends PortalConfigurationSource {
  prices: { retrieve(id: string): PromiseLike<{ product: string | { id: string } }> };
}

function features(products: Product[], renewal: RenewalDate): Features {
  return {
    payment_method_update: { enabled: true },
    subscription_update: {
      enabled: true,
      default_allowed_updates: ['price'],
      products,
      proration_behavior: 'always_invoice',
      billing_cycle_anchor: renewal,
    },
    invoice_history: { enabled: false },
    subscription_cancel: { enabled: false },
    customer_update: { enabled: false },
  };
}

/** How a configuration differs from the upgrade's for `prices`, empty when it does not. */
export function upgradeDrift(
  c: Configuration,
  prices: readonly string[],
  renewal: RenewalDate,
): string[] {
  const drift: string[] = [];
  const all = c.features as unknown as Record<string, { enabled?: unknown } | null | undefined>;
  for (const name of ON) if (all[name]?.enabled !== true) drift.push(`${name} is off`);
  for (const [name, feature] of Object.entries(all)) {
    if (!ON.has(name) && feature?.enabled !== false) drift.push(`${name} is on`);
  }
  const update = c.features.subscription_update;
  if (!sameSet(update?.default_allowed_updates ?? [], ['price'])) {
    drift.push('the updates allowed are not the price alone');
  }
  if (update?.proration_behavior !== 'always_invoice') {
    drift.push('the difference is not invoiced at once');
  }
  // Stripe's default, `unchanged`, may come back as null.
  if ((update?.billing_cycle_anchor ?? 'unchanged') !== renewal) {
    drift.push(`the renewal date is not ${renewal}`);
  }
  // A condition would hold a yearly to monthly change until the year ends.
  if ((update?.schedule_at_period_end?.conditions ?? []).length > 0) {
    drift.push('a change can wait for the period end');
  }
  const offered = update?.products?.flatMap((p) => p.prices);
  if (
    c.metadata?.[PRICES] !== prices.join(',') ||
    (offered !== undefined && !sameSet(offered, prices))
  ) {
    drift.push('the prices differ');
  }
  return drift;
}

/** The upgrade configuration's id for these Agency prices, created or repaired as needed. */
export async function upgradeConfiguration(
  stripe: UpgradeConfigurationSource,
  prices: readonly string[],
  renewal: RenewalDate,
): Promise<string> {
  const byProduct = new Map<string, string[]>();
  for (const price of prices) {
    const { product } = await stripe.prices.retrieve(price);
    const id = typeof product === 'string' ? product : product.id;
    byProduct.set(id, [...(byProduct.get(id) ?? []), price]);
  }
  return keptConfiguration(stripe, {
    key: KEY[renewal],
    features: features(
      [...byProduct].map(([product, of]) => ({ product, prices: of })),
      renewal,
    ),
    metadata: { [PRICES]: prices.join(',') },
    drift: (c) => upgradeDrift(c, prices, renewal),
  });
}

/** Agency's own monthly and yearly prices, by the catalog. */
export const agencyPrices = (catalog: Catalog): Promise<string[]> =>
  Promise.all([
    catalog.priceFor('agency', 'month', 'base'),
    catalog.priceFor('agency', 'year', 'base'),
  ]);

const shared = new Map<string, Promise<string>>();

/**
 * The Crawlmouse account's upgrade configuration, looked up once per process for each renewal rule
 * and the catalog's prices; a failure is retried.
 */
export async function accountUpgradeConfiguration(renewal: RenewalDate): Promise<string> {
  const prices = await agencyPrices(accountCatalog());
  const key = `${renewal} ${prices.join(',')}`;
  const known = shared.get(key);
  if (known !== undefined) return known;
  const lookup = upgradeConfiguration(stripeAccount(), prices, renewal);
  shared.set(key, lookup);
  lookup.catch(() => shared.delete(key));
  return lookup;
}
