/**
 * Settings (Final-Settings) as data, and the routes CC-27b builds for the account screens CC-27
 * previews (D6: their target paths are constants here). The previews post to these paths and stop
 * the submit; CC-27b implements the handlers on the same paths. The routes CC-26 had already named
 * (`ACCOUNT_ACTIONS`) stay there; these are the ones ARCH-2 §5 lists for the account pages, plus
 * the ones it does not have, each marked as such in its guard (owner ruling 6).
 */
import type { FixtureDataset } from '@crawlmouse/types/v2';
import {
  ALERTS_SENDER,
  AUTH_LINK_MINUTES,
  EMAIL_KINDS,
  SIGNIN_SENDER,
  TRIAL_REMINDER_DAYS_BEFORE_END,
  type EmailKind,
} from '../../auth/constants';
import { AT_ONCE } from '../../billing/cancel';
import { AGENCY_MONTHLY, AGENCY_YEARLY, PRO_MONTHLY, PRO_YEARLY } from '../../billing/prices';
import { GATES, PAST_DUE_GRACE_DAYS } from '../../entitlement-v2';
import { TRIAL_DAYS } from '../copy/account';
import { CANCEL_CLICKS, DELETE_GRACE_DAYS, SETTINGS_COPY as COPY } from '../copy/settings';
import { NAME_TOO_LONG } from '../copy/settings-notices';
import { calendarDays, dayDate, daysBefore } from '../format';
import {
  PLAN_NAMES,
  primarySite,
  primarySites,
  resultChecks,
  viewAt,
  type AccountView,
  type Viewer,
} from './account';
import { ACCOUNT_ACTIONS, action, type ActionView, type RouteSpec } from './account-actions';
import { FREE_SCHEDULE, accountShellView, type ShellView } from './account-shell';
import { FREE_FIXES } from './free-fixes';
import { ACCOUNT_COPY } from '../copy/account';
import { DELETE_COPY, deletionMoney } from '../copy/deletion';
import { BUY_COPY } from '../copy/pricing';
import {
  DELETE_BLOCKED_SENTENCES,
  OWN_ACCOUNT_COPY as OWN,
  REFUSAL_SENTENCES,
  SETTINGS_NOTICES as NOTICES,
  type Notice,
} from '../copy/settings-notices';
import { EMAIL_CHANGE_LINK_MINUTES, EMAIL_UNDO_DAYS } from '../account/email-change-page';
import type { SeatRole } from '../account/profile';
import { NAME_MAX } from '../account/profile-bounds';
import { SUPPORT_COPY, SUPPORT_EMAIL } from '../copy/support';
import { agencyTodayOn, incidentAlertsOn, monitoringUiOn } from '../sprint-switch';
import { BILLING_NOTICES, KEPT, PLAN_STATE_COPY as STATE } from '../copy/billing-notices';
import { UPGRADE_COPY } from '../copy/upgrade';
import { upgradeRefusal } from '../../billing/upgrade-refusal';
import { supportMailto } from '../support/mailto';
import { REFUNDS_HREF } from './pricing';
import { ZONE_OPTIONS, listedZone, type ZoneOption } from './zone-field';

export const CC27B_ROUTES = {
  accountAlertRules: {
    verb: 'PUT',
    route: '/api/alert-rules',
    owner: 'CC-27b',
    guard:
      'The owner or an account manager (`seat_may`, spec 31 §3); the account’s rules (`site_id` null); Slack needs a paid tier, and its URL is kept in Vault and never answered back (its last four characters are). ARCH-2 §5 has only the per-site route: this one is CC-27b’s contract (owner ruling 6).',
  },
  account: {
    verb: 'PATCH',
    route: '/api/account',
    owner: 'CC-27b',
    guard:
      'Owner or manager for `{name, timezone, email_prefs}`. A changed `newEmail` needs the owner (a manager’s is refused with 403) and starts the `/api/account/email` confirmation instead of saving it (ARCH-2 §5: the email change is owner only). `email_prefs` is not in ARCH-2 §5: CC-27b’s contract (owner ruling 6).',
  },
  emailChange: {
    verb: 'POST',
    route: '/api/account/email',
    owner: 'CC-27b',
    guard:
      'Signed-in owner; a confirmation link to the new address and, at the same time, a notice to the old one whose link stops the change, or reverts it for 7 days after it applies, so a change made from a stolen session is seen; each link lands at `/account/email[-undo]/[token]`, which moves its token into a cookie, and its page posts to `/api/account/email/confirm` or `/undo`; writes `account_events` (CC-27b D3, owner ruling Q8).',
  },
  deleteConfirm: {
    verb: 'GET',
    route: '/settings/delete',
    owner: 'CC-27b',
    guard:
      'Signed-in owner. The step “Delete…” opens (owner ruling 12): the owner re-types the primary site’s hostname, the in-page guard, and submits `DELETE /api/account`. Not in ARCH-2 §5, which names only the DELETE: CC-27b’s contract.',
  },
  deleteAccount: {
    verb: 'DELETE',
    route: '/api/account',
    owner: 'CC-27b',
    guard:
      'Signed-in owner, with `hostname` equal to the primary site’s (the account’s sign-in address when it has no site). Deletes nothing yet: it emails a confirmation link to the sign-in address and writes `account_events` (`delete_requested`) (owner ruling 12).',
  },
  deleteLink: {
    verb: 'POST',
    route: '/account/delete/[token]',
    owner: 'CC-27b',
    guard:
      'The confirmation link: its GET moves the token into a cookie and redirects to `/account/delete`, whose form posts to `/api/account/delete/confirm` (owner ruling Q1), so a link scanner cannot delete. On confirm, every account the person alone holds is marked, sessions end, sign-in is banned and `account.deletion_confirmed` ends each subscription at its period end; the restore link in the same email undoes it for 7 days (`/account/restore/[token]` → `POST /api/account/restore`); then the daily `purgeDeletedAccountsFn` erases the person (CC-27b D4).',
  },
  cancelPlan: {
    verb: 'POST',
    route: '/api/billing/cancel',
    owner: 'CC-27b',
    guard:
      'Signed-in owner; two clicks, the second on the same page, with no retention offer in the path (DECISION-LOG D5, L6); Stripe `cancel_at_period_end`, so the plan, or a trial with a card, runs to its end. Not in ARCH-2 §5 (§3.2 has the transition): CC-27b’s contract.',
  },
  billingPortal: {
    verb: 'POST',
    route: '/api/billing/portal',
    owner: 'built',
    guard:
      'Signed-in owner; opens the Stripe portal, where receipts are listed and a plan is cancelled.',
  },
  upgradePlan: {
    verb: 'POST',
    route: '/api/billing/upgrade',
    owner: 'built',
    guard:
      'Signed-in owner of an account that pays for Pro (`upgradeRefusal`), with V2_PRO_TO_AGENCY_UPGRADE on; takes Agency’s interval and opens Stripe’s confirmation of that one change on the subscription the account has.',
  },
  reportDownload: {
    verb: 'GET',
    route: '/api/report-files/[id]/download',
    owner: 'built',
    guard:
      'Signed-in member whose seat covers the report’s site and whose role may export; redirects to a 10-minute signed URL. Under `/api/report-files`, not `/api/reports/[id]`, because `/api/reports/[slug]` is a live segment and Next refuses two names at one level.',
  },
  reportShare: {
    verb: 'POST',
    route: '/api/report-files/[id]/share',
    owner: 'built',
    guard:
      'Signed-in owner or account manager whose seat covers the report’s site, on a plan with exports; a share link works for 30 days and needs no account to open.',
  },
  trialEnded: {
    verb: 'GET',
    route: '/trial-ended',
    owner: 'CC-27b',
    guard:
      'Signed-in member. Serves both states: before the end (this preview, and the reminder email’s link) and after it (ARCH-2 §5: “free after trial”). The dashboard banner links to it (owner ruling 6).',
  },
} as const satisfies Record<string, RouteSpec>;

export type Cc27bKey = keyof typeof CC27B_ROUTES;

/**
 * The step the cancel route sends a form back to Settings › Plan with after the first click
 * (`?cancel=confirm`). Its `?cancel=done` is not read: the page shows a cancel once the webhook has
 * written it, never from the address alone.
 */
export type CancelStep = 'confirm';

/** The `cancel` search parameter as a step; null for anything else, a repeated one included. */
export function cancelStepFrom(value: string | string[] | undefined): CancelStep | null {
  return value === 'confirm' ? value : null;
}

/** What `?billing=` says on Settings › Plan; null for anything that is not one of its codes. */
function billingNoticeOf(
  value: string | string[] | undefined,
  ending: boolean,
): { code: string; text: string } | null {
  if (typeof value !== 'string') return null;
  if (value === 'kept') return { code: value, text: ending ? KEPT.waiting : KEPT.applied };
  return Object.hasOwn(BILLING_NOTICES, value)
    ? { code: value, text: BILLING_NOTICES[value as keyof typeof BILLING_NOTICES] }
    : null;
}

/**
 * What `?upgrade=` says on Settings › Plan, read against the account as it is now: the parameter says
 * where the person came from, and the webhook may or may not have applied the change yet. Null for
 * anything else, a repeated parameter included.
 */
function upgradeNoticeOf(
  value: string | string[] | undefined,
  now: { agency: boolean; open: boolean },
): { code: string; text: string } | null {
  if (typeof value !== 'string') return null;
  if (value === 'confirmed') {
    const text = now.agency ? UPGRADE_COPY.confirmed.applied : UPGRADE_COPY.confirmed.waiting;
    return now.agency || now.open ? { code: value, text } : null;
  }
  // "Nothing changed" is said where Pro is still paid for and running.
  if (value === 'left') return now.open ? { code: value, text: UPGRADE_COPY.left } : null;
  const { refused } = UPGRADE_COPY;
  return Object.hasOwn(refused, value)
    ? { code: value, text: refused[value as keyof typeof refused] }
    : null;
}

/**
 * What CC-27b must hold beyond the routes, each with where it is decided. SPEC 27 lists these with
 * the route table; nothing in the previews enforces them.
 */
export const CC27B_REQUIREMENTS = [
  {
    what: 'Cross-site requests',
    rule: 'Every CC-27b route that changes state (POST, PUT, PATCH, DELETE, the `_method` forms included) checks the request’s `Origin` against the site’s own, besides the SameSite cookie, and refuses a mismatch or a missing `Origin` with 403 (`app/api/checks/[id]/claim` lets a missing one through; these routes do not).',
    source: 'CC-27 review round 2 (correctness and security)',
  },
  {
    what: 'Slack webhook URLs',
    rule: 'Stored in `alert_rules.destination` through Supabase Vault (`vault.create_secret`) and decrypted only inside `alertFn`; if Vault is not enabled, AES-GCM with `SLACK_SECRET_KEY` in app code. Never granted to a client role (the column grant leaves it out); the screens show its last four characters.',
    source: 'ARCH-2 §2.11 and §10 Q4',
  },
  {
    what: 'Unsubscribe',
    rule: 'Change notes and the trial reminder carry RFC 8058 one-click unsubscribe headers: `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. The sign-in link carries none: it is sent only when asked for.',
    source: 'DECISION-LOG D6; sent by CC-28’s mailer',
  },
  {
    what: 'Cancel',
    rule: 'Two clicks from Settings › Plan, with no retention offer in the path; effective at the end of the paid period, month or year (Stripe `cancel_at_period_end`); the screen then shows the plan until that date.',
    source: 'DECISION-LOG D5 and L6; ARCH-2 §3.2',
  },
  {
    what: 'Account deletion',
    rule: 'The owner re-types the primary site’s hostname on the confirmation step; a confirmation link then goes to the sign-in address. Confirming it disables sign-in at once and sets the Stripe subscription to end; the restore link in the same email undoes it for 7 days (`POST /api/account/restore`); after that the daily `purgeDeletedAccountsFn` runs the one erasure (`erase_person_apply`), which removes the Storage objects, the rows and the Auth user. What the reader is told is FACTS E6’s.',
    source:
      'Owner ruling 12; ARCH-2 §2.3, §3.2, §4.6 and §5; DECISION-LOG E6; SECURITY-DESIGN item 17 (CC-SEC-18)',
  },
  {
    what: 'Report requests',
    rule: '`POST /api/reports` checks that the posted `siteId` is on the caller’s account and that `checkId`, and a compare’s `previousCheckId`, are results of that site, the previous older than the latest; otherwise 404.',
    source: 'CC-27 review round 3 (correctness and security)',
  },
  {
    what: 'Settings › Plan with no sites',
    rule: '`GET /settings/plan` answers for an account that holds no site: billing must be reachable after every site is removed.',
    source: 'CC-27 brief, scope 6',
  },
  {
    what: 'Trial ending',
    rule: 'One page, `GET /trial-ended`, for both states: before the end (this preview; the reminder email links to it) and after it, as ARCH-2 §5 has it for an account back on Free; the dashboard banner links to it.',
    source: 'Owner ruling 6',
  },
] as const;

/**
 * One of these routes as an action, built as `action()` builds the account screens' others (a link
 * for GET; otherwise a POST form, the verb in `_method`), so ActionControl draws either alike.
 */
export function routeAction(
  key: Cc27bKey,
  label: string,
  params: Record<string, string> = {},
  {
    primary = false,
    fields = {},
    context = null,
  }: { primary?: boolean; fields?: Record<string, string>; context?: string | null } = {},
): ActionView {
  const spec: RouteSpec = CC27B_ROUTES[key];
  const href = spec.route.replace(/\[(\w+)\]/g, (_m, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`${spec.route} needs ${name}`);
    return encodeURIComponent(value);
  });
  return {
    label,
    route: spec.route,
    href,
    method: spec.verb === 'GET' ? 'get' : 'post',
    fields:
      spec.verb === 'GET' || spec.verb === 'POST' ? fields : { _method: spec.verb, ...fields },
    primary,
    context,
  };
}

// ── Settings ─────────────────────────────────────────────────────────────────────────────────

export interface FieldView {
  id: string;
  label: string;
  name: string;
  value: string;
  placeholder: string | null;
  hint: string;
  /** Shown but not changeable by this reader: the sign-in address, for anyone but the owner. */
  readOnly: boolean;
  /** What the value has to be, and the sentence when it is not (`RuledInput`). */
  rule?: { max?: number; pattern?: string; says: string };
}

/** A labelled select pre-set to the account's value, its hint tied to it (D-17's time zone). */
export interface SelectFieldView {
  id: string;
  label: string;
  name: string;
  value: string;
  options: readonly ZoneOption[];
  hint: string;
}

export interface EmailKindRowView {
  kind: EmailKind;
  label: string;
  detail: string;
  /** Sign-in links cannot be turned off; the other two are switches over `email_prefs`. */
  control: { always: string } | { name: string; on: boolean; action: ActionView };
}

export interface SettingsView {
  shell: ShellView;
  header: {
    title: string;
    line: string;
    /** The sentence the page opens with (v2-settings.html): the sites watched, or Free's terms. */
    headline: string;
    body: string | null;
    /** Plan & billing for the owner, Sites before any site; null otherwise. Never the orange one. */
    action: ActionView | null;
    facts: { title: string; rows: { label: string; value: string; note: string | null }[] };
  };
  account: {
    title: string;
    email: FieldView;
    name: FieldView;
    /** The account's time zone (D-17); null where its stored zone is not one this runtime lists. */
    zone: SelectFieldView | null;
    signIn: { title: string; text: string };
    /** The account form's submit: name and address together (CC27B_ROUTES.account). */
    save: ActionView;
  };
  email: {
    title: string;
    tableLabel: string;
    rows: EmailKindRowView[];
    foot: string;
    /** The reader's own address is suppressed (CC-28 D7): what still reaches it. Null otherwise. */
    undeliverable: string | null;
  };
  /** `action` is null for anyone but the owner: deleting is the owner's alone. */
  danger: {
    title: string;
    tableLabel: string;
    label: string;
    text: string;
    action: ActionView | null;
  };
  plan: {
    title: string;
    /** Plan & billing's headline (v2-plan.html): the plan as it stands, in the same order as `note`. */
    headline: string;
    /** "Your plan" beside the headline: the plan, when it renews or ends, the card, the sites. */
    facts: { title: string; rows: { label: string; value: string; note: string | null }[] };
    name: string;
    left: string | null;
    /** The trial's end and what the card on file means, or Free's limits; null on a paid plan. */
    note: string | null;
    usageLabel: string;
    usage: [string, string][];
    keep: ActionView | null;
    /** Said in place of Keep while paid plans are not open; null otherwise. */
    keepNote: string | null;
    /**
     * Pro to Agency on the account's own subscription: a choice of interval, Pro's own first, or why
     * it is not offered yet. Null where neither is said, and wherever the switch is off.
     */
    upgrade: { choices: ActionView[]; note: string } | null;
    /** Agency's way to Pro, by email to support; null on any other plan and for anyone but the owner. */
    toPro: { before: string; address: string; href: string; after: string } | null;
    /** Withdraws a pending cancellation; null where none is pending, or not for the owner. */
    undoCancel: { action: ActionView; note: string } | null;
    /**
     * In place of Keep on Free while the account still follows a subscription, whose checkout would be
     * refused: the billing portal, where the open invoice is paid. Null otherwise.
     */
    settle: { action: ActionView; note: string } | null;
    /** What a billing route or Stripe's page sent the reader back with; null otherwise. */
    notice: { code: string; text: string } | null;
    other: string;
    compare: ActionView;
    termsLabel: string;
    /** Cancel and Receipts, each with its control where the account has one to use. */
    terms: { label: string; text: string; action: ActionView | null }[];
    /**
     * Cancel's second click: what ends and when, and the form that sends `confirm`. Shown after the
     * first click (`cancelStep: 'confirm'`) where the Cancel row offers one; null otherwise.
     */
    confirm: { text: string; action: ActionView } | null;
    /** The page of the refund and cancelling terms; null on Free, which has nothing to cancel. */
    refunds: { label: string; href: string } | null;
  };
  columns: typeof COPY.columns;
  /** "Email support": the support link with the account's id and this page's path (CC-33 D5). */
  support: { lead: string; label: string; href: string };
}

/**
 * Settings (Final-Settings) as data (D6): the account's address and name, its three kinds of email
 * (iterated from CC-25's EMAIL_KINDS, senders from its constants), the plan card and the danger
 * zone. The artboard's Connected card is left out (owner ruling: Integrations is its own later
 * page). Its forms post to CC27B_ROUTES paths, and Keep to the checkout route ACCOUNT_ACTIONS names;
 * the preview stops each submit.
 */
/** The reader's own address, as the suppression record holds it (`email_address_suppressed`). */
export interface Undeliverable {
  address: string;
  reason: 'hard_bounce' | 'complaint';
}

/** Settings for a seat that may not change them (D-03): its rail, and who does change them. */
export interface SettingsNotYoursView {
  shell: ShellView;
  header: { title: string; line: string };
  text: string;
}

export function settingsNotYoursView(
  d: FixtureDataset,
  viewer: Viewer,
  role: SeatRole,
): SettingsNotYoursView {
  const v = viewAt(d, viewer);
  return {
    shell: accountShellView(v, 'Settings', { plan: 'page', role }),
    header: { title: COPY.title, line: COPY.notYoursLine },
    text: COPY.notYours,
  };
}

export function settingsView(
  d: FixtureDataset,
  viewer: Viewer,
  {
    billingEnd = null,
    role = 'owner',
    subscriptionStatus,
    notOwnAccount,
    undeliverable = null,
    cancelStep = null,
    upgrade,
    billing: returned,
    billingOpen = true,
    rail = 'Settings',
  }: {
    /** The rail entry the page is: Settings, or Plan & billing on /settings/plan (note 015). */
    rail?: 'Settings' | 'Plan & billing';
    /**
     * Whether paid plans can be bought (`V2_BILLING`, read by the live pages). While they cannot, the
     * card has no button that posts to checkout, and says so (F-108). Left out in a preview.
     */
    billingOpen?: boolean;
    /**
     * `confirm` after Cancel's first click (the `cancel` search parameter), when the card offers the
     * second; null otherwise.
     */
    cancelStep?: CancelStep | null;
    /**
     * Set by Settings › Plan where the upgrade to Agency is on for the reader (the switch, and Agency on
     * sale), with its `upgrade` search parameter. Left out, the card is as it was.
     */
    upgrade?: { returned: string | string[] | undefined };
    /** The `billing` search parameter: a billing form's refusal, or `kept`. */
    billing?: string | string[] | undefined;
    /**
     * Set where the account shown is not the reader's own personal account (an agency's, or one
     * they hold a seat on): their sign-in address and their deletion belong to their own account
     * (`PATCH` and `DELETE /api/account` answer 409 `personal_account_only` here), so neither is
     * offered. `personalAccountId` is that account, to switch to, or null where it is not known.
     */
    notOwnAccount?: { personalAccountId: string | null };
    /**
     * The reader's own address when mail to it is suppressed, read by the live page; null or left out
     * when it is not, or cannot be read (no pepper), and in a preview.
     */
    undeliverable?: Undeliverable | null;
    /** The subscription mirror's `status`, or null for none; left out in a preview (`deleteText`). */
    subscriptionStatus?: string | null;
    /** When a paid plan set to cancel at its period's end ends (the subscription mirror's
     * current_period_end); null when it is not set to. The contract's Account has no field for it. */
    billingEnd?: string | null;
    /**
     * The reader's seat role. The owner alone changes the sign-in address, deletes the account, and
     * reaches the checkout, the cancel and the billing portal (spec 27's guards); a manager keeps the
     * name and the email kinds. A preview reads as the owner.
     */
    role?: SeatRole;
  } = {},
): SettingsView {
  const v = viewAt(d, viewer);
  const owner = role === 'owner';
  const a = v.account;
  const zone = a.timezone;
  const listed = listedZone(zone);
  const zoneField: SelectFieldView | null =
    listed === null
      ? null
      : {
          id: 'account-zone',
          label: COPY.zoneLabel,
          name: 'timezone',
          value: listed,
          options: ZONE_OPTIONS,
          hint: COPY.zoneHint,
        };
  const trial = a.state === 'pro_trial' || a.state === 'agency_trial';
  const plan = PLAN_NAMES[v.tier];
  const days = trial ? calendarDays(v.now, a.trial_ends_at!, zone) : null;
  const agency = v.gates.agencyBranding;
  // The case in which /alerts shows Free the plan in place of its rules (app/alerts/(list)/page.tsx).
  const alertsIsPlan = v.tier === 'free' && monitoringUiOn(v.userId) && incidentAlertsOn(v.userId);

  const reminder = trial
    ? dayDate(daysBefore(a.trial_ends_at!, TRIAL_REMINDER_DAYS_BEFORE_END, zone), zone)
    : COPY.noTrial;
  const pref = (name: keyof typeof a.email_prefs, label: string) => ({
    name,
    on: a.email_prefs[name],
    action: routeAction('account', label),
  });
  const rowOf: Record<EmailKind, () => EmailKindRowView> = {
    sign_in_link: () => ({
      kind: 'sign_in_link',
      label: COPY.kinds.sign_in_link,
      detail: COPY.signInDetail(SIGNIN_SENDER),
      control: { always: COPY.always },
    }),
    change_note: () => ({
      kind: 'change_note',
      label: COPY.kinds.change_note,
      detail: (alertsIsPlan ? COPY.changeNoteDetailFree : COPY.changeNoteDetail)(ALERTS_SENDER),
      control: pref('change_notes', COPY.kinds.change_note),
    }),
    trial_reminder: () => {
      const label = COPY.kinds.trial_reminder(TRIAL_REMINDER_DAYS_BEFORE_END, TRIAL_DAYS);
      return {
        kind: 'trial_reminder',
        label,
        detail: reminder,
        control: pref('trial_reminder', label),
      };
    },
  };

  // The largest site: the most pages its latest result crawled.
  const largest = Math.max(
    0,
    ...v.d.sites.map((s) => resultChecks(v, s.id).at(-1)?.coverage?.pages_crawled ?? 0),
  );
  const paid = v.tier !== 'free';
  const ending = paid && billingEnd !== null ? billingEnd : null;
  const card = a.card_last4;
  // A card on file, whether or not this reader is given its digits (CC-37 Q25); `withheld` is a card
  // on file whose digits this reader is not given.
  const onFile = v.cardOnFile;
  // A trial whose subscription is `trialing` came through Checkout, which takes a card
  // (checkout-v2.ts, `payment_method_collection: 'always'`), whether or not its last four digits
  // were recorded (CC-39 F8): the card is charged at the trial's end unless it is cancelled.
  const cardTrial = trial && (onFile || subscriptionStatus === 'trialing');
  // A card trial read by anyone but the owner is the owner's to manage: only the owner cancels
  // (CC-39 ruling 5).
  const withheld = (onFile && card === null) || (cardTrial && !owner);
  const pastDue = a.state === 'past_due';
  const yearly = v.tier === 'agency' ? AGENCY_YEARLY : PRO_YEARLY;
  const date = (ts: string) => dayDate(ts, zone);
  const pastDueSince = a.state_history.at(-1)!.since;
  const graceEnds = new Date(
    Date.parse(pastDueSince) + PAST_DUE_GRACE_DAYS * 86_400_000,
  ).toISOString();
  const monthly = v.tier === 'agency' ? AGENCY_MONTHLY : PRO_MONTHLY;
  const P = COPY.planHead;
  // On Free straight after a trial: the state before Free, from the account's own history.
  const before = a.state === 'free' ? a.state_history.at(-2)?.state : undefined;
  const endedTrial =
    before === 'pro_trial'
      ? ('pro' as const)
      : before === 'agency_trial'
        ? ('agency' as const)
        : null;
  // A trial with a card becomes the plan at its end, and an account past due on Free gets back by
  // updating its card: neither has a Keep. A trial with no card keeps its plan; Free chooses Pro.
  // Free, and following a subscription still (unpaid after the grace days): the checkout refuses a
  // second one (`checkoutRefusal`), so no plan is offered; the portal is.
  const follows = v.tier === 'free' && !trial && subscriptionStatus != null;
  const keep =
    !owner || !billingOpen || follows
      ? null
      : trial && !cardTrial
        ? action(
            'keepPlan',
            COPY.keep(plan, monthly),
            {},
            { fields: { plan: v.tier, interval: 'month', accountId: v.account.id } },
          )
        : v.tier === 'free' && !pastDue
          ? action(
              'keepPlan',
              COPY.choose(PLAN_NAMES.pro, PRO_MONTHLY),
              {},
              {
                fields: { plan: 'pro', interval: 'month', accountId: v.account.id },
              },
            )
          : null;
  const keepShown = keep !== null;
  const interval = a.billing_period_months === 12 ? ('year' as const) : ('month' as const);
  const upgradeStop = upgradeRefusal(
    a.state,
    subscriptionStatus == null ? null : { status: subscriptionStatus, ending: ending !== null },
  );
  const upgradeOffered = upgrade !== undefined && owner && billingOpen;
  const upgradeChoice = (to: 'month' | 'year') =>
    routeAction(
      'upgradePlan',
      UPGRADE_COPY.choice(to),
      {},
      { primary: to === interval, fields: { interval: to, accountId: v.account.id } },
    );
  const upgradeView: SettingsView['plan']['upgrade'] =
    !upgradeOffered || v.tier !== 'pro' || trial
      ? null
      : upgradeStop === null
        ? {
            choices: [
              upgradeChoice(interval),
              upgradeChoice(interval === 'month' ? 'year' : 'month'),
            ],
            note: UPGRADE_COPY.choicesNote(interval),
          }
        : upgradeStop === 'ending'
          ? { choices: [], note: UPGRADE_COPY.blocked.ending(date(ending!)) }
          : upgradeStop === 'past_due'
            ? { choices: [], note: UPGRADE_COPY.blocked.past_due }
            : null;
  // Each billing form names the account it was rendered for, so it is acted on in that account
  // whichever one the reader has switched to since.
  const billing = { fields: { accountId: v.account.id } };
  const cancel =
    owner && billingOpen ? routeAction('cancelPlan', COPY.cancelAction, {}, billing) : null;
  const portal =
    owner && billingOpen ? routeAction('billingPortal', COPY.portalAction, {}, billing) : null;
  // A card on file or a subscription means a Stripe customer, which the portal opens for.
  const customer = onFile || (subscriptionStatus !== undefined && subscriptionStatus !== null);
  // A cancel ends at once where lib/billing/cancel.ts cancels at once (`AT_ONCE`: past due, unpaid,
  // paused), the account's own past-due state included; otherwise at the trial's or period's end.
  const atOnce = pastDue || (subscriptionStatus != null && AT_ONCE.has(subscriptionStatus));
  // The Cancel row offers the first click on a card trial and on a paid plan not already ending.
  const offersCancel = ending === null && (cardTrial || (!trial && paid));
  const settle =
    !follows || !owner || !billingOpen
      ? null
      : {
          action: routeAction('billingPortal', STATE.settle, {}, { ...billing, primary: true }),
          note:
            pastDue || subscriptionStatus === 'past_due' || subscriptionStatus === 'unpaid'
              ? STATE.settleUnpaid
              : STATE.settleOther,
        };
  const undoCancel =
    ending === null || !owner || !billingOpen || (trial && !cardTrial)
      ? null
      : {
          action: routeAction(
            'cancelPlan',
            STATE.keep(trial ? COPY.trialName(plan) : plan),
            {},
            { fields: { accountId: v.account.id, keep: 'true' }, primary: true },
          ),
          note: trial ? STATE.keepTrialNote : STATE.keepNote,
        };
  // After the first click the confirm step stands in the Cancel row's place, so the page carries
  // one cancel form at a time.
  const confirming = cancelStep === 'confirm' && cancel !== null && offersCancel;
  const cancelRow = (text: string) =>
    billingOpen
      ? { label: COPY.cancel, text, action: confirming ? null : cancel }
      : {
          label: COPY.cancel,
          text: owner ? COPY.cancelByEmail : ACCOUNT_COPY.cardManagedByOwner,
          action: null,
        };

  return {
    // The plan card carries the plan's terms and its Keep, so the rail's trial card leaves them out.
    shell: accountShellView(v, rail, { plan: 'page', billingEnd, role, billingOpen }),
    header: {
      title: COPY.title,
      line: [a.email, trial ? COPY.trialLeft(plan, days!) : plan].join(' · '),
      ...settingsHead(v, owner),
    },
    account: {
      title: COPY.accountTitle,
      email: {
        id: 'account-email',
        label: COPY.emailLabel,
        name: 'newEmail',
        value: a.email,
        placeholder: null,
        hint: !owner ? COPY.emailOwnerOnly : notOwnAccount ? OWN.address : COPY.emailHint,
        readOnly: !owner || notOwnAccount !== undefined,
      },
      name: {
        id: 'account-name',
        label: COPY.nameLabel,
        name: 'name',
        value: a.name ?? '',
        placeholder: COPY.namePlaceholder,
        hint: COPY.nameHint(agency),
        readOnly: false,
        rule: { max: NAME_MAX, says: NAME_TOO_LONG },
      },
      zone: zoneField,
      signIn: { title: COPY.signInTitle, text: COPY.signIn(AUTH_LINK_MINUTES) },
      save: routeAction('account', COPY.save, {}, { primary: true }),
    },
    email: {
      title: COPY.emailTitle,
      tableLabel: COPY.tables.email,
      rows: EMAIL_KINDS.map((k) => rowOf[k]()),
      foot: COPY.emailFoot(EMAIL_KINDS.length, billingOpen),
      undeliverable:
        undeliverable === null
          ? null
          : COPY.undeliverable(undeliverable.address, undeliverable.reason),
    },
    danger: {
      title: COPY.dangerTitle,
      tableLabel: COPY.tables.danger,
      label: COPY.deleteLabel,
      text: owner && notOwnAccount ? OWN.deletion : deleteText(v, subscriptionStatus),
      action: !owner
        ? null
        : !notOwnAccount
          ? routeAction('deleteConfirm', COPY.deleteAction)
          : notOwnAccount.personalAccountId === null
            ? null
            : action(
                'switchAccount',
                OWN.switchTo,
                {},
                { fields: { accountId: notOwnAccount.personalAccountId } },
              ),
    },
    plan: {
      title: COPY.planTitle,
      headline:
        cardTrial && ending !== null
          ? P.trialEnds(plan, date(ending))
          : trial
            ? P.trialEnds(plan, date(a.trial_ends_at!))
            : pastDue
              ? P.pastDue(v.tier === 'free')
              : ending !== null
                ? P.cancelled(plan, date(ending))
                : paid
                  ? a.billing_period_months === 12
                    ? P.paid(plan, yearly, 'year')
                    : P.paid(plan, monthly, 'month')
                  : endedTrial !== null
                    ? P.trialEnded(PLAN_NAMES[endedTrial])
                    : P.free(a.limits.sites, FREE_SCHEDULE[GATES.free.schedule]),
      facts: {
        title: P.factsTitle,
        rows: [
          {
            label: P.plan,
            value: trial
              ? COPY.trialName(plan)
              : paid
                ? P.planPeriod(plan, a.billing_period_months === 12 ? 'yearly' : 'monthly')
                : plan,
            note: null,
          },
          // Next payment: the period end of a subscription not set to cancel and not past due.
          ...(paid && !trial && !pastDue && ending === null && a.renews_at !== null
            ? [
                {
                  label: P.nextPayment,
                  value: P.payment(
                    date(a.renews_at),
                    a.billing_period_months === 12 ? yearly : monthly,
                  ),
                  note: null,
                },
              ]
            : []),
          ...(trial || ending !== null
            ? [
                {
                  label: P.ends,
                  value: date(ending ?? a.trial_ends_at!),
                  note: null,
                },
              ]
            : []),
          // Digits only for a reader given them (CC-37 Q25); a trial with none says so.
          ...(card !== null && !withheld
            ? [{ label: P.card, value: P.cardEnding(card), note: null }]
            : trial && !onFile && !cardTrial
              ? [{ label: P.card, value: P.noCard, note: null }]
              : []),
          {
            label: P.sites,
            value: COPY.of(primarySites(v).length, a.limits.sites),
            note: null,
          },
          ...(paid
            ? []
            : [{ label: P.checks, value: FREE_SCHEDULE[GATES.free.schedule], note: null }]),
        ],
      },
      name: trial ? COPY.trialName(plan) : plan,
      left: days === null ? null : COPY.daysLeft(days),
      // A plan set to end is said first: a card trial set to cancel is not charged.
      note:
        cardTrial && ending !== null
          ? withheld
            ? `${COPY.trialCancellingWithheld(plan, date(ending))} ${ACCOUNT_COPY.cardManagedByOwner}`
            : COPY.trialCancelling(plan, date(ending), card)
          : trial
            ? `${COPY.ends(date(a.trial_ends_at!))} ${
                !cardTrial
                  ? COPY.noCardTerms(plan, billingOpen)
                  : withheld
                    ? ACCOUNT_COPY.cardManagedByOwner
                    : COPY.cardTerms(card)
              }`
            : pastDue
              ? v.tier === 'free'
                ? COPY.pastDueEnded(date(pastDueSince), date(graceEnds))
                : COPY.pastDue(date(pastDueSince), date(graceEnds), plan)
              : ending !== null
                ? COPY.cancelling(plan, date(ending))
                : paid
                  ? null
                  : COPY.freeNote(FREE_SCHEDULE[GATES.free.schedule], FREE_FIXES),
      usageLabel: COPY.tables.usage,
      usage: [
        [COPY.sitesUsed, COPY.of(primarySites(v).length, a.limits.sites)],
        [COPY.pagesUsed, COPY.of(largest, v.gates.pagesPerCheck)],
      ],
      // A trial with a card becomes the plan at its end: there is nothing to keep it by.
      keep,
      keepNote:
        !billingOpen && owner && (v.tier === 'free' || (trial && !cardTrial))
          ? COPY.plansOpenSoon(trial ? date(a.trial_ends_at!) : null)
          : null,
      upgrade: upgradeView,
      toPro:
        owner && a.state === 'agency' && ending === null
          ? {
              ...STATE.toPro,
              address: SUPPORT_EMAIL,
              href: supportMailto({
                topic: 'general',
                accountId: a.id,
                path: ACCOUNT_ACTIONS.plan.route,
              }),
            }
          : null,
      undoCancel,
      settle,
      notice:
        billingNoticeOf(returned, ending !== null) ??
        (upgradeOffered
          ? upgradeNoticeOf(upgrade.returned, {
              agency: a.state === 'agency',
              open: upgradeStop === null,
            })
          : null),
      // "Or …" follows a Keep; where the card has none, the plan's own prices lead.
      other: [
        keepShown
          ? COPY.otherYearly(yearly)
          : COPY.prices(v.tier === 'free' ? PLAN_NAMES.pro : plan, monthly, yearly),
        ...(v.tier !== 'agency'
          ? [
              COPY.agencyLine(AGENCY_MONTHLY, GATES.agency.sites, GATES.agency.seats, {
                today: agencyTodayOn(v.userId),
                routing: agencyTodayOn(v.userId) && incidentAlertsOn(v.userId),
              }),
            ]
          : []),
      ].join(' '),
      compare: action('pricing', COPY.compare),
      termsLabel: COPY.tables.terms,
      terms: [
        cardTrial && ending !== null
          ? { label: COPY.cancel, text: COPY.trialCancelled(date(ending)), action: null }
          : cardTrial
            ? cancelRow(COPY.cancelCardTrial(date(a.trial_ends_at!), CANCEL_CLICKS))
            : trial
              ? {
                  label: COPY.cancel,
                  text: billingOpen ? COPY.cancelTrial(CANCEL_CLICKS) : COPY.cancelTrialClosed,
                  action: null,
                }
              : ending !== null
                ? {
                    label: COPY.cancel,
                    text: COPY.cancelled(date(ending)),
                    action: null,
                  }
                : paid
                  ? cancelRow(
                      atOnce
                        ? COPY.cancelAtOnce(CANCEL_CLICKS)
                        : COPY.cancelPaid(
                            CANCEL_CLICKS,
                            a.billing_period_months === 12 ? 'year' : 'month',
                          ),
                    )
                  : { label: COPY.cancel, text: COPY.cancelFree, action: null },
        customer
          ? {
              label: COPY.receipts,
              text: billingOpen ? COPY.receiptsText : COPY.receiptsClosed,
              action: portal,
            }
          : { label: COPY.receipts, text: COPY.noReceipts, action: null },
      ],
      confirm: confirming
        ? {
            text: atOnce
              ? COPY.confirmNow(plan)
              : cardTrial
                ? COPY.confirmTrial(plan, date(a.trial_ends_at!))
                : COPY.confirmPeriodEnd(plan, a.renews_at === null ? null : date(a.renews_at)),
            action: routeAction(
              'cancelPlan',
              COPY.confirmAction(plan),
              {},
              {
                fields: { accountId: v.account.id, confirm: 'true' },
              },
            ),
          }
        : null,
      refunds: v.tier === 'free' ? null : { label: BUY_COPY.cancel.link, href: REFUNDS_HREF },
    },
    columns: COPY.columns,
    support: {
      lead: SUPPORT_COPY.settings.lead,
      label: SUPPORT_COPY.settings.link,
      href: supportMailto({
        topic: 'general',
        accountId: a.id,
        path: ACCOUNT_ACTIONS.emailSettings.route,
      }),
    },
  };
}

/**
 * What deleting removes, and what happens to the money: `deletionMoney` (copy/deletion.ts) for the
 * subscription mirror's status, the mapping the confirmation page reads too. `undefined` is a
 * preview, which has no mirror: a billed paid tier gets the period-end lines.
 */
function deleteText(v: ReturnType<typeof viewAt>, status: string | null | undefined): string {
  const text = COPY.deleteText(v.d.sites.length, DELETE_GRACE_DAYS);
  const money =
    status === undefined
      ? v.tier !== 'free' && v.account.billing_period_months !== null
        ? DELETE_COPY.money
        : null
      : deletionMoney(status);
  return money === null ? text : `${text} ${money.join(' ')}`;
}

// ── Deleting the account: the confirmation step ─────────────────────────────────────────────

export interface DeleteStepView {
  shell: ShellView;
  header: { title: string; line: string };
  /** The question the step asks (v2-settings.html screen 9), with the sites it removes. */
  headline: string;
  /** Beside it: only what `steps` and `text` already promise. */
  facts: { title: string; rows: { label: string; value: string; note: string | null }[] };
  cardTitle: string;
  /** What deleting removes, and how long the restore link in the email can undo it (FACTS E6, Q16). */
  text: string;
  /** How it goes from here: the link to the sign-in address, sign-in stopping, the restore. */
  steps: string;
  /**
   * The accounts the person alone holds, which go with them (plan-revision R2), when the page was
   * given them; null otherwise, as in a preview.
   */
  removes: string | null;
  /** The in-page guard: the primary site's hostname, typed again. */
  field: { id: string; label: string; name: string; expected: string; hint: string };
  /** Why the request would be refused, when it would be; null otherwise. */
  blocked: string | null;
  /** The request for the link; null for anyone but the owner, and when it would be refused. */
  submit: ActionView | null;
  /** Back to Settings, deleting nothing. */
  back: ActionView;
}

/**
 * The step “Delete…” opens (owner ruling 12): the owner re-types the primary site's hostname (the
 * account's sign-in address when it holds no site), and the form asks for a confirmation link to the
 * sign-in address. Nothing is deleted on this page; the link does it. There is no artboard for it.
 */
export function deleteStepView(
  d: FixtureDataset,
  viewer: Viewer,
  {
    removes = null,
    role = 'owner',
    blocked = null,
    subscriptionStatus,
  }: {
    /** The subscription mirror's `status`, or null for none; left out in a preview (`deleteText`). */
    subscriptionStatus?: string | null;
    /** The code the request would be refused with (`account_deletion_blocked`), or null. */
    blocked?: string | null;
    /** Each account the erasure plan names, by its primary site's host (null for none). */
    removes?: readonly { host: string | null }[] | null;
    /** The reader's seat role: the request is the owner's alone. A preview reads as the owner. */
    role?: SeatRole;
  } = {},
): DeleteStepView {
  const v = viewAt(d, viewer);
  const a = v.account;
  const site = primarySites(v).length ? primarySite(v) : null;
  const expected = site ? site.host : a.email;
  return {
    shell: accountShellView(v, 'Settings', { role }),
    header: { title: COPY.deleteLabel, line: a.email },
    // Every site goes, staging included, as `text` counts them.
    headline: COPY.deleteHead.question(v.d.sites.length),
    facts: {
      title: COPY.deleteHead.factsTitle,
      rows: [
        { label: COPY.deleteHead.signIn, value: COPY.deleteHead.stops, note: null },
        {
          label: COPY.deleteHead.restore,
          value: COPY.deleteHead.days(DELETE_GRACE_DAYS),
          note: COPY.deleteHead.sameEmail,
        },
        { label: COPY.deleteHead.after, value: COPY.deleteHead.erased, note: COPY.deleteHead.kept },
      ],
    },
    cardTitle: COPY.deleteCardTitle,
    text: deleteText(v, subscriptionStatus),
    steps: COPY.deleteSteps(site ? COPY.hostnameNoun : COPY.emailNoun, a.email, DELETE_GRACE_DAYS),
    removes:
      removes === null || removes.length === 0
        ? null
        : COPY.removes(removes.map((r) => r.host ?? COPY.noSiteAccount)),
    field: {
      id: 'delete-hostname',
      label: COPY.retype(expected),
      name: 'hostname',
      expected,
      hint: COPY.retypeHint,
    },
    blocked:
      blocked === null
        ? null
        : blocked === 'email_change_pending'
          ? DELETE_BLOCKED_SENTENCES.email_change_pending(EMAIL_UNDO_DAYS)
          : Object.hasOwn(REFUSAL_SENTENCES, blocked)
            ? REFUSAL_SENTENCES[blocked]!
            : NOTICES.unknown,
    submit:
      role === 'owner' && blocked === null
        ? routeAction('deleteAccount', COPY.sendDeleteLink)
        : null,
    back: action('emailSettings', COPY.keepAccount),
  };
}

const INTEGRATION_NAMES: Record<AccountView['account']['integrations'][number]['kind'], string> = {
  slack: 'Slack',
  search_console: 'Search Console',
  vercel: 'Vercel',
  cloudflare_analytics: 'Cloudflare Analytics',
  vercel_drain: 'Vercel log drain',
};

/** The head of Settings, from the account's sites and integrations as they stand (v2-settings.html). */
function settingsHead(
  v: AccountView,
  owner: boolean,
): Pick<SettingsView['header'], 'headline' | 'body' | 'action' | 'facts'> {
  const H = COPY.head;
  const a = v.account;
  const sites = v.d.sites.filter((s) => !s.staging_of_site_id);
  const staging = v.d.sites.length - sites.length;
  const connected = a.integrations.filter((i) => i.connected).map((i) => INTEGRATION_NAMES[i.kind]);
  const plan = owner ? action('plan', H.toPlan, {}) : null;
  const row = (label: string, value: string, note: string | null = null) => ({
    label,
    value,
    note,
  });
  if (!sites.length) {
    return {
      headline: H.ready,
      body: H.readyBody,
      action: action('dashboard', H.toSites, {}),
      facts: {
        title: H.thisAccount,
        rows: [
          row(H.signIn, a.email),
          row(H.sites, H.noneYet),
          row(H.connected, connected.length ? connected.join(', ') : H.nothingYet),
        ],
      },
    };
  }
  if (v.tier === 'free') {
    const checked = primarySite(v);
    const paused = sites.length - 1;
    return {
      headline: H.freeHeadline(checked.host, paused, connected),
      body: null,
      action: plan,
      facts: {
        title: H.onFree,
        rows: [
          row(H.checked, checked.host, H.monthly),
          ...(paused ? [row(H.paused, H.sitesCount(paused), H.keptHistory)] : []),
          ...(connected.length ? [row(connected.join(', '), H.pausedValue)] : []),
        ],
      },
    };
  }
  return {
    headline: H.watched(sites.length, connected),
    body: H.signInBody(a.email),
    action: plan,
    facts: {
      title: H.thisAccount,
      rows: [
        row(H.signIn, a.email),
        row(H.sites, H.slots(sites.length, a.limits.sites), staging ? H.andStaging(staging) : null),
        row(H.connected, connected.length ? connected.join(', ') : H.nothingYet),
      ],
    },
  };
}

/**
 * The head after a form sends the reader back (v2-settings.html screens 5 and 6): the outcome is the
 * headline. After the address change's link goes out it says where to look and for how long; the
 * address the link went to is not on the redirect, so it is not named. Otherwise the account's facts
 * stay, and a refusal drops the head's action so the refusal stands alone.
 */
export function noticeHead(
  header: SettingsView['header'],
  notice: Notice | null,
  email: string,
): SettingsView['header'] {
  if (notice === null) return header;
  const H = COPY.head;
  if (notice.kind === 'email_sent') {
    return {
      ...header,
      headline: H.emailSent,
      // The sentence the page said before, which names the undo link the old address gets.
      body: notice.text,
      action: null,
      facts: {
        title: H.theChange,
        rows: [
          { label: H.from, value: email, note: null },
          { label: H.linkWorks, value: H.minutes(EMAIL_CHANGE_LINK_MINUTES), note: H.once },
        ],
      },
    };
  }
  return {
    ...header,
    headline: notice.text,
    body: null,
    action: notice.tone === 'error' ? null : header.action,
  };
}
