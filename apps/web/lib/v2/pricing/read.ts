/**
 * What the Pricing and Agency trial pages read about the signed-in person. The default account comes
 * from the viewer (lib/v2/account/viewer.ts) and its entitlement from the state machine's own reader
 * (`supabaseEntitlementStore`, the one CC-03's routes use) and its customer from the portal's, for
 * that account's id and the used agency trial's only. A used agency trial is read by the rule of
 * `start_agency_trial_account` (./used-trial.ts). The agency
 * accounts are read with the person's own client, so row security returns only the accounts they
 * sit on, and only the columns members may read.
 */
import 'server-only';
import { AccountStateSchema } from '@crawlmouse/types/v2';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { supabasePortalAccounts } from '../../billing/portal-v2';
import { supabaseEntitlementStore } from '../../billing/state-machine-apply';
import { supabaseAdmin } from '../../supabase/admin';
import { supabaseServer } from '../../supabase/server';
import { loadViewer } from '../account/viewer';
import { proToAgencyUpgradeFor } from '../sprint-flags';
import { upgradeRefusal } from '../../billing/upgrade-refusal';
import { agencyStanding, type AgencyAccountRow, type OwnPaidPlan } from '../view/agency-trial';
import type { PricingAccount, PricingViewer } from '../view/pricing';
import { readUsedAgencyTrial } from './used-trial';

const date = z
  .string()
  .nullable()
  .transform((v) => (v === null ? null : new Date(v)));

const AccountRow = z.object({
  id: z.string(),
  name: z.string().nullable(),
  state: AccountStateSchema,
  tier: z.enum(['free', 'pro', 'agency']),
  past_due_tier: z.enum(['pro', 'agency']).nullable(),
  past_due_since: date,
  trial_variant: z.enum(['no_card', 'card_required']).nullable(),
  trial_ends_at: date,
  trial_used_at: date,
  current_subscription_id: z.string().nullable(),
});

function failed(what: string, error: { message: string }): never {
  throw new Error(`agency accounts: ${what} failed: ${error.message}`);
}

/**
 * The agency accounts the person holds an active seat on, each with its oldest live site and, when
 * its subscription is set to cancel, when that takes effect.
 */
export async function readAgencyAccounts(
  session: SupabaseClient,
  userId: string,
): Promise<AgencyAccountRow[]> {
  const seats = await session
    .from('seats')
    .select('account_id, role')
    .eq('user_id', userId)
    .eq('status', 'active');
  if (seats.error) failed('seats read', seats.error);
  const roles = new Map(
    z
      .array(z.object({ account_id: z.string(), role: z.string() }))
      .parse(seats.data)
      .map((s) => [s.account_id, s.role]),
  );
  if (roles.size === 0) return [];

  const accounts = await session
    .from('accounts')
    .select(
      'id, name, state, tier, past_due_tier, past_due_since, trial_variant, trial_ends_at, ' +
        'trial_used_at, current_subscription_id',
    )
    .in('id', [...roles.keys()])
    .eq('kind', 'agency')
    .is('deleted_at', null)
    .order('created_at');
  if (accounts.error) failed('accounts read', accounts.error);
  const rows = z.array(AccountRow).parse(accounts.data);
  if (rows.length === 0) return [];

  const sites = await session
    .from('sites')
    .select('account_id, host')
    .in(
      'account_id',
      rows.map((r) => r.id),
    )
    .is('removed_at', null)
    .order('created_at');
  if (sites.error) failed('sites read', sites.error);
  const firstSite = new Map<string, string>();
  for (const s of z
    .array(z.object({ account_id: z.string(), host: z.string() }))
    .parse(sites.data)) {
    if (!firstSite.has(s.account_id)) firstSite.set(s.account_id, s.host);
  }

  // The subscription mirror, as Settings reads it (loadSettingsDataset): a subscription set to
  // cancel at its period's end ends then. Member-readable, so the person's own client reads it.
  const followed = rows.flatMap((r) =>
    r.current_subscription_id === null ? [] : [r.current_subscription_id],
  );
  const ending = new Map<string, Date>();
  if (followed.length > 0) {
    const subs = await session
      .from('subscriptions')
      .select('id, current_period_end, cancel_at_period_end')
      .in('id', followed);
    if (subs.error) failed('subscriptions read', subs.error);
    for (const s of z
      .array(
        z.object({
          id: z.string(),
          current_period_end: date,
          cancel_at_period_end: z.boolean(),
        }),
      )
      .parse(subs.data)) {
      if (s.cancel_at_period_end && s.current_period_end !== null) {
        ending.set(s.id, s.current_period_end);
      }
    }
  }

  return rows.map((r) => ({
    id: r.id,
    role: roles.get(r.id)!,
    name: r.name,
    state: r.state,
    tier: r.tier,
    pastDueTier: r.past_due_tier,
    pastDueSince: r.past_due_since,
    trialVariant: r.trial_variant,
    trialEndsAt: r.trial_ends_at,
    trialUsedAt: r.trial_used_at,
    subscriptionId: r.current_subscription_id,
    billingEnd:
      r.current_subscription_id === null ? null : (ending.get(r.current_subscription_id) ?? null),
    firstSite: firstSite.get(r.id) ?? null,
  }));
}

/**
 * The plan the person's own personal account pays for: Agency (bought, or upgraded from Pro) or Pro,
 * past due included, since Stripe still collects for it; null for neither. `readAgencyAccounts` reads
 * the agency kind alone, and a personal account keeps its kind on any plan, so the Agency trial asks
 * this too: started beside a paid plan, the trial becomes a second charge.
 */
export async function ownPaidPlan(
  session: SupabaseClient,
  userId: string,
): Promise<OwnPaidPlan | null> {
  const seats = await session
    .from('seats')
    .select('account_id')
    .eq('user_id', userId)
    .eq('role', 'owner')
    .eq('status', 'active');
  if (seats.error) failed('seats read', seats.error);
  const owned = z.array(z.object({ account_id: z.string() })).parse(seats.data);
  if (owned.length === 0) return null;
  const accounts = await session
    .from('accounts')
    .select('id, state, tier, past_due_tier, current_subscription_id')
    .in(
      'id',
      owned.map((s) => s.account_id),
    )
    .eq('kind', 'personal')
    .is('deleted_at', null);
  if (accounts.error) failed('own accounts read', accounts.error);
  const plans: OwnPaidPlan[] = [];
  for (const a of z
    .array(
      AccountRow.pick({
        id: true,
        state: true,
        tier: true,
        past_due_tier: true,
        current_subscription_id: true,
      }),
    )
    .parse(accounts.data)) {
    const plan = a.past_due_tier ?? a.tier;
    if (a.state === 'free' || plan === 'free') continue;
    if (plan === 'agency') return { plan, ending: false, upgradable: false };
    // A trial with no card has no subscription: nothing is paid.
    const followed = await followedPlan(session, a.id, a.current_subscription_id);
    if (followed === null) continue;
    plans.push({
      plan,
      ending: followed.ending,
      upgradable: upgradeRefusal(a.state, followed) === null,
    });
  }
  return plans[0] ?? null;
}

/** The subscription an account follows as the upgrade's refusal reads it, by its mirror row. */
async function followedPlan(sb: SupabaseClient, accountId: string, id: string | null) {
  if (id === null) return null;
  const { data, error } = await sb
    .from('subscriptions')
    .select('status, interval, cancel_at_period_end')
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) failed('followed subscription read', error);
  if (data === null) return null;
  const row = z
    .object({
      status: z.string(),
      interval: z.enum(['month', 'year']),
      cancel_at_period_end: z.boolean(),
    })
    .parse(data);
  return { status: row.status, interval: row.interval, ending: row.cancel_at_period_end };
}

/**
 * An account as Pricing's paid buttons need it: its entitlement through the state machine's reader
 * and its Stripe customer through the portal's, both over the service role (neither is
 * member-readable). Null when the account is not there.
 */
async function pricingAccount(admin: SupabaseClient, id: string): Promise<PricingAccount | null> {
  const stored = await supabaseEntitlementStore(admin).load(id);
  if (stored === null) return null;
  return {
    id,
    snapshot: stored.snapshot,
    customer: await supabasePortalAccounts(admin).customerOf(id),
  };
}

/** The visit as the Pricing page needs it: the viewer for its buttons, and who it is for its event. */
export interface PricingVisit {
  viewer: PricingViewer;
  /** The signed-in person's `users.id`; null when signed out. */
  userId: string | null;
}

export async function readPricingVisit(now: Date): Promise<PricingVisit> {
  const r = await loadViewer();
  if (r.kind === 'signed_out') return { viewer: { kind: 'signed_out' }, userId: null };
  const userId = r.kind === 'viewer' ? r.viewer.userId : r.userId;
  return { viewer: await pricingViewer(r, userId, now), userId };
}

/** The person as the Pricing page's buttons need them. */
async function pricingViewer(
  r: Exclude<Awaited<ReturnType<typeof loadViewer>>, { kind: 'signed_out' }>,
  userId: string,
  now: Date,
): Promise<PricingViewer> {
  const admin = supabaseAdmin();
  const used = await readUsedAgencyTrial(admin, userId);
  const session = await supabaseServer();
  const standing = agencyStanding(await readAgencyAccounts(session, userId), used, now);
  const agency = {
    held: standing.held || (await ownPaidPlan(session, userId))?.plan === 'agency',
    used:
      used === null
        ? null
        : { account: used.deleted ? null : await pricingAccount(admin, used.accountId) },
  };
  if (r.kind !== 'viewer') return { kind: 'signed_in', account: null, agency };

  const { account, seat, tier } = r.viewer;
  const read = await pricingAccount(admin, account.id);
  if (read === null) return { kind: 'signed_in', account: null, agency };
  return {
    kind: 'signed_in',
    account: {
      ...read,
      owner: seat.role === 'owner',
      tier,
      ...(proToAgencyUpgradeFor(userId)
        ? { followed: await followedPlan(admin, account.id, read.snapshot.subscriptionId) }
        : {}),
    },
    agency,
  };
}
