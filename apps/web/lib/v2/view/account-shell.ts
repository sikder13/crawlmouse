/**
 * The account frame as data: the rail's links with their counts, the trial card and the seat's
 * theme. Every account screen reads it (the dashboard and site page here, CC-27's screens next), so
 * the counts and the trial's dates cannot differ from one screen to the next.
 *
 * CC-31 adds three things. An account on the Agency tier gets the agency rail (`AGENCY_NAV`), its
 * badge and, outside a trial, its plan card. A person with seats on several accounts gets the
 * switcher: the account acted in and the others, each a POST to `/api/seats/switch`.
 */
import { listedChanges } from './listed-changes';
import { instant, type Change, type Site } from '@crawlmouse/types/v2';
import { TRIAL_REMINDER_DAYS_BEFORE_END } from '../../auth/constants';
import { checksPublicEnabled } from '../../auth/flags';
import { billingOpenTo } from '../../billing/flags';
import { AGENCY_MONTHLY, AGENCY_YEARLY, PRO_MONTHLY, usd } from '../../billing/prices';
import { GATES, PAST_DUE_GRACE_DAYS, type Tier } from '../../entitlement-v2';
import { ACCOUNT_COPY as COPY } from '../copy/account';
import { AGENCY_RAIL_COPY as AGENCY } from '../copy/agency';
import {
  calendarDays,
  dayDate,
  dayDateYear,
  dayMonth,
  daysBefore,
  hourMinuteZoned,
  monthKey,
} from '../format';
import { count, plural } from '../words';
import {
  PLAN_NAMES,
  primarySite,
  primarySites,
  readerSeat,
  resultChecks,
  type AccountView,
} from './account';
import { PLAN_STATE_COPY } from '../copy/billing-notices';
import { formatPlanPrice } from '../copy/plan-price';
import { roleMay } from '../agency/guard';
import type { SeatRole } from '../account/profile';
import { agencyTodayOn, incidentAlertsOn, monitoringUiOn } from '../sprint-switch';
import {
  ACCOUNT_NAV,
  AGENCY_NAV,
  TIMELINE_LABEL,
  TIMELINE_PATH,
  TODAY_PATH,
  action,
  type ActionView,
  type RailEntry,
  type RailLabel,
} from './account-actions';
import { clientListHref } from './client-list';

export interface NavItemView {
  label: string;
  /** Null for an entry whose page is not built yet, which the rail marks coming. */
  href: string | null;
  /** The heading it sits under ("Monitoring"); null for an entry of its own. */
  group: string | null;
  /** "5", "1 open"; null when there is nothing to count. */
  count: string | null;
  current: boolean;
  /** The count names open incidents. */
  urgent: boolean;
  /** "Pro" on Free's entries for paid pages (`proTagged`; v2 files: `[data-tier=free] .nav3 a .tag`). */
  tag: string | null;
}

export interface TrialCardView {
  /** "Pro, trial · ends Sat 7 Nov". */
  title: string;
  /** "8 days left", in calendar days of the account's zone (Q4). */
  left: string;
  /** "No card on file. When it ends, …" on the first run; "Then Free: …" after it. */
  note: string;
  /** On the first run: a link to billing. */
  billing: ActionView | null;
  /** After the first run: keeping the plan, at its price. */
  keep: ActionView | null;
}

/** The rail's card for an Agency account outside a trial (Final-Ag-Matrix). */
export interface PlanCardView {
  /** "Agency · $99 a month": the plan and its list price for the account's billing period. */
  title: string;
  /** "25 client sites · 5 seats": what the plan keeps, from the account's limits. */
  counts: string;
  /** "Renews 1 Dec. Card ending 4242.", for the owner of an account that holds both; else null. */
  note: string | null;
  /** The owner's link to billing. */
  billing: ActionView | null;
}

/** An account a person holds an active seat on, as the viewer lists it (`AccountViewer.accounts`). */
export interface SwitcherAccount {
  id: string;
  kind: 'personal' | 'agency';
  name: string | null;
  /** The reader's own email, on an account the reader owns (`AccountViewer.accounts`). */
  ownerEmail?: string | null;
  /** The host of the account's oldest live site. */
  firstSite?: string | null;
}

/** The rail's account switcher, for a person with seats on several accounts. */
export interface SwitcherView {
  /** The account the page shows, by name: the one acted in, except where `visiting` is set. */
  current: string;
  /** The person's other accounts: each posts its id to the switch. */
  others: ActionView[];
  /**
   * Set where the page shows an account the reader is not acting in (a site page opened by its
   * address): the account they act in, by name, and the switch to the one shown.
   */
  visiting: { acting: string; switchTo: ActionView } | null;
}

export interface ShellView {
  nav: NavItemView[];
  /** "Agency" beside the brand on the agency rail; null on every other. */
  badge: string | null;
  trial: TrialCardView | null;
  /** The Agency plan card; null on every other tier and during a trial, which has `trial`. */
  plan: PlanCardView | null;
  /** Null for a person with one seat, and where the caller's accounts are not given. */
  switcher: SwitcherView | null;
  /**
   * The account under the logo where no switcher is drawn ("Example Outfitter", "Pro trial · 4 of
   * 5 sites"), and the reader's address at the foot beside Log out (v2-alerts.html `.acct`, `.me`).
   */
  me: { account: string; line: string; email: string | null };
  /**
   * The line under Plan & billing: the trial's days left, or "Free". A paid plan has none: its price
   * is not repeated in the foot.
   */
  planLine: string | null;
  /**
   * On the account's first page (the dashboard, or an agency's clients): its plan is set to end, or an
   * agency's payment failed, which the Pro dashboard says in its own headline. Left out otherwise.
   */
  standing?: { text: string; link: ActionView | null };
  /** The signed-in seat's theme. */
  theme: 'system' | 'light' | 'dark';
  /** Where a new theme is saved (PATCH /api/me {theme}). */
  themeAction: ActionView;
}

/** Free re-checks monthly (GATES.free.schedule), in the word the trial card uses. */
export const FREE_SCHEDULE = { monthly_first_site_only: 'monthly', weekly: 'weekly' } as const;

/**
 * A site's changes since its previous check: those found at its latest result that compare with an
 * earlier check (Q5). A first audit's findings carry no previous check, so they are not changes.
 */
export function siteWindow(v: AccountView, site: Site): Change[] {
  const check = resultChecks(v, site.id).at(-1);
  if (!check) return [];
  return listedChanges(v.d.changes)
    .filter((c) => c.check_id === check.id && c.previous_check_id !== null)
    .sort((a, b) => instant(a.detected_at) - instant(b.detected_at) || a.id.localeCompare(b.id));
}

/** The changes the rail calls new: opened and resolved, across every site's window. */
export const newChanges = (v: AccountView): Change[] =>
  v.d.sites.flatMap((s) =>
    siteWindow(v, s).filter((c) => c.kind === 'opened' || c.kind === 'resolved'),
  );

/** No site has two results yet, so there is nothing to compare: the day-0 layout. */
/**
 * One result or none on every site that holds a slot. A staging copy is not counted (F-097), as
 * the dashboard's "since" and "last check" read primary sites only: counting it would leave the
 * first run with a staging copy's second check and no primary check to name (QA gate #191 F2).
 */
export const isFirstRun = (v: AccountView) =>
  primarySites(v).every((s) => resultChecks(v, s.id).length <= 1);

/**
 * Where the plan's terms and its Keep action are read: in the rail's trial card (the default),
 * or on the page itself (the Trial-ending screen), which leaves the card its dates and what the
 * card on file means.
 */
export type PlanPlace = 'rail' | 'page';

/**
 * Whether an account page may offer the plan's checkout (F-108). Off on a deployment that serves the
 * account pages with V2_BILLING off, where the checkout answers raw JSON, and while paying is kept
 * to one user (`V2_BILLING_ONLY_USER`) for anyone but `userId` when it is that user. With
 * V2_CHECKS_PUBLIC off no live account page renders, so the design previews keep the offer they were
 * approved with.
 */
export function checkoutOpen(
  env: Readonly<Record<string, string | undefined>> = process.env,
  userId: string | null = null,
): boolean {
  return !checksPublicEnabled(env) || billingOpenTo(userId, env);
}

function trialCard(
  v: AccountView,
  plan: PlanPlace,
  billingEnd: string | null,
  owner: boolean,
  billingOpen: boolean,
): TrialCardView | null {
  const a = v.account;
  if (a.state !== 'pro_trial' && a.state !== 'agency_trial') return null;
  const zone = a.timezone;
  const end = a.trial_ends_at!;
  const days = calendarDays(v.now, end, zone);
  const tier: Tier = a.state === 'pro_trial' ? 'pro' : 'agency';
  // A trial whose subscription renews at its end charges the card Checkout took (CC-39 D1, ruling 1).
  // `renews_at` is the period end of a subscription not set to cancel (lib/v2/account/rows.ts), and a
  // trial with no card has no subscription; the card's last four digits are not recorded yet.
  const charges = a.renews_at !== null;
  // A card on file whose digits this reader is not given (CC-37 Q25), or a card a trial will charge
  // read by a member who is not the owner: only the owner can cancel (CC-39 ruling 5).
  const withheld = (v.cardOnFile && a.card_last4 === null) || (charges && !owner);
  const freeSchedule = FREE_SCHEDULE[GATES.free.schedule];
  const price = tier === 'pro' ? PRO_MONTHLY : AGENCY_MONTHLY;
  const title = `${PLAN_NAMES[tier]}, trial · ends ${dayDate(end, zone)}`;
  const left =
    days <= 0
      ? `ends today at ${hourMinuteZoned(end, zone)}`
      : `${days} ${plural(days, 'day', 'days')} left`;
  if (plan === 'page') {
    return {
      title,
      left,
      note:
        !v.cardOnFile && !charges && billingEnd === null
          ? billingOpen
            ? `${COPY.noCard} ${COPY.nothingCharged}`
            : COPY.noCard
          : withheld
            ? COPY.cardManagedByOwner
            : billingEnd !== null
              ? COPY.cardNotCharged(a.card_last4, dayDate(end, zone))
              : COPY.cardCharged(a.card_last4, dayDate(end, zone)),
      billing: null,
      keep: null,
    };
  }
  const reminderDue =
    instant(daysBefore(end, TRIAL_REMINDER_DAYS_BEFORE_END, zone)) <= instant(v.now);
  const firstRun = isFirstRun(v);
  const primaries = primarySites(v).length;
  const noCardLead = !v.cardOnFile ? `${COPY.noCard} ` : '';
  // Paused by the person: the move to Free leaves it paused, with no check.
  const oldestPaused = primaries > 0 && primarySite(v).paused;
  const whatStays =
    primaries === 0
      ? `${noCardLead}${COPY.trialNoSite(GATES.free.sites, freeSchedule)}`
      : firstRun && primaries === 1
        ? `${noCardLead}${oldestPaused ? COPY.trialFirstRunPaused : COPY.trialFirstRun(freeSchedule)}`
        : `${firstRun ? noCardLead : ''}${COPY.trialLater(
            primarySite(v).host,
            freeSchedule,
            primaries - 1,
            // The mail goes to the owner, unless they turned it off.
            reminderDue || !owner || !a.email_prefs.trial_reminder
              ? null
              : TRIAL_REMINDER_DAYS_BEFORE_END,
            billingOpen,
            oldestPaused,
          )}`;
  return {
    title,
    left,
    note: charges
      ? withheld
        ? COPY.cardManagedByOwner
        : COPY.cardCharged(a.card_last4, dayDate(end, zone))
      : whatStays,
    // Billing and Keep are the owner's: Settings › Plan and the checkout refuse anyone else.
    billing: owner && firstRun ? action('plan', 'Billing') : null,
    // A trial that charges its card becomes the plan at its end: there is nothing to keep it by.
    keep:
      !billingOpen || !owner || firstRun || charges
        ? null
        : action(
            'keepPlan',
            `Keep ${PLAN_NAMES[tier]}, $${price} a month`,
            {},
            { fields: { plan: tier, interval: 'month', accountId: v.account.id } },
          ),
  };
}

/** An account with no name, no owner's address the reader may see and no site reads by its kind. */
const UNNAMED: Record<SwitcherAccount['kind'], string> = {
  personal: 'Personal account',
  agency: 'Agency account',
};

/**
 * An account as the switcher names it: its name; else, unnamed, the reader's own address on an
 * account they own, then its first site, so two unnamed accounts of one person are told apart and
 * an account of someone else's says whose site it holds (D-22, F-285); else its kind.
 */
export const accountLabel = (
  a: Pick<SwitcherAccount, 'kind' | 'name' | 'ownerEmail' | 'firstSite'>,
): string => a.name?.trim() || a.ownerEmail?.trim() || a.firstSite?.trim() || UNNAMED[a.kind];

const switchTo = (a: SwitcherAccount, label: string): ActionView =>
  action('switchAccount', label, {}, { fields: { accountId: a.id } });

/**
 * The switcher for a person whose active seats are on `accounts`, on a page that shows `shownId`
 * while they act in `actingId` (the same account, unless the page was opened by its address).
 * Null when there is no other account to switch to, or when either id is not one of `accounts`.
 */
export function switcherView(
  accounts: readonly SwitcherAccount[],
  shownId: string,
  actingId: string = shownId,
): SwitcherView | null {
  const shown = accounts.find((a) => a.id === shownId);
  const acting = accounts.find((a) => a.id === actingId);
  const others = accounts.filter((a) => a.id !== shownId);
  if (!shown || !acting || others.length === 0) return null;
  return {
    current: accountLabel(shown),
    others: others
      .map((a) => ({ a, label: accountLabel(a) }))
      .sort((x, y) => x.label.localeCompare(y.label, 'en') || x.a.id.localeCompare(y.a.id))
      .map(({ a, label }) => switchTo(a, label)),
    visiting:
      shown === acting
        ? null
        : {
            acting: accountLabel(acting),
            switchTo: switchTo(shown, AGENCY.switchToAccount(accountLabel(shown))),
          },
  };
}

/**
 * The rail entries tagged "Pro" on Free: the two the v2 files tag, the entry at /changes where it reads
 * Timeline, and Alerts where its page is the incidents, which Free is not sent.
 */
function proTagged(label: RailLabel, userId: string | null): boolean {
  if (label === 'Changes') return monitoringUiOn(userId);
  if (label === 'Alerts') return monitoringUiOn(userId) && incidentAlertsOn(userId);
  return label === 'Reports' || label === 'Competitors';
}

function planLineOf(v: AccountView, shell: ShellView): string | null {
  if (shell.trial) return `Trial · ${shell.trial.left}`;
  return v.tier === 'free' ? PLAN_NAMES.free : null;
}

/** The account as the rail names it, its plan and sites, and the reader's address (`ShellView.me`). */
function meView(v: AccountView, role: SeatRole): ShellView['me'] {
  const seat = readerSeat(v);
  const email = seat?.email ?? (role === 'owner' ? v.account.email : null);
  const trial = v.account.state === 'pro_trial' || v.account.state === 'agency_trial';
  const sites = primarySites(v).length;
  const limit = v.account.limits.sites;
  return {
    account: accountLabel({
      kind: v.tier === 'agency' ? 'agency' : 'personal',
      name: v.account.name,
      // The address is at the foot; the block names the account by its name, else its oldest site.
      ownerEmail: null,
      // The records hold sites in the order of their ids, which says nothing of which is the oldest.
      firstSite: sites ? primarySite(v).host : null,
    }),
    line: `${PLAN_NAMES[v.tier]}${trial ? ' trial' : ''} · ${sites} of ${limit} ${plural(limit, 'site', 'sites')}`,
    email,
  };
}

/** The frame without the actions that act on the account acted in: Keep, and the links to billing. */
function withoutAccountActions(shell: ShellView): ShellView {
  return {
    ...shell,
    trial: shell.trial && { ...shell.trial, keep: null, billing: null },
    plan: shell.plan && { ...shell.plan, billing: null },
  };
}

/**
 * A screen's data with the switcher added to its frame, for a page whose view built the frame
 * without the caller's accounts. `shownId` is the account the page shows and `actingId` the one the
 * caller acts in. Where they differ, the frame offers the switch to the account shown and drops
 * Keep and the billing links: those routes act on the account acted in, which is not this one.
 */
export function withSwitcher<T extends { shell: ShellView }>(
  data: T,
  accounts: readonly SwitcherAccount[],
  shownId: string,
  actingId: string = shownId,
): T {
  const switcher = switcherView(accounts, shownId, actingId);
  const shell = { ...data.shell, switcher };
  return { ...data, shell: switcher?.visiting ? withoutAccountActions(shell) : shell };
}

/**
 * A plan that will not simply go on, in one line. A subscription set to end is read as the contract
 * holds it: a billed plan with no renewal date (`accountFromRow`). Its last day is named from the
 * records' plan end, with the year when that is not this one; an end that is unknown, or already
 * past, is not named.
 */
function standingOf(v: AccountView, owner: boolean): { text: string; link: string } | null {
  const a = v.account;
  if (a.state === 'past_due' && v.tier === 'agency') {
    const since = a.state_history.at(-1)!.since;
    const until = new Date(Date.parse(since) + PAST_DUE_GRACE_DAYS * 86_400_000).toISOString();
    const text = PLAN_STATE_COPY.payFailed(
      PLAN_NAMES.agency,
      formatPlanPrice('agency', a.billing_period_months === 12 ? 'year' : 'month'),
      dayDate(until, a.timezone),
      owner,
    );
    return { text, link: PLAN_STATE_COPY.toCard };
  }
  const ends =
    (a.state === 'pro' || a.state === 'agency') &&
    a.billing_period_months !== null &&
    a.renews_at === null;
  if (!ends) return null;
  const end = v.planEndsAt;
  const yearOf = (ts: string) => monthKey(ts, a.timezone).split('-')[0];
  let on: string | null = null;
  if (end !== null && Date.parse(end) > Date.parse(v.now)) {
    const said = yearOf(end) === yearOf(v.now) ? dayDate : dayDateYear;
    on = said(end, a.timezone);
  }
  const text = PLAN_STATE_COPY.ending(
    PLAN_NAMES[a.state === 'agency' ? 'agency' : 'pro'],
    on,
    owner,
  );
  return { text, link: PLAN_STATE_COPY.toKeep };
}

/** The Agency plan card: the plan's terms for every seat, the renewal and card for the owner. */
function planCard(v: AccountView, owner: boolean): PlanCardView | null {
  const a = v.account;
  if (v.tier !== 'agency' || a.state === 'agency_trial') return null;
  const yearly = a.billing_period_months === 12;
  const renewal =
    owner && a.state === 'agency' && a.renews_at !== null && a.card_last4 !== null
      ? AGENCY.renews(dayMonth(a.renews_at, a.timezone), a.card_last4)
      : null;
  return {
    title: AGENCY.planPrice(
      PLAN_NAMES.agency,
      usd(yearly ? AGENCY_YEARLY : AGENCY_MONTHLY),
      yearly ? 'year' : 'month',
    ),
    counts: AGENCY.planKeeps(a.limits.sites, a.limits.seats),
    note: renewal,
    billing: owner ? action('plan', 'Billing') : null,
  };
}

/** The rail link a page marks: on the agency rail a page under Sites sits under Clients, and back. */
const SAME_PLACE: Partial<Record<RailLabel, RailLabel>> = { Sites: 'Clients', Clients: 'Sites' };

/** What the rail needs of an account and its reader: the tier, and what is counted beside entries. */
export interface RailFacts {
  tier: Tier;
  /** The reader, whom the sprint's switches are read for; null for a preview. */
  userId: string | null;
  /** Sites that hold a slot; null where they were not read, and then none is shown. */
  sites: number | null;
  /** Incidents open now; null where they were not read. */
  openIncidents: number | null;
}

/**
 * An entry as the reader's switches have it: with V2_MONITORING_UI on Changes is the Timeline, and
 * with V2_AGENCY_TODAY on Today opens the board at /agency and Clients the matrix beside it. With both
 * off, the entry as listed.
 */
function switched(n: RailEntry, userId: string | null): Pick<RailEntry, 'label' | 'href'> {
  if (n.label === 'Changes' && monitoringUiOn(userId))
    return { label: TIMELINE_LABEL, href: TIMELINE_PATH };
  if (n.label === 'Today' && agencyTodayOn(userId)) return { label: n.label, href: TODAY_PATH };
  if (n.label === 'Clients') return { label: n.label, href: clientListHref(userId) };
  return { label: n.label, href: n.href };
}

/** The rail's entries for a tier and a seat's role, `current` marked. */
export function railView(
  { tier, userId, sites, openIncidents }: RailFacts,
  current: RailLabel | null,
  role: SeatRole,
): NavItemView[] {
  const agency = tier === 'agency';
  // Integrations answers a role that may not edit the account's alerts with a 404 (its page's gate),
  // so that role's rail does not link it (QA's F5). The role is the one the page passes, as Billing
  // and Keep use, not one read from the viewer: a page whose viewer names no seat (Settings, F-335)
  // reads there as the owner.
  const integrations = roleMay(role, 'edit_account_alerts');
  const entries: readonly (RailEntry & { label: RailLabel })[] = agency ? AGENCY_NAV : ACCOUNT_NAV;
  const links = entries
    .filter((n) => n.label !== 'Integrations' || integrations)
    // /settings/plan answers the owner only.
    .filter((n) => n.label !== 'Plan & billing' || role === 'owner');
  const marked = links.some((n) => n.label === current) ? current : current && SAME_PLACE[current];
  return links.map((n) => {
    const incidents = n.label === 'Alerts' && openIncidents ? openIncidents : null;
    const counted = n.label === 'Sites' || n.label === 'Clients' ? sites : null;
    return {
      ...switched(n, userId),
      group: n.group ?? null,
      count:
        incidents !== null ? `${count(incidents)} open` : counted !== null ? count(counted) : null,
      current: n.label === marked,
      urgent: incidents !== null,
      tag: tier === 'free' && proTagged(n.label, userId) ? PLAN_NAMES.pro : null,
    };
  });
}

/**
 * The agency home's frame while it shows the Today board: Today marked in place of Clients. As given
 * where Today is no link, the switch being off (the board's previews).
 */
export function todayShell(shell: ShellView): ShellView {
  if (!shell.nav.some((n) => n.label === 'Today' && n.href !== null)) return shell;
  return { ...shell, nav: shell.nav.map((n) => ({ ...n, current: n.label === 'Today' })) };
}

/**
 * What `viewerShell` draws from, which the signed-in viewer (`AccountViewer`) holds. Stated here
 * rather than imported: every screen imports this file, and the viewer's module reads the session.
 */
export interface FrameViewer {
  userId: string;
  email: string | null;
  seat: { role: SeatRole; theme: ShellView['theme'] };
  account: { id: string; kind: SwitcherAccount['kind']; name: string | null; state: string };
  tier: Tier;
  accounts: readonly SwitcherAccount[];
}

/**
 * The frame from the viewer alone, for a page that does not read the account's records: the error
 * page, where they could not be read, and the Timeline, which reads one site's. It has the menu for
 * their tier and role, and the switcher. It draws no trial or plan card, which need those records.
 * `page` is what such a page does know: its rail entry, and the hosts of the sites that hold a slot,
 * oldest first. `firstSite` is the oldest one's host for a page that knows no more than that.
 */
export function viewerShell(
  viewer: FrameViewer,
  page: { current: RailLabel; hosts: readonly string[]; siteLimit: number } | null = null,
  firstSite: string | null = page?.hosts[0] ?? null,
): ShellView {
  const { userId, account, accounts, seat, tier } = viewer;
  const trial = account.state === 'pro_trial' || account.state === 'agency_trial';
  const sites = page?.hosts.length ?? null;
  return {
    nav: railView({ tier, userId, sites, openIncidents: null }, page?.current ?? null, seat.role),
    badge: tier === 'agency' ? PLAN_NAMES.agency : null,
    trial: null,
    plan: null,
    switcher: switcherView(accounts, account.id),
    me: {
      account: accountLabel({
        kind: account.kind,
        name: account.name,
        firstSite,
      }),
      line: `${PLAN_NAMES[tier]}${trial ? ' trial' : ''}${
        page
          ? ` · ${page.hosts.length} of ${page.siteLimit} ${plural(page.siteLimit, 'site', 'sites')}`
          : ''
      }`,
      email: viewer.email,
    },
    planLine: null,
    theme: seat.theme,
    themeAction: action('theme', 'Theme'),
  };
}

/**
 * The frame for one account screen; `current` names the rail link it is, or null on a page that is
 * none of them. `plan: 'page'` is for a page that carries the plan's terms and Keep action itself.
 */
export function accountShellView(
  v: AccountView,
  current: RailLabel | null,
  {
    plan = 'rail',
    billingEnd = null,
    role,
    accounts,
    actingIn,
    billingOpen = checkoutOpen(),
    openIncidents = null,
    firstPage = false,
  }: {
    /** The account's first page, the dashboard or the client matrix: it carries `standing`. */
    firstPage?: boolean;
    /**
     * The reader's seat role: the rail's Billing and Keep are offered to the owner only. It has no
     * default, so a page cannot show a member the owner's rail by leaving it out.
     */
    role: SeatRole;
    plan?: PlanPlace;
    /** A subscription set to cancel at its period's end: a card trial's card is then not charged. */
    billingEnd?: string | null;
    /** The accounts of the reader's active seats; with more than one, the frame has the switcher. */
    accounts?: readonly SwitcherAccount[];
    /** The account the reader acts in, where it may not be this one (`withSwitcher`). */
    actingIn?: string;
    /** Whether the plan's checkout can be offered; read from the deployment unless given. */
    billingOpen?: boolean;
    /** Incidents open now, beside Alerts; left out, no count is shown. */
    openIncidents?: number | null;
  },
): ShellView {
  const seat = readerSeat(v);
  const shell: ShellView = {
    // A staging copy holds no slot, so it is not counted (F-097).
    nav: railView(
      { tier: v.tier, userId: v.userId, sites: primarySites(v).length, openIncidents },
      current,
      role,
    ),
    badge: v.tier === 'agency' ? PLAN_NAMES.agency : null,
    trial: trialCard(v, plan, billingEnd, role === 'owner', billingOpen),
    plan: planCard(v, role === 'owner'),
    switcher: null,
    me: meView(v, role),
    planLine: null,
    theme: seat?.theme ?? 'system',
    themeAction: action('theme', 'Theme'),
  };
  shell.planLine = planLineOf(v, shell);
  if (firstPage) {
    const owner = role === 'owner';
    const said = standingOf(v, owner);
    if (said !== null) {
      const link = owner ? action('plan', said.link) : null;
      shell.standing = { text: said.text, link };
    }
  }
  return accounts ? withSwitcher({ shell }, accounts, v.account.id, actingIn).shell : shell;
}
