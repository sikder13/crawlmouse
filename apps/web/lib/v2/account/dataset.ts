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
import {
  accountFromRow,
  alertRuleFromRow,
  planEndFromRow,
  reportFromRow,
  seatsFromRows,
} from './rows';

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
  frame?: HeldAccount | null | Promise<HeldAccount | null>;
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
 * A promise begun before anything awaits it: its failure is kept for whoever awaits it, and is never
 * an unhandled rejection, also where an earlier failure means that nobody does.
 */
export function held<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => undefined);
  return promise;
}

/** An account's records while they are being read (`startAccountDataset`). Each part is `held`. */
export interface AccountLoad {
  /** The ids of the live sites the caller's session returned. */
  siteIds: Promise<string[]>;
  /** Those sites' records. */
  sites: Promise<AccountDataset['sites']>;
  /**
   * The records without those read last: `fixes`, `fix_events`, `alert_rules` and `reports` are
   * empty, and the rest is as `whole` has it.
   */
  first: Promise<AccountDataset>;
  /** Every record: what `loadAccountDataset` answers with. */
  whole: Promise<AccountDataset>;
}

export async function loadAccountDataset(
  deps: DatasetDeps,
  accountId: string,
  now: Date,
  asked: Pick<FixesAsked, 'page' | 'everyChange'> = {},
): Promise<AccountDataset> {
  return startAccountDataset(deps, accountId, now, asked).whole;
}

/**
 * Begins the account's reads, each as soon as what it needs has answered, and hands back the parts a
 * page may use before the rest has been read (issue #773):
 *
 * 1. the account, through the caller's session. Nothing else is asked until that has returned the
 *    row, so an account the caller may not see costs one read, and none by the service role;
 * 2. what the session reads of it, together: the caller's role, the seats, their scopes, the API
 *    keys, the brand, the site ids, the account's alert rules and the subscription; and, with the
 *    service role, an Agency trial's consent, which needs that row alone;
 * 3. the card once the role has answered, the owner's email once the seats have, and the sites'
 *    records once the session has returned the site ids, for exactly those ids;
 * 4. the fixes, after the checks and changes, which name some of them.
 *
 * With `frame` the first step is that one call: the role, the seats, their scopes, the site ids, the
 * subscription and the account's rules, once settled, come with the account, and what is left of the
 * second step is sent beside the third.
 *
 * The answers are awaited in one fixed order, so of several failed reads the same one is thrown.
 */
export function startAccountDataset(
  deps: DatasetDeps,
  accountId: string,
  now: Date,
  asked: Pick<FixesAsked, 'page' | 'everyChange'> = {},
): AccountLoad {
  const { session, admin, records, frame } = deps;
  const noAccount = () => new Error(`loadAccountDataset: no account ${accountId}`);
  const readAccountRow = async (): Promise<Row> => {
    const found = await row(
      'accounts read',
      session.from('accounts').select(ACCOUNT_COLUMNS).eq('id', accountId).maybeSingle(),
    );
    if (found === null) throw noAccount();
    return found;
  };
  const readFramed = async (given: Exclude<typeof frame, undefined>): Promise<HeldAccount> => {
    const found = await given;
    if (found === null) throw noAccount();
    return found;
  };
  /** The frame, where the request has one: a promise of the account's own rows. */
  const framed = frame === undefined ? null : held(readFramed(frame));
  const account: Promise<Row> = framed
    ? held(framed.then((f) => f.account))
    : held(readAccountRow());
  /** A read begun once the caller's session has returned the account. */
  const onAccount = <T>(read: (account: Row) => Promise<T>) => held(account.then(read));
  /** Rows the frame holds, or without one the caller's read of them. */
  const own = <T>(inFrame: (f: HeldAccount) => T, read: (account: Row) => Promise<T>) =>
    framed ? held(framed.then(inFrame)) : onAccount(read);

  // Not in ACCOUNT_COLUMNS: the session may not read it (Q25); `cardFor` gives the owner alone the digits.
  const card = framed
    ? held(framed.then((f) => cardFor(session, admin, accountId, f.member_role ?? undefined)))
    : onAccount(() => cardFor(session, admin, accountId));
  const seatRows = own<Row[]>(
    (f) => f.account_seats,
    () =>
      rows(
        'seats read',
        session
          .from('seats')
          .select(SEAT_COLUMNS)
          .eq('account_id', accountId)
          .not('status', 'eq', 'removed'),
      ),
  );
  const scopeRows = own<Row[]>(
    (f) => f.seat_sites,
    () =>
      rows(
        'seat_sites read',
        session.from('seat_sites').select('seat_id, site_id').eq('account_id', accountId),
      ),
  );
  const keyRows = onAccount(() =>
    rows('api_keys read', session.from('api_keys').select(KEY_COLUMNS).eq('account_id', accountId)),
  );
  const brand = onAccount(() =>
    row(
      'agency_brands read',
      session.from('agency_brands').select(BRAND_COLUMNS).eq('account_id', accountId).maybeSingle(),
    ),
  );
  const siteIds = own(
    (f) => f.site_ids,
    () => sitesInScope(session, accountId),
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
  const accountRules = framed
    ? held(framed.then((f) => settledRules(f) ?? readRules()))
    : onAccount(readRules);
  const subscription = own<Row | null>(
    (f) => f.subscription,
    async (a) =>
      a.current_subscription_id === null
        ? null
        : row(
            'subscriptions read',
            session
              .from('subscriptions')
              .select(SUBSCRIPTION_COLUMNS)
              .eq('id', a.current_subscription_id as string)
              .maybeSingle(),
          ),
  );
  const trialConsent = onAccount((a) => agencyTrialConsentAt(admin, a));

  const readOwnerEmail = async (): Promise<string> => {
    const owner = (await seatRows).find((s) => s.role === 'owner' && s.status === 'active');
    if (!owner) throw new Error(`loadAccountDataset: account ${accountId} has no active owner`);
    const user = await row(
      'users read',
      admin
        .from('users')
        .select('email')
        .eq('id', owner.user_id as string)
        .maybeSingle(),
    );
    if (user === null) throw new Error(`loadAccountDataset: no user for ${accountId}'s owner`);
    return user.email as string;
  };
  const ownerEmail = held(readOwnerEmail());

  /** A read begun once the caller's session has returned the site ids; none is sent for no site. */
  const onSites = <T>(read: (ids: string[]) => Promise<T[]>): Promise<T[]> =>
    held(siteIds.then((ids) => (ids.length > 0 ? read(ids) : [])));
  const siteRows = onSites((ids) => records.rows('sites', 'id', ids));
  const schedules = onSites((ids) => records.rows('report_schedules', 'site_id', ids));
  const checkRows = onSites((ids) => records.rows('checks', 'site_id', ids));
  const changeRows = onSites((ids) => records.rows('changes', 'site_id', ids));
  const siteRules = onSites((ids) =>
    rows('alert_rules read', session.from('alert_rules').select(ALERT_COLUMNS).in('site_id', ids)),
  );
  const links = onSites((ids) =>
    rows(
      'reports read',
      session.from('reports').select(REPORT_COLUMNS).in('site_id', ids).eq('kind', 'public_link'),
    ),
  );
  const minted = onSites((ids) => mintedLinks(admin, accountId, ids));

  const readSites = async () => {
    const [found, scheduled] = await Promise.all([siteRows, schedules]);
    const scheduleOf = new Map(scheduled.map((r) => [r.site_id, r]));
    return found.map((s) => siteFromRow({ ...s, report_schedules: scheduleOf.get(s.id) ?? null }));
  };
  const sites = held(readSites());
  const checks = held(checkRows.then((found) => found.map(checkFromRow)));
  const changes = held(changeRows.then((found) => found.map(changeFromRow)));
  // After the checks and changes, which name some of the fixes to read.
  const readFixes = async () => {
    const [ids, ofChecks, ofChanges] = await Promise.all([siteIds, checks, changes]);
    return accountFixes({ records, admin }, ids, {
      ...asked,
      checks: ofChecks,
      changes: ofChanges,
    });
  };
  const fixesRead = held(readFixes());

  const readFirst = async (): Promise<AccountDataset> => {
    const accountRow = await account;
    const { last4, onFile } = await card;
    const [seats, scopes, apiKeys, brandRow, ids] = await Promise.all([
      seatRows,
      scopeRows,
      keyRows,
      brand,
      siteIds,
    ]);
    const subscriptionRow = await subscription;
    const email = await ownerEmail;
    const trialConsentAt = await trialConsent;
    const [siteList, checkList, changeList] = await Promise.all([sites, checks, changes]);
    const asOf = now.toISOString();
    const planEnd = planEndFromRow(subscriptionRow);
    return {
      provenance: 'measured',
      // The account's card, on file whatever this reader's role (its digits are the owner's alone).
      cardsOnFile: onFile ? [accountId] : [],
      ...(planEnd === null ? {} : { planEnds: { [accountId]: planEnd } }),
      as_of: asOf,
      description: `Account ${accountId}: ${ids.length} live sites, read at ${asOf}.`,
      engine_derived: [],
      accounts: [
        accountFromRow({
          account: { ...accountRow, card_last4: last4 },
          email,
          subscription: subscriptionRow,
          trialConsentAt,
          apiKeys,
          brand: brandRow,
        }),
      ],
      seats: seatsFromRows(seats, scopes),
      sites: siteList,
      checks: checkList,
      page_results: [],
      link_edges: [],
      access_tests: [],
      fixes: [],
      fix_events: [],
      changes: changeList,
      alert_rules: [],
      reports: [],
      lineages: [],
      usage_events: [],
      withheld: [],
    };
  };
  const first = held(readFirst());

  const readWhole = async (): Promise<AccountDataset> => {
    const d = await first;
    const [ofAccount, ofSites, linkRows, mintedRows] = await Promise.all([
      accountRules,
      siteRules,
      links,
      minted,
    ]);
    const { fixes, events, leftOut } = await fixesRead;
    return {
      ...d,
      fixes,
      fix_events: events,
      fixesLeftOut: leftOut,
      alert_rules: [...ofAccount, ...ofSites].map(alertRuleFromRow),
      reports: [...linkRows.map(reportFromRow), ...mintedRows],
    };
  };
  return { siteIds, sites, first, whole: held(readWhole()) };
}
