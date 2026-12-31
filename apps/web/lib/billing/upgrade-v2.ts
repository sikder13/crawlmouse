/**
 * Pro to Agency on the subscription the account already pays for: a Stripe portal session that opens
 * on the confirmation of one change, this subscription's price to Agency's on the interval asked for.
 * Stripe's page shows what is due, takes the payment and handles a declined card or a bank's
 * confirmation. This module writes nothing to the subscription and opens no checkout, so it does not
 * start a second one, and asking twice opens the same change twice. The account's plan changes when
 * the webhook applies the subscription Stripe confirms (`customer.subscription.updated`).
 *
 * Unused Pro time is credited in every case. On the same interval the renewal date is kept; between
 * monthly and yearly a new period starts today (./upgrade-config.ts). A credit larger than what is due,
 * as from yearly Pro to monthly Agency, stays on the customer's Stripe balance for later invoices.
 *
 * The account's stored state is asked first, then the subscription as Stripe holds it: the mirror can
 * be behind, and it has no column for a cancellation set as a date (`cancel_at`).
 */
import type Stripe from 'stripe';
import { z } from 'zod';
import type { Catalog, Interval } from './catalog';
import type { CheckoutAccounts } from './checkout-v2';
import type { RequestBody } from './request-body';
import { mirrorOf } from './subscription-mirror';
import type { RenewalDate } from './upgrade-config';
import { upgradeRefusal, type UpgradeRefusal } from './upgrade-refusal';

/** Settings › Plan, with what became of the upgrade as `upgrade`. */
export const upgradeReturnPath = (step: string) => `/settings/plan?upgrade=${step}`;

/** The Stripe calls an upgrade makes. */
export interface UpgradeStripe {
  subscriptions: { retrieve(id: string): PromiseLike<Stripe.Subscription> };
  billingPortal: {
    sessions: {
      create(params: Stripe.BillingPortal.SessionCreateParams): PromiseLike<{ url: string }>;
    };
  };
}

export interface UpgradeDeps {
  accounts: Pick<CheckoutAccounts, 'read'>;
  stripe: UpgradeStripe;
  catalog: Catalog;
  /** The id of the upgrade's portal configuration (./upgrade-config.ts). */
  configuration: (renewal: RenewalDate) => Promise<string>;
  /** `resolveOrigin(req)`. */
  origin: string;
  /** Raises an error for the founder. `extra` holds ids and reasons, never a body or a Stripe object. */
  report: (message: string, extra: Readonly<Record<string, string>>) => void;
}

export type UpgradeResult =
  | { ok: true; url: string }
  | { ok: false; status: 409; code: UpgradeRefusal }
  | { ok: false; status: 503; code: 'unavailable' };

const UpgradeBody = z.strictObject({
  interval: z.enum(['month', 'year']),
  accountId: z.uuid().optional(),
});

export type UpgradeInput = z.infer<typeof UpgradeBody>;

/** An upgrade body: Agency's interval, never a price; null for anything else. */
export function parseUpgrade(body: RequestBody): UpgradeInput | null {
  const parsed = UpgradeBody.safeParse(body.fields);
  return parsed.success ? parsed.data : null;
}

/** A Stripe error as its type and code: its message can quote the request. */
function reasonOf(err: unknown): string {
  const e = err as { type?: unknown; code?: unknown; message?: unknown } | null;
  if (typeof e?.type === 'string' && e.type.startsWith('Stripe')) {
    return typeof e.code === 'string' ? `${e.type} ${e.code}` : e.type;
  }
  return String(e?.message ?? err);
}

export async function upgradeToAgency(
  deps: UpgradeDeps,
  { accountId, interval }: { accountId: string; interval: Interval },
): Promise<UpgradeResult> {
  const account = await deps.accounts.read(accountId);
  if (account === null) throw new Error(`account ${accountId} not found`);
  const { state, subscriptionId } = account.snapshot;
  const customer = account.stripeCustomerId;
  const refused = (code: UpgradeRefusal): UpgradeResult => ({ ok: false, status: 409, code });
  const unavailable = (reason: string): UpgradeResult => {
    deps.report('billing.upgrade-unavailable', { accountId, reason });
    return { ok: false, status: 503, code: 'unavailable' };
  };
  // The stored state alone, before any Stripe call; the subscription's own status is asked below.
  const stored = upgradeRefusal(
    state,
    subscriptionId === null ? null : { status: 'active', ending: false },
  );
  if (stored !== null) return refused(stored);
  if (customer === null) return unavailable('the account has no Stripe customer');

  try {
    const sub = await deps.stripe.subscriptions.retrieve(subscriptionId!);
    const payer = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
    if (payer !== customer) return unavailable('the subscription is another customer’s');
    const live = upgradeRefusal(state, {
      status: sub.status,
      ending: sub.cancel_at_period_end || (sub.cancel_at ?? null) !== null,
    });
    if (live !== null) return refused(live);
    const held = await mirrorOf(sub, deps.catalog);
    if ('refused' in held) return unavailable(held.refused);
    // Confirmed a moment ago, and the webhook has not applied it yet.
    if (held.plan === 'agency') return refused('on_agency');

    const session = await deps.stripe.billingPortal.sessions.create({
      customer,
      configuration: await deps.configuration(held.interval === interval ? 'unchanged' : 'now'),
      return_url: `${deps.origin}${upgradeReturnPath('left')}`,
      flow_data: {
        type: 'subscription_update_confirm',
        subscription_update_confirm: {
          subscription: sub.id,
          items: [
            {
              // `mirrorOf` accepts a Pro subscription with one item, its base price.
              id: sub.items.data[0]!.id,
              price: await deps.catalog.priceFor('agency', interval, 'base'),
              quantity: 1,
            },
          ],
        },
        after_completion: {
          type: 'redirect',
          redirect: { return_url: `${deps.origin}${upgradeReturnPath('confirmed')}` },
        },
      },
    });
    return { ok: true, url: session.url };
  } catch (err) {
    return unavailable(reasonOf(err));
  }
}
