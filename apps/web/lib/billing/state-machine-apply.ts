/**
 * Applies one entitlement event to an account: read it, run `next()`, and write the result through
 * the `apply_entitlement_transition` RPC (migration 001), which does it in one transaction and
 * refuses the write when the account changed since it was read.
 *
 * Its callers are CC-03's v2 Stripe webhook and our clock (the trial and past-due functions), both
 * behind V2_BILLING, and the first-login hook, which reads through `load` only.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AccountState } from '@crawlmouse/types/v2';
import { GATES, NO_EXTRAS, type Extras, type PaidTier, type Tier } from '../entitlement-v2';
import {
  next,
  sameSnapshot,
  type EntitlementEvent,
  type EntitlementSnapshot,
  type Transition,
  type TrialVariant,
} from './state-machine';
import type { SiteEffect } from './state-machine-sites';

/** The `accounts` columns this module reads. Timestamps arrive as strings from PostgREST. */
export interface AccountRow {
  state: AccountState;
  tier: Tier;
  trial_variant: TrialVariant | null;
  trial_ends_at: string | Date | null;
  trial_used_at: string | Date | null;
  past_due_tier: PaidTier | null;
  past_due_since: string | Date | null;
  disputed_at: string | Date | null;
  seat_limit: number;
  site_limit: number;
  competitor_limit: number;
  entitlement_version: number;
  current_subscription_id: string | null;
  entitlement_changed_at: string | Date | null;
  state_history: { state: AccountState; since: string }[];
}

const ACCOUNT_COLUMNS =
  'state, tier, trial_variant, trial_ends_at, trial_used_at, past_due_tier, past_due_since, disputed_at, ' +
  'seat_limit, site_limit, competitor_limit, entitlement_version, current_subscription_id, ' +
  'entitlement_changed_at, state_history';

/** The RPC's named arguments. */
export interface TransitionParams {
  p_account_id: string;
  p_expected_version: number;
  p_state: AccountState;
  p_tier: Tier;
  p_past_due_tier: PaidTier | null;
  p_past_due_since: string | null;
  p_trial_variant: TrialVariant | null;
  p_trial_ends_at: string | null;
  p_trial_used_at: string | null;
  p_disputed_at: string | null;
  p_seat_limit: number;
  p_site_limit: number;
  p_competitor_limit: number;
  p_at: string;
  p_subscription_id: string | null;
  p_changed_at: string | null;
}

export interface StoredSnapshot {
  version: number;
  snapshot: EntitlementSnapshot;
  /**
   * False when the row's written limits are not its plan's (with Agency extras). Only a Free or Pro
   * row is read that way; the next written transition writes the plan's limits over them. Set by
   * `snapshotFromRow`; a store that leaves it out reads limits that match.
   */
  limitsMatchPlan?: boolean;
}

/**
 * Where a transition is read and written. `applyEntitlementTransition` passes `commit` and `confirm`
 * the transition they record, so a store that writes more than the account in the same transaction
 * (the v2 Stripe webhook's ledger row and its effects) has it; the Supabase store below ignores it.
 */
export interface EntitlementStore {
  load(accountId: string): Promise<StoredSnapshot | null>;
  /** Returns the new version; throws EntitlementConflictError when the expected version is stale. */
  commit(params: TransitionParams, transition?: Transition): Promise<number>;
  /** Throws EntitlementConflictError when the account is no longer at `version`. */
  confirm(accountId: string, version: number, transition?: Transition): Promise<void>;
}

export class EntitlementConflictError extends Error {
  constructor(accountId: string) {
    super(`entitlement of account ${accountId} changed since it was read`);
    this.name = 'EntitlementConflictError';
  }
}

const date = (v: string | Date | null): Date | null => (v === null ? null : new Date(v));
const iso = (v: Date | null): string | null => (v === null ? null : v.toISOString());

type LimitColumns = Pick<AccountRow, 'tier' | 'seat_limit' | 'site_limit' | 'competitor_limit'>;

/** What the written limits hold beyond the plan's own: Agency extras on an Agency row. */
function extrasOf(row: LimitColumns): Extras {
  const gates = GATES[row.tier];
  return { seats: row.seat_limit - gates.seats, sites: row.site_limit - gates.sites };
}

/** Whether the written limits are the row's plan's, with extras only where the plan sells them. */
export function limitsMatchPlan(row: LimitColumns): boolean {
  const extras = extrasOf(row);
  return (
    row.competitor_limit === GATES[row.tier].competitorsPerSite &&
    extras.seats >= 0 &&
    extras.sites >= 0 &&
    (row.tier === 'agency' || (extras.seats === 0 && extras.sites === 0))
  );
}

/**
 * The machine's snapshot of an account row. Agency extras are what the written limits hold beyond
 * the plan's own, so an Agency row whose limits match no Agency plan throws rather than being read
 * as one.
 *
 * Free and Pro sell no extras, so their limits are the plan's whatever the row holds. A Free or Pro
 * row whose limits differ (a Pro row holding Free's 1/1/0) is read with no extras and
 * `limitsMatchPlan: false`, so the clock can still end its trial or its grace; the transition it
 * writes carries the plan's limits.
 */
export function snapshotFromRow(row: AccountRow): StoredSnapshot {
  const matches = limitsMatchPlan(row);
  if (!matches && row.tier === 'agency') {
    throw new Error(
      `account limits ${row.seat_limit}/${row.site_limit}/${row.competitor_limit} match no ${row.tier} plan`,
    );
  }
  const extras: Extras = row.tier === 'agency' ? extrasOf(row) : NO_EXTRAS;
  return {
    version: row.entitlement_version,
    limitsMatchPlan: matches,
    snapshot: {
      state: row.state,
      tier: row.tier,
      trialVariant: row.trial_variant,
      trialEndsAt: date(row.trial_ends_at),
      trialUsedAt: date(row.trial_used_at),
      pastDueTier: row.past_due_tier,
      pastDueSince: date(row.past_due_since),
      disputedAt: date(row.disputed_at),
      extras,
      subscriptionId: row.current_subscription_id,
      lastChangeAt: date(row.entitlement_changed_at),
    },
  };
}

export function toTransitionParams(
  accountId: string,
  version: number,
  s: EntitlementSnapshot,
  at: Date,
): TransitionParams {
  const gates = GATES[s.tier];
  return {
    p_account_id: accountId,
    p_expected_version: version,
    p_state: s.state,
    p_tier: s.tier,
    p_past_due_tier: s.pastDueTier,
    p_past_due_since: iso(s.pastDueSince),
    p_trial_variant: s.trialVariant,
    p_trial_ends_at: iso(s.trialEndsAt),
    p_trial_used_at: iso(s.trialUsedAt),
    p_disputed_at: iso(s.disputedAt),
    p_seat_limit: gates.seats + s.extras.seats,
    p_site_limit: gates.sites + s.extras.sites,
    p_competitor_limit: gates.competitorsPerSite,
    p_at: at.toISOString(),
    p_subscription_id: s.subscriptionId,
    p_changed_at: iso(s.lastChangeAt),
  };
}

export interface AppliedTransition {
  /** The snapshot the transition was decided on. */
  before: EntitlementSnapshot;
  transition: Transition;
  /** The account's version after this call: unchanged when the event was ignored. */
  version: number;
  /**
   * The site effects of a written transition. Since migration 003 `apply_entitlement_transition`
   * applies them in the same transaction, so this says what was done, not what is left to do.
   */
  siteEffects: SiteEffect[];
}

const SITE_EFFECTS: readonly string[] = ['pause_others', 'pause_over_limit', 'resume'];

export async function applyEntitlementTransition(
  store: EntitlementStore,
  accountId: string,
  event: EntitlementEvent,
): Promise<AppliedTransition> {
  const stored = await store.load(accountId);
  if (stored === null) throw new Error(`account ${accountId} not found`);
  const transition = next(stored.snapshot, event);
  const unchanged =
    sameSnapshot(stored.snapshot, transition.state) &&
    stored.snapshot.lastChangeAt?.getTime() === transition.state.lastChangeAt?.getTime();
  if (transition.outcome === 'ignored' || unchanged) {
    // Nothing to write, but the decision was made on this read: it stands only if the account has
    // not changed since.
    await store.confirm(accountId, stored.version, transition);
    return { before: stored.snapshot, transition, version: stored.version, siteEffects: [] };
  }
  const version = await store.commit(
    toTransitionParams(accountId, stored.version, transition.state, event.at),
    transition,
  );
  const siteEffects = transition.effects
    .map((e) => e.kind)
    .filter((kind): kind is SiteEffect => SITE_EFFECTS.includes(kind));
  return { before: stored.snapshot, transition, version, siteEffects };
}

/** The store for route handlers and Inngest functions; `sb` must be the service-role client. */
export function supabaseEntitlementStore(sb: SupabaseClient): EntitlementStore {
  return {
    async load(accountId) {
      const { data, error } = await sb
        .from('accounts')
        .select(ACCOUNT_COLUMNS)
        .eq('id', accountId)
        .maybeSingle();
      if (error) throw new Error(`accounts read failed: ${error.message}`);
      if (!data) return null;
      const row = data as unknown as AccountRow;
      const stored = snapshotFromRow(row);
      if (stored.limitsMatchPlan === false) {
        console.warn(
          JSON.stringify({
            event: 'billing.limits_mismatch',
            accountId,
            tier: row.tier,
            limits: `${row.seat_limit}/${row.site_limit}/${row.competitor_limit}`,
          }),
        );
      }
      return stored;
    },
    async commit(params) {
      const { data, error } = await sb.rpc('apply_entitlement_transition', params);
      if (error) {
        if (error.code === '40001') throw new EntitlementConflictError(params.p_account_id);
        throw Object.assign(new Error(`apply_entitlement_transition failed: ${error.message}`), {
          code: error.code,
        });
      }
      return data as number;
    },
    async confirm(accountId, version) {
      const { error } = await sb.rpc('assert_entitlement_version', {
        p_account_id: accountId,
        p_expected_version: version,
      });
      if (error) {
        if (error.code === '40001') throw new EntitlementConflictError(accountId);
        throw Object.assign(new Error(`assert_entitlement_version failed: ${error.message}`), {
          code: error.code,
        });
      }
    },
  };
}
