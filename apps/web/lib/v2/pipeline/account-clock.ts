/**
 * An account's entitlement clock, read from its accounts row. Moved out of load-for.ts for S-14.
 *
 * It sits apart from load-for.ts, which imports load.ts, so fix-verified.ts (imported by persist.ts)
 * can read the clock without reaching load.ts. Some tests mock load.ts and import a PGlite stand-in
 * inside that mock, and the stand-in reaches persist.ts. If persist.ts led back to load.ts, the mock
 * and the stand-in would wait on each other, and the test file would never finish loading.
 */
import type { EntitlementClock } from '../../entitlement-v2';

const date = (value: unknown): Date | null => (typeof value === 'string' ? new Date(value) : null);

/** An `accounts` row's entitlement columns, as PostgREST returns them, as the clock `effectiveTier` reads. */
export function clockFromAccountRow(row: Record<string, unknown>): EntitlementClock {
  return {
    state: row.state as EntitlementClock['state'],
    tier: row.tier as EntitlementClock['tier'],
    pastDueTier: (row.past_due_tier ?? null) as EntitlementClock['pastDueTier'],
    pastDueSince: date(row.past_due_since),
    trialVariant: (row.trial_variant ?? null) as EntitlementClock['trialVariant'],
    trialEndsAt: date(row.trial_ends_at),
  };
}

/** The columns `clockFromAccountRow` reads. */
export const ACCOUNT_CLOCK_COLUMNS =
  'state, tier, past_due_tier, past_due_since, trial_variant, trial_ends_at';
