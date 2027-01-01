/**
 * Whether Stripe holds a subscription as set to end, and undoing it. Stripe says so in one of two
 * fields: `cancel_at_period_end`, which our own cancel sets, or a date in `cancel_at`, which its portal
 * sets on a subscription with flexible billing. Either one ends the plan, so both are read and both
 * are cleared.
 */
import type Stripe from 'stripe';

type Ending = Pick<Stripe.Subscription, 'cancel_at_period_end' | 'cancel_at'>;

export const setToEnd = (sub: Partial<Ending>): boolean =>
  sub.cancel_at_period_end === true || (sub.cancel_at ?? null) !== null;

/** Withdraws a pending cancellation; the subscription as Stripe answers it, unchanged if it had none. */
export async function withdrawCancel<S extends Ending>(
  sub: S,
  update: (params: Stripe.SubscriptionUpdateParams) => PromiseLike<S>,
): Promise<S> {
  let now = sub;
  if (now.cancel_at_period_end) now = await update({ cancel_at_period_end: false });
  // Stripe refuses the two in one request, and clearing the first can clear the date with it.
  if ((now.cancel_at ?? null) !== null) now = await update({ cancel_at: '' });
  return now;
}
