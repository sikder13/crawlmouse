/**
 * The v2 Stripe webhook's handler (CC-03 D2, D4, D5; spec 03, "The webhook"). The route
 * (app/api/webhooks/stripe-account/route.ts) verifies the signature and calls this; the sandbox
 * smoke calls it against PGlite.
 *
 * 1. An event of the other mode is refused, its ledger row left undecided, so a retry after the
 *    mode is set right is processed.
 * 2. The ledger row: a processed event does nothing; a decided one whose effects were not confirmed
 *    sends them again.
 * 3. Normalise (./stripe-normalise.ts), then decide through the machine or record, in one
 *    `apply_stripe_event` call that also stores the planned effects. A decision made on an account
 *    that changed meanwhile, or a customer binding that lost a race, is normalised and decided again,
 *    at most three more times.
 * 4. Send the effects the call recorded (the stored plan, not the one it was asked to store), then
 *    stamp `processed_at`.
 *
 * A failure anywhere throws, so the route answers 500 and Stripe retries.
 */
import type Stripe from 'stripe';
import { dispatchPlanned, planEffects, type PlannedEffect } from './effects';
import { paymentEvents, plannedCaptures } from './payment-events';
import type { EntitlementSnapshot, Transition } from './state-machine';
import { applyEntitlementTransition, EntitlementConflictError } from './state-machine-apply';
import { normalise, orphanEffects, type Decision, type Report } from './stripe-normalise';
import {
  BindingConflictError,
  eventStore,
  recordDecision,
  type RecordedDecision,
  type WebhookDb,
} from './webhook-db';
import type { StripeReads, WebhookDeps, WebhookOutcome } from './webhook-types';

/** Re-decisions after a conflict, beyond the first. */
export const MAX_RERUNS = 3;

export interface WebhookReport extends Report {
  eventId: string;
  type: string;
  accountId: string | null;
}

export interface WebhookOptions {
  /** The clock the one-hour retry for an unknown customer is measured on. */
  now?: () => Date;
  /** Where operator reports go; the route sends them to Sentry. */
  report?: (report: WebhookReport) => void;
}

function logReport(r: WebhookReport): void {
  console.warn(`[stripe-account-webhook] ${r.message} for ${r.type} ${r.eventId}`);
}

/** The Stripe reads the handler makes, over a client of the Crawlmouse account. */
export function stripeReads(stripe: Stripe): StripeReads {
  return {
    retrieveSubscription: (id) => stripe.subscriptions.retrieve(id),
    retrieveCharge: (id) => stripe.charges.retrieve(id),
    async cardLast4(customerId, subscriptionId) {
      if (subscriptionId !== null) {
        const sub = await stripe.subscriptions.retrieve(subscriptionId, {
          expand: ['default_payment_method'],
        });
        if (sub.default_payment_method) return cardDigits(sub.default_payment_method);
      }
      const customer = await stripe.customers.retrieve(customerId, {
        expand: ['invoice_settings.default_payment_method'],
      });
      if (customer.deleted) return null;
      return cardDigits(customer.invoice_settings?.default_payment_method ?? null);
    },
  };
}

/** A payment method's card digits, read from an expanded object; an id or another type gives none. */
function cardDigits(pm: string | Stripe.PaymentMethod | null): string | null {
  if (pm === null || typeof pm === 'string' || pm.type !== 'card') return null;
  return pm.card?.last4 ?? null;
}

/** The events after which the card Stripe charges may have changed (note 032). */
const CARD_EVENTS: ReadonlySet<string> = new Set([
  'checkout.session.completed',
  'invoice.paid',
  'setup_intent.succeeded',
  'customer.updated',
  'customer.subscription.updated',
]);
const LAST4 = /^[0-9]{4}$/;

/** The customer an event is about: the object itself for customer.updated, else its `customer`. */
function customerOf(event: Stripe.Event): string | null {
  const o = event.data.object as { object?: string; id?: string; customer?: unknown };
  if (o.object === 'customer') return typeof o.id === 'string' ? o.id : null;
  const c = o.customer;
  if (typeof c === 'string') return c;
  if (c && typeof c === 'object' && typeof (c as { id?: unknown }).id === 'string') {
    return (c as { id: string }).id;
  }
  return null;
}

/**
 * `accounts.card_last4` from the card Stripe holds now (note 032): the last four digits and nothing
 * else of the card. It reads Stripe's present card, not the event's, so events in any order leave
 * the latest. It runs before the ledger stamp, so a processed event delivered again reads nothing;
 * a read that fails is reported with ids alone and holds up nothing: the next such event reads again.
 */
async function syncCard<Db extends WebhookDb>(
  event: Stripe.Event,
  deps: WebhookDeps<Db>,
  report: (r: WebhookReport) => void,
): Promise<void> {
  if (!CARD_EVENTS.has(event.type)) return;
  const customer = customerOf(event);
  if (customer === null) return;
  let accountId: string | null = null;
  try {
    accountId = await deps.db.accountByCustomer(customer);
    if (accountId === null) return;
    const account = await deps.db.accountById(accountId);
    if (account === null) return;
    const digits = await deps.stripe.cardLast4(customer, account.currentSubscriptionId);
    await deps.db.setCardLast4(accountId, digits !== null && LAST4.test(digits) ? digits : null);
  } catch {
    report({
      level: 'warning',
      message: 'the card on file could not be read or written',
      detail: { customer },
      eventId: event.id,
      type: event.type,
      accountId,
    });
  }
}

/**
 * The payment events of a decision, keyed to the account's owner (CC-41 D3). With no owner, or when
 * planning them throws, the decision plans none and a report says so: analytics never holds up a
 * decision.
 */
async function capturesFor(
  d: Extract<Decision, { kind: 'apply' }>,
  before: EntitlementSnapshot,
  transition: Transition,
  stripe: Stripe.Event,
  db: Pick<WebhookDb, 'ownerUserId'>,
): Promise<PlannedEffect[]> {
  try {
    const events = paymentEvents({
      stripe,
      event: d.event,
      before,
      transition,
      mirror: d.write.subscription?.mirror ?? null,
    });
    if (events.length === 0) return [];
    const owner = await db.ownerUserId(d.accountId);
    if (owner === null) {
      d.reports.push({
        level: 'warning',
        message: 'billing.webhook.capture_without_owner',
        detail: { events: events.map((e) => e.event).join(',') },
      });
      return [];
    }
    return plannedCaptures(events, { stripe, distinctId: owner, accountId: d.accountId });
  } catch (err) {
    d.reports.push({
      level: 'error',
      message: 'billing.webhook.capture_unplanned',
      detail: { reason: (err as Error).message },
    });
    return [];
  }
}

/**
 * The effects of an applied or ignored transition: the machine's, a cancellation of a disputed
 * account's subscription (spec 03, Q13), for a checkout the orphan rules (Q10): its own
 * subscription when its grant was ignored and the account does not already follow it (a repeated
 * completion, for a paid checkout or an agency trial alike), the subscription it replaced when it
 * applied; and last, the payment events for PostHog.
 */
async function planFor(
  d: Extract<Decision, { kind: 'apply' }>,
  before: EntitlementSnapshot,
  transition: Transition,
  event: Stripe.Event,
  deps: Pick<WebhookDeps<WebhookDb>, 'db' | 'stripe'>,
): Promise<PlannedEffect[]> {
  const stripe = deps.stripe;
  const source = d.write.eventId;
  const planned = planEffects(transition.effects, {
    accountId: d.accountId,
    source,
    before,
    after: transition.state,
  });
  const followed = transition.state.subscriptionId;
  if (d.event.type === 'dispute_created' && followed !== null) {
    planned.push({ kind: 'cancel', subscriptionId: followed, reason: 'disputed', source });
  }
  if (d.checkout !== null) {
    if (transition.outcome === 'ignored') {
      if (before.subscriptionId !== d.checkout.subscriptionId) {
        planned.push(...orphanEffects(d.checkout, d.accountId, source));
      }
    } else if (before.subscriptionId !== null && before.subscriptionId !== followed) {
      const replaced = await stripe.retrieveSubscription(before.subscriptionId);
      planned.push(
        ...orphanEffects(
          { subscriptionId: replaced.id, status: replaced.status },
          d.accountId,
          source,
        ),
      );
    }
  }
  planned.push(...(await capturesFor(d, before, transition, event, deps.db)));
  return planned;
}

interface Decided {
  decision: Decision;
  recorded: RecordedDecision;
  /** Whether the call recorded what the machine decided, rather than the out-of-order guard's no. */
  asMachine: boolean;
}

async function decideOnce<Db extends WebhookDb>(
  event: Stripe.Event,
  deps: WebhookDeps<Db>,
  now: Date,
): Promise<Decided> {
  const decision = await normalise(event, {
    db: deps.db,
    stripe: deps.stripe,
    catalog: deps.catalog,
    now,
  });
  if (decision.kind === 'record') {
    const recorded = await recordDecision(
      deps.db,
      decision.write,
      decision.reason,
      decision.effects,
    );
    return { decision, recorded, asMachine: false };
  }
  const store = eventStore(deps.db, decision.write, (before, transition) =>
    planFor(decision, before, transition, event, deps),
  );
  const { transition } = await applyEntitlementTransition(
    store,
    decision.accountId,
    decision.event,
  );
  const recorded = store.recorded();
  if (recorded === null) throw new Error('the webhook store recorded no decision');
  const reason = transition.outcome === 'ignored' ? transition.reason : null;
  return {
    decision,
    recorded,
    asMachine:
      recorded.handled === (transition.outcome === 'applied') && recorded.reason === reason,
  };
}

async function decide<Db extends WebhookDb>(
  event: Stripe.Event,
  deps: WebhookDeps<Db>,
  now: () => Date,
): Promise<Decided> {
  for (let rerun = 0; ; rerun++) {
    try {
      return await decideOnce(event, deps, now());
    } catch (err) {
      const conflict =
        err instanceof EntitlementConflictError || err instanceof BindingConflictError;
      if (!conflict || rerun >= MAX_RERUNS) throw err;
    }
  }
}

async function finish<Db extends WebhookDb>(
  deps: WebhookDeps<Db>,
  event: Stripe.Event,
  effects: readonly PlannedEffect[],
  report: (r: WebhookReport) => void,
): Promise<void> {
  await dispatchPlanned(effects, deps.sinks);
  await syncCard(event, deps, report);
  await deps.db.stamp(event.id);
}

export async function applyStripeEvent<Db extends WebhookDb>(
  event: Stripe.Event,
  deps: WebhookDeps<Db>,
  options: WebhookOptions = {},
): Promise<WebhookOutcome> {
  const now = options.now ?? (() => new Date());
  const report = options.report ?? logReport;
  const ledger = { id: event.id, type: event.type, livemode: event.livemode };

  if (event.livemode !== deps.livemode) {
    await deps.db.recordRefused(ledger, 'livemode_mismatch');
    return { outcome: 'refused', reason: 'livemode_mismatch' };
  }

  const state = await deps.db.begin(ledger);
  if (state.kind === 'processed') return { outcome: 'duplicate' };
  if (state.kind === 'decided') {
    await finish(deps, event, state.effects, report);
    return { outcome: 'resumed' };
  }

  const { decision, recorded, asMachine } = await decide(event, deps, now);
  if (recorded.decidedBefore) {
    await finish(deps, event, recorded.effects, report);
    return { outcome: 'resumed' };
  }
  for (const r of decision.reports) {
    report({ ...r, eventId: event.id, type: event.type, accountId: decision.accountId });
  }
  await finish(deps, event, recorded.effects, report);
  return {
    outcome: recorded.handled ? 'applied' : asMachine ? 'ignored' : 'recorded',
    accountId: decision.accountId,
    reason: recorded.reason,
  };
}
