import type { Tier } from '../../entitlement-v2';

/**
 * S-10: the developer tickets an account may send by email, by tier; null is no limit. A ticket is a
 * `fix_email_requests` row, so the count is the account's own, whichever member sent it.
 */
export const TICKETS_PER_ACCOUNT: Readonly<Record<Tier, number | null>> = Object.freeze({
  free: 3,
  pro: null,
  agency: null,
});

/** The gate a refusal names when the plan's tickets are spent. */
export const TICKETS_GATE = 'tickets';
