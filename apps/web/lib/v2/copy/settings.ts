/**
 * Settings' written sentences (Final-Settings): every number a parameter or a named constant. The
 * lock corrections for the artboard follow.
 */
import { BUY_COPY } from './pricing';
import { SUPPORT_EMAIL } from './support';
import { SIGNIN_SENDER, SIGNIN_SENDER_LOCKED } from '../../auth/constants';
import type { Addition, CopyChange } from '../copy-registry';
import { listOf } from '../format';
import { capitalise, count, numberWord, plural } from '../words';
import { formatPlanPrice } from './plan-price';

/** Evidence older than this is condensed to headers and changed parts (FACTS A6, long form). */
export const EVIDENCE_CONDENSED_AFTER_DAYS = 90;
/** Cancelling a plan takes this many clicks, with no retention offer in the path (FACTS D5, L6). */
export const CANCEL_CLICKS = 2;
/**
 * A deleted account can be restored by its restore link for this long (FACTS E6, ARCH-2 §3.2): the
 * deletion copy's RESTORE_DAYS, so the window has one owner.
 */
export { RESTORE_DAYS as DELETE_GRACE_DAYS } from './deletion';

export const SETTINGS_COPY = {
  /** Plan & billing's headline (v2-plan.html), one per case the plan card's note reads. */
  planHead: {
    trialEnds: (plan: string, date: string) => `Your ${plan} trial ends on ${date}.`,
    pastDue: (onFree: boolean) =>
      `Your last payment did not go through.${onFree ? ' This account is on Free.' : ''}`,
    cancelled: (plan: string, date: string) => `${plan} is cancelled. It runs until ${date}.`,
    paid: (plan: string, price: number, per: 'month' | 'year') =>
      `You are on ${plan}, $${price} a ${per}.`,
    factsTitle: 'Your plan',
    plan: 'Plan',
    planPeriod: (plan: string, period: 'monthly' | 'yearly') => `${plan}, ${period}`,
    nextPayment: 'Next payment',
    payment: (date: string, price: number) => `${date} · $${price}`,
    ends: 'Ends',
    card: 'Card',
    cardEnding: (last4: string) => `ending ${last4}`,
    noCard: 'none on file',
    sites: 'Sites',
    checks: 'Checks',
    trialEnded: (plan: string) => `Your ${plan} trial has ended. This account is on Free.`,
    free: (sites: number, schedule: string) =>
      `You are on Free: ${count(sites)} ${plural(sites, 'site', 'sites')}, checked ${schedule}.`,
  },
  /** The head (v2-settings.html): what the account watches and what is connected, or Free's terms. */
  head: {
    watched: (n: number, connected: readonly string[]) =>
      `${count(n)} ${plural(n, 'site', 'sites')} watched.${connected.length ? ` ${listOf(connected)} ${connected.length === 1 ? 'is' : 'are'} connected.` : ''}`,
    signInBody: (email: string) => `You sign in as ${email}. Plan and billing have their own page.`,
    freeHeadline: (host: string, paused: number, connected: readonly string[]) => {
      const others = paused ? [`${count(paused)} other ${plural(paused, 'site', 'sites')}`] : [];
      const held = [...others, ...connected];
      // "are" for two or more things, or for one count of more than one site.
      const are = held.length > 1 || paused > 1;
      return `On Free, ${host} is checked monthly.${held.length ? ` ${capitalise(listOf(held))} ${are ? 'are' : 'is'} paused.` : ''}`;
    },
    ready: 'Your account is ready. Add a site to begin.',
    readyBody: 'Sites, Slack and Vercel appear here once you add them.',
    toPlan: 'Go to Plan & billing',
    toSites: 'Go to Sites',
    thisAccount: 'This account',
    onFree: 'On Free',
    signIn: 'Sign-in',
    sites: 'Sites',
    slots: (n: number, of: number) => `${count(n)} of ${count(of)} slots`,
    andStaging: (n: number) => (n === 1 ? 'and a staging site' : `and ${count(n)} staging sites`),
    connected: 'Connected',
    nothingYet: 'nothing yet',
    noneYet: 'none yet',
    checked: 'Checked',
    monthly: 'Monthly',
    paused: 'Paused',
    sitesCount: (n: number) => `${count(n)} ${plural(n, 'site', 'sites')}`,
    keptHistory: 'Kept, with their history',
    pausedValue: 'paused',
    emailSent: 'Check the new address for a link.',
    theChange: 'The change',
    from: 'From',
    linkWorks: 'Link works',
    minutes: (n: number) => `${n} minutes`,
    once: 'Once',
  },
  title: 'Settings',
  /** The header line for a seat that may not change the account's settings (D-03). */
  notYoursLine: 'Developer seat',
  /** What a seat that may not change the account's settings reads on Settings (D-03). */
  notYours:
    'Your seat is a developer seat. This account’s address, its email and its plan are changed by its owner or an account manager.',
  trialLeft: (plan: string, days: number) =>
    `${plan} trial, ${count(days)} ${plural(days, 'day', 'days')} left`,
  accountTitle: 'Account',
  emailLabel: 'Email',
  emailHint: 'Sign-in links and alerts go here. Changing it sends a link to the new address first.',
  /** The sign-in address, read by anyone but the owner (ARCH-2 §5: the change is the owner's). */
  emailOwnerOnly: 'Sign-in links and alerts go here. Only the account’s owner can change it.',
  nameLabel: 'Name',
  namePlaceholder: 'Optional',
  nameHint: (agency: boolean) =>
    agency
      ? 'Shown on sign-in links and on client reports.'
      : 'Shown on sign-in links and, on Agency, on client reports.',
  /** D-17: the account's zone, which its dates, times and site schedules follow. */
  zoneLabel: 'Time zone',
  zoneHint:
    'Dates and times on these pages are in this zone. Changing it moves each site’s next check to the same local time in the new zone.',
  signInTitle: 'Sign-in',
  signIn: (minutes: number) =>
    `Email link only; there is no password to lose. Links work once, for ${count(minutes)} minutes.`,
  save: 'Save',
  emailTitle: 'Email',
  kinds: {
    sign_in_link: 'Sign-in links',
    change_note: 'A note when a check finds a change',
    trial_reminder: (days: number, trial: number) =>
      `One reminder ${numberWord(days)} days before the ${trial} days end`,
  },
  signInDetail: (sender: string) => `when you ask for one · ${sender}`,
  changeNoteDetail: (sender: string) => `${sender} · per the rules under Alerts`,
  /**
   * The same on Free where Alerts shows the plan and no rules. The email is the one its rules send
   * after any check but the first (monitor/alerts.ts): the examples are two of the default rules.
   */
  changeNoteDetailFree: (sender: string) =>
    `${sender} · one email after a check that finds a change such as a crawler newly blocked or a grade moved a full letter`,
  noTrial: 'only during a trial',
  always: 'always',
  /** FACTS A9: Stripe sends the receipts. */
  emailFoot: (kinds: number, plansOpen = true) =>
    `Those are the ${numberWord(kinds)} kinds from us.${plansOpen ? ' If you pay, Stripe sends the receipts.' : ''} There is no newsletter and no product-update mail to unsubscribe from.`,
  /**
   * The member's own address, once a hard bounce, a spam report or the day-2 email's stop link (issue
   * #529, recorded as a complaint) suppressed it (CC-28 D7): every kind
   * of mail but account mail stops (`email_kind_suppressible`), so what still goes is named.
   */
  undeliverable: (address: string, reason: 'hard_bounce' | 'complaint') =>
    `${
      reason === 'hard_bounce'
        ? `We could not deliver to ${address}`
        : `Mail to ${address} was stopped or reported as spam`
    }, so only sign-in links and mail about the account are sent to it now.`,
  dangerTitle: 'Danger',
  deleteLabel: 'Delete this account',
  /** FACTS E6: the undo within the restore window, by the restore link (owner ruling, CC-27b Q16). */
  deleteText: (sites: number, grace: number) =>
    `${
      sites === 0
        ? 'Removes the account and its reports'
        : sites === 1
          ? 'Removes the site, its history and reports'
          : sites === 2
            ? 'Removes both sites, their history and reports'
            : `Removes all ${numberWord(sites)} sites, their history and reports`
    }. Takes effect after a confirmation link. For ${numberWord(grace)} days the restore link in that email undoes it; after that the account is erased, apart from the few things the confirmation page lists.`,
  deleteAction: 'Delete…',
  /** The confirmation step (owner ruling 12). */
  deleteSteps: (what: string, email: string, grace: number) =>
    `Type the ${what} below and we send a confirmation link to ${email}. The link opens a page where you confirm the deletion; sign-in then stops at once, and for ${numberWord(grace)} days the restore link in the same email restores the account.`,
  hostnameNoun: 'hostname',
  emailNoun: 'sign-in address',
  retype: (expected: string) => `Type ${expected} to confirm`,
  retypeHint: 'Nothing is deleted until you confirm on the page the link opens.',
  sendDeleteLink: 'Send the confirmation link',
  deleteCardTitle: 'What deleting removes',
  /** The delete step's head (v2-settings.html screen 9), from what deleteSteps and deleteText say. */
  deleteHead: {
    question: (sites: number) =>
      sites === 0
        ? 'Delete this account?'
        : `Delete this account and its ${count(sites)} ${plural(sites, 'site', 'sites')}?`,
    factsTitle: 'What happens',
    signIn: 'Signing in',
    stops: 'stops when you confirm',
    restore: 'Restore link',
    days: (n: number) => `${count(n)} ${plural(n, 'day', 'days')}`,
    sameEmail: 'in the same email',
    after: 'After that',
    erased: 'erased',
    kept: 'apart from what the confirmation page lists',
  },
  keepAccount: 'Keep the account',
  /** The accounts the person alone holds, which the deletion removes with them (plan-revision R2). */
  removes: (hosts: readonly string[]) =>
    `Deleting removes ${count(hosts.length)} ${plural(hosts.length, 'account', 'accounts')} you alone hold: ${listOf(hosts)}.`,
  noSiteAccount: 'an account with no site',
  planTitle: 'Plan',
  trialName: (plan: string) => `${plan}, trial`,
  daysLeft: (n: number) => `${count(n)} ${plural(n, 'day', 'days')} left`,
  ends: (date: string) => `Ends ${date}.`,
  noCardTerms: (plan: string, plansOpen = true) =>
    plansOpen
      ? `No card on file; nothing is charged unless you add one and choose ${plan}.`
      : 'No card on file; nothing is charged.',
  /** A card taken at Checkout whose last four digits were not recorded is named without them. */
  cardTerms: (last4: string | null) =>
    `The card ${last4 === null ? 'on file' : `ending ${last4}`} is charged then unless you cancel.`,
  freeNote: (schedule: string, fixes: number) =>
    `One site, ${schedule} checks, the ${numberWord(fixes)} largest fixes of each audit.`,
  sitesUsed: 'Sites',
  pagesUsed: 'Pages crawled, largest site',
  of: (n: number, of: number) => `${count(n)} of ${count(of)}`,
  keep: (plan: string, price: number) => `Keep ${plan}, $${price} a month`,
  choose: (plan: string, price: number) => `Choose ${plan}, $${price} a month`,
  /** In place of Keep or Choose while paid plans are not open (F-108); `until` is a trial's end. */
  plansOpenSoon: (until: string | null) =>
    until === null
      ? 'Paid plans open shortly.'
      : `Paid plans open shortly. Your trial runs to ${until}.`,
  /** Before the Agency line, where the card has a Keep. */
  otherYearly: (yearly: number) => `Or $${yearly} a year.`,
  /** The Today board and per-client alert routing are named only where the reader's switches have them. */
  agencyLine: (
    agency: number,
    sites: number,
    seats: number,
    on: { today: boolean; routing: boolean },
  ) => {
    const [s, p] = [`${count(sites)} client sites`, `${count(seats)} seats`];
    const has = on.routing
      ? `${s}, ${p}, the Today board and alert routing per client`
      : on.today
        ? `${s}, ${p} and the Today board`
        : `${s} and ${p}`;
    return `Agency, $${agency} a month: ${has}.`;
  },
  /** The plan's prices where the card has no Keep before them. */
  prices: (plan: string, monthly: number, yearly: number) =>
    `${plan} is $${monthly} a month, or $${yearly} a year.`,
  /** A past_due account keeps its plan for the grace days (ARCH-2 §3.1, DECISION-LOG J3). */
  pastDueEnded: (failed: string, ended: string) =>
    `The last payment failed on ${failed}, and the grace days ended on ${ended}: the account is on Free. Update the card in the billing portal to choose a plan again.`,
  pastDue: (failed: string, until: string, plan: string) =>
    `The last payment failed on ${failed}. ${plan} stays until ${until}; update the card in the billing portal to keep it.`,
  compare: 'Compare',
  cancel: 'Cancel',
  /** FACTS D5 (two clicks). */
  cancelTrialClosed:
    'Nothing to cancel on a trial; it ends by itself. Nothing you can see is deleted.',
  /** While paid plans are closed the cancel route answers 404, so the way to cancel is a person. */
  cancelByEmail: `To cancel, email ${SUPPORT_EMAIL}.`,
  cancelTrial: (clicks: number) =>
    `Nothing to cancel on a trial; it ends by itself. On Pro or Agency, "Cancel, back to Free" sits here: ${numberWord(clicks)} clicks, effective at the end of the paid month. Nothing you can see is deleted.`,
  /** A trial with a card becomes the plan at its end unless it is cancelled (ARCH-2 §3.1). */
  cancelCardTrial: (date: string, clicks: number) =>
    `The trial ends ${date} and the card is charged unless you cancel: ${numberWord(clicks)} clicks, effective when the trial ends. Nothing you can see is deleted.`,
  cancelPaid: (clicks: number, period: 'month' | 'year') =>
    `${capitalise(numberWord(clicks))} clicks, effective at the end of the paid ${period}. Nothing you can see is deleted.`,
  /** A plan whose payment failed is cancelled at once (lib/billing/cancel.ts, `AT_ONCE`). */
  cancelAtOnce: (clicks: number) =>
    `${capitalise(numberWord(clicks))} clicks, effective at once. Nothing you can see is deleted.`,
  cancelAction: 'Cancel, back to Free',
  /**
   * Cancel's second click (CC-39 D1): what ends and when, as lib/billing/cancel.ts ends it — a paid
   * plan at its period's end, a trial with a card at the trial's end, a past-due plan at once.
   */
  confirmPeriodEnd: (plan: string, date: string | null) =>
    `${plan} runs ${date === null ? 'to the end of the paid period' : `until ${date}`}, then the account is on Free and nothing more is charged.`,
  confirmTrial: (plan: string, date: string) =>
    `The ${plan} trial runs until ${date}, then the account is on Free and the card is not charged.`,
  confirmNow: (plan: string) => `${plan} ends now, and the account is on Free.`,
  confirmAction: (plan: string) => `Yes, cancel ${plan}`,
  /** A paid plan set to end at its period's end is shown until then (spec 27 "Cancel"). */
  cancelling: (plan: string, date: string) =>
    `${plan} until ${date}, then Free. Nothing more is charged.`,
  /** A trial with a card set to cancel at its end: the card is not charged. */
  /** Null digits: a card taken at Checkout whose last four were not recorded (CC-39 F8). */
  trialCancelling: (plan: string, date: string, last4: string | null) =>
    `${plan} trial until ${date}, then Free. The card ${last4 === null ? 'on file' : `ending ${last4}`} is not charged.`,
  /** The same, for a reader the card's digits are withheld from (CC-37 Q25). */
  trialCancellingWithheld: (plan: string, date: string) =>
    `${plan} trial until ${date}, then Free. The card is not charged.`,
  trialCancelled: (date: string) =>
    `Cancelled; the trial ends ${date} and the card is not charged.`,
  cancelled: (date: string) =>
    `Cancelled; it takes effect ${date}. Nothing you can see is deleted.`,
  cancelFree: 'Nothing to cancel on Free.',
  receipts: 'Receipts',
  /** FACTS A9. */
  receiptsText: 'Emailed by Stripe after each charge, and listed in the billing portal from here',
  /** Before any charge there is no Stripe customer, so no portal to list them in. */
  noReceipts: 'Emailed by Stripe after each charge; there has been no charge yet.',
  receiptsClosed: 'Emailed by Stripe after each charge.',
  portalAction: 'Billing portal',
  free: 'Free',
  tables: { email: 'Email kinds', danger: 'Delete', usage: 'Usage', terms: 'Cancel' },
  columns: { kind: 'Kind', detail: 'Detail', control: 'Setting', item: 'Item', value: 'Value' },
};

// ── Where Settings differs from its locked HTML ──────────────────────────────────────────────
// Applied in order by the lock comparison (__tests__/v2/settings.test.tsx).

const ZONE =
  'FACTS D4 and Q4 (owner ruling): dates and times in the account’s zone, America/Indiana/Indianapolis; the locked page wrote them in UTC';
const DAYS =
  'FACTS D4 and Q4 (owner ruling): calendar days in the account’s zone, Fri 30 Oct to Sat 7 Nov';

export const SETTINGS_CHANGES: CopyChange[] = [
  // The rail's trial card: this page draws the plan card, so the rail draws none.
  {
    screen: 'settings',
    kind: 'ruling',
    locked:
      "Then Free: example-outfitter.com keeps monthly checks; the other four sites pause until you choose Pro or remove them. Nothing is deleted. We'll email you two days before.",
    rendered: '',
    // In the trial card's note, which the locked page hides on a phone.
    hiddenOnPhone: true,
    source:
      'Owner ruling (issue #771, after ruling 10): Settings shows one plan card, the page’s, so the rail leaves its trial card out; what Free keeps is on the plan card',
  },
  {
    screen: 'settings',
    kind: 'ruling',
    locked: 'Pro, trial · ends Sun 8 Nov 9 days left Keep Pro, $19 a month Theme',
    rendered: 'Theme',
    source:
      'Owner ruling (issue #771, after ruling 10): the trial’s end, its days left and its Keep are on the page’s plan card, and the rail does not repeat them',
  },
  {
    screen: 'settings',
    kind: 'facts',
    locked: 'Pro trial, 9 days left',
    rendered: 'Pro trial, 8 days left',
    source: DAYS,
  },
  {
    screen: 'settings',
    kind: 'fixture',
    locked: 'Save Email changed, not yet saved',
    rendered: 'Save',
    source:
      'The fixture’s account address is you@company.com: the locked page shows an edit in progress, which the preview, filled from the account, does not',
  },
  // The locked sender, corrected while the sign-in link comes from another.
  ...(SIGNIN_SENDER === SIGNIN_SENDER_LOCKED
    ? []
    : [
        {
          screen: 'settings' as const,
          kind: 'facts' as const,
          locked: SIGNIN_SENDER_LOCKED,
          rendered: SIGNIN_SENDER,
          source:
            'FACTS correction (CC-25 ruling 8, CC-27 D8; CC-28 Q5): the page names SIGNIN_SENDER, Supabase’s SMTP sender, until the owner moves it to signin@ at switch-on (docs/ops/senders.md)',
        },
      ]),
  {
    screen: 'settings',
    kind: 'facts',
    locked: 'One reminder two days before the 14 days end Fri 6 Nov',
    rendered: 'One reminder three days before the 14 days end Wed 4 Nov',
    source: `FACTS A8 (three days before); ${ZONE}: 5 Nov 02:41Z is Wed 4 Nov 21:41 there, where A8 wrote the UTC date, Thu 5 Nov`,
  },
  {
    screen: 'settings',
    kind: 'facts',
    locked: 'Those are the three kinds. There is no newsletter',
    rendered:
      'Those are the three kinds from us. If you pay, Stripe sends the receipts. There is no newsletter',
    source: 'FACTS A9',
  },
  {
    screen: 'settings',
    kind: 'facts',
    locked: 'Takes effect after a confirmation link; nothing is kept.',
    rendered:
      'Takes effect after a confirmation link. For seven days the restore link in that email undoes it; after that the account is erased, apart from the few things the confirmation page lists.',
    source:
      'FACTS E6, as CC-27b built it and the owner approved (CC-27b Q16, 2026-11-11): the restore link restores, a sign-in link cannot once sign-in is stopped, and the erasure keeps what the confirmation page lists',
  },
  {
    screen: 'settings',
    kind: 'facts',
    locked: '9 days left',
    rendered: '8 days left',
    source: DAYS,
  },
  {
    screen: 'settings',
    kind: 'facts',
    locked: 'Ends Sun 8 Nov.',
    rendered: 'Ends Sat 7 Nov.',
    source: `${ZONE}: trial_ends_at 8 Nov 02:41Z is Sat 7 Nov 21:41 there`,
  },
  {
    screen: 'settings',
    kind: 'ruling',
    locked: 'Sites 5 of 5',
    rendered: 'Sites 4 of 5',
    source:
      'Owner ruling Q10: a staging site holds no primary slot (ARCH-2 §2.5), so four of the plan’s five, as the dashboard counts them',
  },
  {
    screen: 'settings',
    kind: 'ruling',
    locked: 'Agency, $69 a month',
    rendered: `Agency, ${formatPlanPrice('agency')} a month`,
    source: `Owner ruling of 2026-11-03: the Agency list price is ${formatPlanPrice('agency')} (lib/billing/prices.ts, CC-27 D8)`,
  },
  {
    screen: 'settings',
    kind: 'facts',
    locked: '25 sites, 5 seats, reports under your brand.',
    rendered: '25 client sites and 5 seats.',
    source:
      'FACTS correction: no report carries an agency’s brand yet (`client_report_page`, lib/v2/view/capabilities.ts); the Today board and per-client alert routing are named with their switches on',
  },
  {
    screen: 'settings',
    kind: 'facts',
    locked: 'one click, effective at the end of the paid month, nothing deleted.',
    rendered: 'two clicks, effective at the end of the paid month. Nothing you can see is deleted.',
    source:
      'FACTS A6 and D5 (two clicks). The sentence about condensing evidence is out: no job does it (CTO ruling, 2026-11-22)',
  },
  {
    screen: 'settings',
    kind: 'facts',
    locked: 'Listed here once there is a charge',
    rendered: 'Emailed by Stripe after each charge, and listed in the billing portal from here',
    source: 'FACTS A9',
  },
  {
    screen: 'settings',
    kind: 'fixture',
    locked: 'Emailed by Stripe after each charge, and listed in the billing portal from here',
    rendered: 'Emailed by Stripe after each charge; there has been no charge yet.',
    source:
      'The fixture’s account has no card and no charge: there is no Stripe customer, so no billing portal lists receipts (FACTS A9’s wording is for an account that has paid)',
  },
  {
    screen: 'settings',
    kind: 'ruling',
    locked: 'there has been no charge yet.',
    rendered: `there has been no charge yet. ${BUY_COPY.cancel.link}`,
    source:
      'Owner ruling, 2026-12-31: the plan card links the refund and cancelling terms (/refunds)',
  },
  {
    screen: 'settings',
    kind: 'ruling',
    locked:
      'Connected Slack Nahl · #seo connected Search Console AI-feature impressions by page Connect Vercel audit each deploy of staging connected API key read-only, for your own scripts Create',
    rendered: '',
    source:
      'Owner ruling 11 (with the plan): Integrations is a later step with its own rail entry, so Settings leaves out the Connected card',
  },
];

SETTINGS_CHANGES.push({
  screen: 'settings',
  kind: 'ruling',
  locked: 'Settings you@company.com · Pro trial, 8 days left Account',
  rendered:
    '4 sites watched. Slack and Vercel are connected. you@company.com · Pro trial, 8 days left You sign in as you@company.com. Plan and billing have their own page. Go to Plan & billing This account Sign-in you@company.com Sites and a staging site 4 of 5 slots Connected Slack, Vercel Account',
  source:
    'Owner ruling: the approved v2 app design (d1 v2-settings.html screen 1, CTO notes 070 and 073) opens Settings with what the account watches and what is connected, a link to Plan & billing, and a card of the account’s facts; the top bar keeps the page’s name (view: settings.ts settingsHead)',
});

export const SETTINGS_ADDITIONS: Addition[] = [
  {
    screen: 'settings',
    what: 'A “Time zone” select in the Account card, under Name, saved with it: the zone the account’s dates, times and site schedules follow',
    source: 'D-17 (QA’s production dashboard walk, 24 Nov: “Settings has no time zone control”)',
  },
  {
    screen: 'settings',
    what: 'For a developer seat, Settings in its rail and one line: the account’s address, email and plan are changed by its owner or an account manager. The page had been the public 404',
    source: 'D-03 (QA’s production dashboard walk, 24 Nov)',
  },
  {
    screen: 'settings',
    what: 'A line under the email kinds when mail to the reader’s own address hard-bounced or was reported as spam, saying that only sign-in links and account mail go to it now',
    source: 'CC-28 D7 (Resend’s bounces and complaints suppress all but account mail)',
  },
  {
    screen: 'settings',
    what: 'A line under the cards, “A question about this account? Email support”: a mailto to the support address whose body carries the account’s id and the page’s path',
    source: 'CC-33 D5 (lib/v2/support/mailto.ts)',
  },
];
