/**
 * One account's records as the dashboard, the site page and the account frame read them
 * (`dashboardView`, `sitePage`, `accountShellView`): the account screens' dataset, measured.
 *
 * Which client reads what (plan revision R10). The caller's own client reads the account, its
 * seats and their site scopes, its subscription, API keys and brand, its alert rules and public
 * links, and the ids of its live sites. Row security decides each: a scoped seat's site list holds
 * only the sites of its `seat_sites` rows, and a developer's API key list is empty. The service role
 * then reads, for exactly those site ids, the site rows with their client report, their checks,
 * fixes, fix events and changes (`site_fixes` and `fix_events` have no client grant, and
 * `changes.fix_id` is outside the client's column grant), and the owner's `users.email`, which the
 * Account record carries.
 *
 * A fix's packet is not read (issue #567): each fix comes back with `packet: null`. The route behind
 * the site page's "Copy all as one prompt" adds its site's (`withSitePackets`, pages.ts).
 *
 * A site's fixes are read a page at a time, with the fixes its changes and proofs name, and only the
 * fixes read have their events read (`accountFixes`, issue #572). `fixesLeftOut` says, for each site
 * not read whole, how many live fixes it has.
 *
 * What it leaves empty: page_results, link_edges, access_tests, lineages, usage_events, withheld
 * and engine_derived. The three views read none of them; `dataset.test.ts` runs them over a
 * fixture with those collections emptied and gets the same models. `reports` holds the sites'
 * public links only, the one kind the site page reads: the `reports` rows of that kind, and the
 * links a v2 mint writes to `public_reports` (F-123), read with the service role for exactly those
 * site ids. A link hidden or taken down is left out, as `/r/<slug>` answers 404 for it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AccountDataset } from '../view/account';
import { changeFromRow, checkFromRow, siteFromRow } from '../pipeline/rows';
import type { CheckReader } from '../pipeline/types';
import { cardFor } from './card';
import { accountFixes, type FixesAsked } from './fix-rows';
import { settledRules, type HeldAccount } from './frame';
import { mintedLinks } from './public-links';
import { sitesInScope } from '../agency/guard';
import { agencyTrialConsentAt } from './trial-consent';
import { accountFromRow, alertRuleFromRow, reportFromRow, seatsFromRows } from './rows';

export interface DatasetDeps {
  /** The caller's own client: row security applies. */
  session: SupabaseClient;
  /** The service role, for the owner's email. */
  admin: SupabaseClient;
  /** The service role's paged reader (`supabaseCheckReader(admin)` in production). */
  records: CheckReader;
  /**
   * The account's rows as the caller's session reads them, where the request has them in one call
   * (frame.ts): null when the account is not there for the caller. Left out, each is read here.
   */
  frame?: HeldAccount | null;
}

type Row = Record<string, unknown>;

const ACCOUNT_COLUMNS =
  'id, name, state, tier, state_history, trial_ends_at, timezone, site_limit, ' +
  'seat_limit, competitor_limit, email_change_notes, email_trial_reminder, current_subscription_id';
const SEAT_COLUMNS =
  'id, account_id, user_id, invited_email, name, role, status, alert_channels, theme, ' +
  'created_at, accepted_at, client_scope_all';
const SUBSCRIPTION_COLUMNS = 'id, interval, current_period_end, cancel_at_period_end';
const KEY_COLUMNS = 'prefix, created_at, last_used_at, revoked_at';
const BRAND_COLUMNS =
  'account_id, agency_name, logo_path, accent_hex, portal_domain, portal_txt_verified_at, ' +
  'portal_cname_found, portal_certificate_issued_at, sender_from, spf_passes, dkim_passes, ' +
  'dmarc_policy, open_tracking_default, postal_address';
const ALERT_COLUMNS =
  'id, account_id, site_id, kind, enabled, threshold_points, channels, last_fired_at, ' +
  'last_fired_check_id';
const REPORT_COLUMNS =
  'id, account_id, site_id, kind, format, status, made_by, created_at, covers_check_ids, ' +
  'byte_count, share_expires_at, public_slug, scheduled_for, sent_at, recipient_email, ' +
  'owner_seat_id, headline, open_tracking, opened_at';

interface Answer<T> {
  data: T | null;
  error: { message: string } | null;
}

async function rows(what: string, query: PromiseLike<Answer<unknown>>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw new Error(`loadAccountDataset: ${what} failed: ${error.message}`);
  return (data ?? []) as Row[];
}

async function row(what: string, query: PromiseLike<Answer<unknown>>): Promise<Row | null> {
  const { data, error } = await query;
  if (error) throw new Error(`loadAccountDataset: ${what} failed: ${error.message}`);
  return (data as Row | null) ?? null;
}

/**
 * The account's seats, scopes, sites, keys, brand and rules as the caller reads them, then its owner's
 * address, its trial consent and its sites' records. The service role reads after the caller's own
 * reads have named the owner and the site ids, and for those alone.
 */
async function heldBy(
  { session, admin, records, frame }: DatasetDeps,
  accountId: string,
  accountRow: Row,
) {
  const readKeys = () =>
    rows('api_keys read', session.from('api_keys').select(KEY_COLUMNS).eq('account_id', accountId));
  const readBrand = () =>
    row(
      'agency_brands read',
      session.from('agency_brands').select(BRAND_COLUMNS).eq('account_id', accountId).maybeSingle(),
    );
  const readRules = () =>
    rows(
      'alert_rules read',
      session
        .from('alert_rules')
        .select(ALERT_COLUMNS)
        .eq('account_id', accountId)
        .is('site_id', null),
    );
  // A frame names the owner and the sites: what it leaves out is read beside their records.
  const [seatRows, scopeRows, ownKeys, ownBrand, siteIds, ownRules] = frame
    ? [frame.account_seats, frame.seat_sites, null, null, frame.site_ids, settledRules(frame)]
    : await Promise.all([
        rows(
          'seats read',
          session
            .from('seats')
            .select(SEAT_COLUMNS)
            .eq('account_id', accountId)
            .not('status', 'eq', 'removed'),
        ),
        rows(
          'seat_sites read',
          session.from('seat_sites').select('seat_id, site_id').eq('account_id', accountId),
        ),
        readKeys(),
        readBrand(),
        sitesInScope(session, accountId),
        readRules(),
      ]);
  const owner = seatRows.find((s) => s.role === 'owner' && s.status === 'active');
  if (!owner) throw new Error(`loadAccountDataset: account ${accountId} has no active owner`);

  const some = siteIds.length > 0;
  const [
    ownerUser,
    trialConsentAt,
    siteRows,
    schedules,
    checkRows,
    changeRows,
    siteRules,
    links,
    minted,
    keyRows,
    brand,
    accountRules,
  ] = await Promise.all([
    row(
      'users read',
      admin
        .from('users')
        .select('email')
        .eq('id', owner.user_id as string)
        .maybeSingle(),
    ),
    agencyTrialConsentAt(admin, accountRow),
    some ? records.rows('sites', 'id', siteIds) : [],
    some ? records.rows('report_schedules', 'site_id', siteIds) : [],
    some ? records.rows('checks', 'site_id', siteIds) : [],
    some ? records.rows('changes', 'site_id', siteIds) : [],
    some
      ? rows(
          'alert_rules read',
          session.from('alert_rules').select(ALERT_COLUMNS).in('site_id', siteIds),
        )
      : [],
    some
      ? rows(
          'reports read',
          session
            .from('reports')
            .select(REPORT_COLUMNS)
            .in('site_id', siteIds)
            .eq('kind', 'public_link'),
        )
      : [],
    mintedLinks(admin, accountId, siteIds),
    ownKeys ?? readKeys(),
    frame ? readBrand() : ownBrand,
    ownRules ?? readRules(),
  ]);
  if (ownerUser === null) throw new Error(`loadAccountDataset: no user for ${accountId}'s owner`);
  return {
    seatRows,
    scopeRows,
    keyRows,
    brand,
    siteIds,
    accountRules,
    ownerUser,
    trialConsentAt,
    siteRows,
    schedules,
    checkRows,
    changeRows,
    siteRules,
    links,
    minted,
  };
}

export async function loadAccountDataset(
  deps: DatasetDeps,
  accountId: string,
  now: Date,
  asked: Pick<FixesAsked, 'page' | 'everyChange'> = {},
): Promise<AccountDataset> {
  const { session, admin, records, frame } = deps;
  // A copy: the card is added below, and the frame is the request's.
  const accountRow: Row | null =
    frame === undefined
      ? await row(
          'accounts read',
          session.from('accounts').select(ACCOUNT_COLUMNS).eq('id', accountId).maybeSingle(),
        )
      : frame && { ...frame.account };
  if (accountRow === null) throw new Error(`loadAccountDataset: no account ${accountId}`);
  // The account's row has answered, so what hangs on it is read together: the card, the subscription
  // it names, and the caller's own reads with, once those name the owner and the sites, the rest.
  const [card, subscription, held] = await Promise.all([
    // Not in ACCOUNT_COLUMNS: the session may not read it (Q25); `cardFor` gives the owner alone the digits.
    cardFor(session, admin, accountId, frame?.member_role ?? undefined),
    frame
      ? frame.subscription
      : accountRow.current_subscription_id === null
        ? null
        : row(
            'subscriptions read',
            session
              .from('subscriptions')
              .select(SUBSCRIPTION_COLUMNS)
              .eq('id', accountRow.current_subscription_id as string)
              .maybeSingle(),
          ),
    heldBy(deps, accountId, accountRow),
  ]);
  accountRow.card_last4 = card.last4;
  const { seatRows, scopeRows, keyRows, brand, siteIds, accountRules, ownerUser } = held;
  const { trialConsentAt, siteRows, schedules, siteRules, links, minted } = held;
  const checks = held.checkRows.map(checkFromRow);
  const changes = held.changeRows.map(changeFromRow);
  // After the checks and changes, which name some of the fixes to read.
  const { fixes, events, leftOut } = await accountFixes({ records, admin }, siteIds, {
    ...asked,
    checks,
    changes,
  });

  const scheduleOf = new Map(schedules.map((r) => [r.site_id, r]));
  const asOf = now.toISOString();
  return {
    provenance: 'measured',
    // The account's card, on file whatever this reader's role (its digits are the owner's alone).
    cardsOnFile: card.onFile ? [accountId] : [],
    as_of: asOf,
    description: `Account ${accountId}: ${siteIds.length} live sites, read at ${asOf}.`,
    engine_derived: [],
    accounts: [
      accountFromRow({
        account: accountRow,
        email: ownerUser.email as string,
        subscription,
        trialConsentAt,
        apiKeys: keyRows,
        brand,
      }),
    ],
    seats: seatsFromRows(seatRows, scopeRows),
    sites: siteRows.map((s) =>
      siteFromRow({ ...s, report_schedules: scheduleOf.get(s.id) ?? null }),
    ),
    checks,
    page_results: [],
    link_edges: [],
    access_tests: [],
    fixes,
    fix_events: events,
    fixesLeftOut: leftOut,
    changes,
    alert_rules: [...accountRules, ...siteRules].map(alertRuleFromRow),
    reports: [...links.map(reportFromRow), ...minted],
    lineages: [],
    usage_events: [],
    withheld: [],
  };
}
