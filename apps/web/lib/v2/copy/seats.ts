/**
 * The Seats screen's words (Final-Ag-Seats) and the invitation page's. Counts, prices and limits are
 * not here: the view reads them from the account's rows, `GATES` and `prices.ts`.
 */
import type { SeatRole } from '@crawlmouse/types/v2';
import { EXTRA_SEAT, usd } from '../../billing/prices';
import type { Tier } from '../../entitlement-v2';
import type { SeatAction } from '../agency/guard';
import type { Addition, CopyChange } from '../copy-registry';
import { count, plural } from '../words';
import { agencyRailChanges } from './agency';
import { formatExtraPrice } from './plan-price';

export const SEATS_COPY = {
  /** The headline (v2-seats.html). */
  head: {
    free: 'On Free, this account has one seat: yours.',
    alone: (plan: string, limit: number) =>
      `You are the only seat. ${plan} includes ${count(limit)}.`,
    full: (limit: number) =>
      // Two seats read as both, as v2-seats.html words it; the count is still the limit's.
      limit === 2
        ? `Both of your ${count(limit)} seats are in use.`
        : `All ${count(limit)} of your seats are in use.`,
    seats: (n: number) => `${count(n)} ${plural(n, 'seat', 'seats')}`,
    thisPlan: 'This plan',
    inUse: (used: number, limit: number) =>
      `${count(used)} of ${count(limit)} ${plural(limit, 'seat', 'seats')} are in use.`,
  },
  title: 'Seats',
  invite: 'Invite someone',
  people: 'People',
  /** The People card's title for a reader shown every seat: "People · 4 of 5 seats". */
  peopleOf: (used: number, limit: number) =>
    `People · ${count(used)} of ${count(limit)} ${plural(limit, 'seat', 'seats')}`,
  tables: { seats: 'Seats', roles: 'Roles' },
  columns: {
    person: 'Person',
    role: 'Role',
    alerts: 'Alerts',
    actions: 'Actions',
    can: 'Can',
  },
  you: 'You',
  roleName: {
    owner: 'Owner',
    account_manager: 'Account manager',
    developer: 'Developer',
  } satisfies Record<SeatRole, string>,
  /** In the header's line, after a count: "2 account managers". */
  rolePlural: {
    owner: ['owner', 'owners'],
    account_manager: ['account manager', 'account managers'],
    developer: ['developer', 'developers'],
  } satisfies Record<SeatRole, readonly [string, string]>,
  channel: { email: 'email', slack: 'Slack' },
  noAlerts: 'none',
  invited: 'Invited, not yet accepted',
  change: 'Change',
  rolesTitle: 'What each role can do',
  yes: 'yes',
  no: 'no',
  /**
   * What an invitation is, under the People table: the `seat_invite` mail, whose one link is the
   * invitation's. `days` is how long that link works, in words. Not said on Free, which cannot invite.
   */
  mailNote: (days: string) =>
    `An invitation is one email with a link to accept it. The link works for ${days} days.`,
  /** The Sites or Clients cell of a seat that covers no live site. */
  coversNone: 'none',
  /** Ends the foot's price in an Agency trial, where extras cannot be bought yet. */
  onceTrialEnds: ', once the trial has become the plan',
  /** Ends the foot's price on a past-due account, where the purchase route refuses a change. */
  oncePaid: ', once the plan’s last payment has gone through',
  form: {
    title: 'Invite someone',
    email: 'Their email address',
    emailPlaceholder: 'name@company.com',
    role: 'Role',
    send: 'Send the invitation',
    save: 'Save',
    remove: 'Remove from the account',
    resend: 'Send a new invitation',
  },
  buy: {
    title: 'Seats and sites beyond the plan',
    seats: 'Extra seats',
    sites: 'Extra sites',
    submit: 'Change the plan',
  },
} as const;

/** A row of "What each role can do", with the Guard action that answers it. */
export interface RoleRow {
  can: string;
  action: SeatAction | null;
}

/**
 * The rows of "What each role can do", as the locked screen words them, each with the Guard action
 * that answers it (`SEAT_GUARD`, lib/v2/agency/guard.ts). A row with no action is what a seat does
 * on the sites it covers, whatever its role: `is_member_for_site` alone decides it (spec 31 §3).
 */
export const ROLE_ROWS: readonly RoleRow[] = [
  { can: 'See audits and packets', action: null },
  { can: 'Mark fixes done, run checks', action: null },
  { can: 'Edit and send client reports', action: 'schedule_report' },
  { can: 'Add or remove client sites', action: 'remove_site' },
  { can: 'Branding, seats, billing', action: 'invite_seat' },
];

/** The words of Seats that say whose sites a seat covers, and what comes with an agency's clients. */
export interface SeatsWords {
  peopleSub: string;
  /** The People table's column of the sites each seat covers. */
  sitesColumn: string;
  /** For a reader whose seat covers some sites: row security shows them two seats, not the count. */
  partialLine: string;
  /** A seat's role as the People table writes it. */
  roleLine: Record<SeatRole, string>;
  /**
   * The cell of a seat that covers every site: with their count for a reader whose records hold
   * every site, without one (null) for a reader whose seat covers some.
   */
  everySiteCell: (n: number | null) => string;
  /** The invite and change forms' choice of sites. */
  scope: { label: string; every: string; some: string };
  roleRows: readonly RoleRow[];
}

/** Free and Pro: the account's sites are its own. They have no branding and no client reports. */
const OWN_SITES: SeatsWords = {
  peopleSub: 'Who sees which sites and who gets which alerts',
  sitesColumn: 'Sites',
  partialLine: 'Your seat and the owner’s. A seat that covers some sites is not shown the others.',
  roleLine: {
    owner: 'Owner · billing, seats',
    account_manager: 'Account manager',
    developer: 'Developer · packets only',
  },
  everySiteCell: (n) => (n === null ? 'all sites' : `all ${count(n)}`),
  scope: { label: 'Sites', every: 'Every site', some: 'Only the sites ticked' },
  roleRows: [
    { can: 'See audits and packets', action: null },
    { can: 'Mark fixes done, run checks', action: null },
    { can: 'Add or remove sites', action: 'remove_site' },
    { can: 'Seats, billing', action: 'invite_seat' },
  ],
};

/** Agency: the account's sites are its clients' (Final-Ag-Seats). */
const CLIENT_SITES: SeatsWords = {
  peopleSub: 'Who sees which clients and who gets which alerts',
  sitesColumn: 'Clients',
  partialLine:
    'Your seat and the owner’s. A seat that covers some clients is not shown the others.',
  roleLine: {
    owner: 'Owner · billing, branding, seats',
    account_manager: 'Account manager',
    developer: 'Developer · packets only, no client email',
  },
  everySiteCell: (n) => (n === null ? 'all clients' : `all ${count(n)}`),
  scope: { label: 'Clients', every: 'Every client', some: 'Only the clients ticked' },
  roleRows: ROLE_ROWS,
};

/** Each plan's words (issue #771). */
export const SEATS_WORDS: Record<Tier, SeatsWords> = {
  free: OWN_SITES,
  pro: OWN_SITES,
  agency: CLIENT_SITES,
};

export const INVITE_COPY = {
  title: 'You are invited',
  /** With the account's name, or without when it has none. */
  to: (account: string | null) =>
    account ? `to ${account} on Crawlmouse` : 'to an account on Crawlmouse',
  role: {
    account_manager:
      'As an account manager you see audits and packets, run checks, and edit and send client reports.',
    developer: 'As a developer you see audits and packets, mark fixes done and run checks.',
  },
  everyClient: 'The seat covers every client of the account.',
  someClients: 'The seat covers the clients the account’s owner chose.',
  accept: 'Accept the invitation',
  signIn: 'Sign in to accept',
  signInNote:
    'Sign in with the address the invitation was sent to. This page opens again afterwards.',
  goneTitle: 'This invitation cannot be used',
  gone: 'It was accepted, replaced by a newer one, removed, or it has expired. The account’s owner can send another.',
  /** The page's cookie holds no token: it ran out, or the link was opened in another browser. */
  noLinkTitle: 'This page holds no invitation',
  noLink:
    'A page keeps an invitation for a short while after its link is opened, in the browser that opened it. Open the link in the invitation email again.',
} as const;

// ── Where Seats differs from its locked HTML ─────────────────────────────────────────────────
// Applied in order by the lock comparison (__tests__/v2/seats.test.tsx). The preview reads
// challenged-site's Northwind Digital, the contract's one agency; the artboard drew an agency of
// twelve clients that no fixture holds.

const NORTHWIND_SEATS =
  'The fixture: Northwind Digital, whose four seats are Alex (owner), Priya and Sam (account managers, one client each) and Lee (developer), with two clients; the artboard drew an agency of twelve';

export const SEATS_CHANGES: CopyChange[] = [
  ...agencyRailChanges('agency-seats'),
  {
    screen: 'agency-seats',
    kind: 'fixture',
    locked: '@summitdigital.co',
    rendered: '@northwind-digital.example',
    all: true,
    source: NORTHWIND_SEATS,
  },
  {
    screen: 'agency-seats',
    kind: 'fixture',
    locked: 'all 12',
    rendered: 'all 2',
    all: true,
    source: NORTHWIND_SEATS,
  },
  {
    screen: 'agency-seats',
    kind: 'fixture',
    locked: '7 · example-outfitter, holicfoods, …',
    rendered: '1 · granitepeak.example',
    source: `${NORTHWIND_SEATS}. A seat that covers some clients names them, up to two, and then an ellipsis`,
  },
  {
    screen: 'agency-seats',
    kind: 'fixture',
    locked: '5 · nahltech, ridgelineoutdoors, …',
    rendered: '1 · harborlight.example',
    source: NORTHWIND_SEATS,
  },
  {
    screen: 'agency-seats',
    kind: 'ruling',
    locked: '$9 a seat a month',
    rendered: `${formatExtraPrice('seat')} a seat a month`,
    source:
      'CC-31 brief, D10: a price is read from prices.ts, where a seat beyond the plan’s is EXTRA_SEAT',
  },
  {
    screen: 'agency-seats',
    kind: 'fixture',
    locked: `${usd(EXTRA_SEAT)} a seat a month.`,
    rendered: `${usd(EXTRA_SEAT)} a seat a month${SEATS_COPY.oncePaid}.`,
    source:
      'The fixture: Northwind’s invoice failed on 1 Nov (state past_due). A past-due account is drawn no buy form, since the purchase route refuses its change, and the foot says what the price waits for',
  },
];

SEATS_CHANGES.push({
  screen: 'agency-seats',
  kind: 'ruling',
  locked: 'Seats 4 of 5 used',
  rendered: '4 of 5 seats are in use. 4 of 5 used',
  source:
    'Owner ruling: the approved v2 app design (d1 v2-seats.html, CTO notes 070 and 073) opens Seats with the seats in use against the plan’s; the top bar keeps the page’s name (view: seats.ts header.headline)',
});

export const SEATS_ADDITIONS: Addition[] = [
  {
    screen: 'agency-seats',
    what: 'Under the People table: "An invitation is one email with a link to accept it. The link works for seven days."',
    source:
      'FACTS (ARCH-2 q12, as corrected in CC-31): what an invited person receives. The invitation is its own mail (seat_invite) with one link, which works for INVITE_LINK_DAYS days',
  },
  {
    screen: 'agency-seats',
    what: 'An "Invited" pill on a seat whose invitation is not yet accepted',
    source: 'CC-31 D3: an invited seat holds its place until the invitation is accepted or expires',
  },
  {
    screen: 'agency-seats',
    what: 'The invite form (address, role, the clients the seat covers), which "Invite someone" links to, and each row’s Change form',
    source: 'CC-31 D3; the artboard draws the buttons and no form',
  },
  {
    screen: 'agency-seats',
    what: 'The buy form: seats and sites beyond the plan’s, for the owner where they are sold',
    source: 'CC-31 D4',
  },
  {
    screen: 'agency-seats',
    what: 'The line a form’s answer sends back (a notice)',
    source: 'CC-31 D3 and D4: each form answers on the page it was posted from',
  },
];
