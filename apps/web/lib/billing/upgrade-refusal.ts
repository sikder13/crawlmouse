/**
 * Whether an account may move its own subscription from Pro to Agency, apart from the upgrade itself
 * so a page can ask the same question without importing Stripe: the upgrade route, Pricing and
 * Plan & billing each call this.
 *
 * An account that pays for Pro now may. The others keep what they had before the upgrade:
 * - a Pro trial has no subscription to change, or one that has not been paid yet; it buys Agency at
 *   the checkout;
 * - one past due owes for Pro first: Stripe would credit time that has not been paid for;
 * - one set to end would be charged for a plan that then stops at the period's end.
 */
import type { AccountState } from '@crawlmouse/types/v2';

export type UpgradeRefusal = 'on_agency' | 'not_pro' | 'past_due' | 'not_active' | 'ending';

export interface FollowedPlan {
  /** Stripe's subscription status. */
  status: string;
  /** Set to cancel, at the period's end or on a date. */
  ending: boolean;
}

/** Why the account may not upgrade now, or null when it may. `sub` is the one it follows. */
export function upgradeRefusal(
  state: AccountState,
  sub: FollowedPlan | null,
): UpgradeRefusal | null {
  if (state === 'agency' || state === 'agency_trial') return 'on_agency';
  if (state === 'past_due') return 'past_due';
  if (state !== 'pro' || sub === null) return 'not_pro';
  if (sub.status === 'past_due') return 'past_due';
  if (sub.status !== 'active') return 'not_active';
  return sub.ending ? 'ending' : null;
}
