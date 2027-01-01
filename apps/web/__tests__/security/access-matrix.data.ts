/**
 * The access matrix's rows (CC-37 D1): for each route handler, each server entry file that reads
 * data and each file that opens a service-role client, whom it acts for, the check that gates it and
 * the test that proves the check. access-matrix.test.ts holds every row to the disk and the code;
 * docs/ops/access-matrix.md is rendered from this file.
 *
 * A route or page whose file also opens a service-role client is written once, in `ROUTES` or
 * `ENTRIES` with its `calls`, and appears in both tables. Within each kind, v2 account, site, seat,
 * report, billing and client-contact surfaces come first, then the rest.
 */
import type { AccessRow, Check, GateKind, Proof } from './access-matrix.types';

/** Holes found by CC-37 and not yet closed. Each is a `hole` on at least one row. */
export const KNOWN_OPEN: readonly string[] = [];

const web = (p: string) => `apps/web/${p}`;
const at = (file: string, marker: string, arg?: string): Check =>
  arg === undefined ? { file: web(file), marker } : { file: web(file), marker, arg };
const by = (file: string, test: string): Proof => ({ file: web(file), test });
const repo = (file: string, test: string): Proof => ({ file, test });

interface Spec {
  readonly path: string;
  readonly v2: boolean;
  readonly identity: string;
  readonly gate: GateKind;
  readonly action?: string;
  readonly detail: string;
  readonly check?: Check;
  readonly callers?: readonly string[];
  readonly proof: Proof;
  /** Service-role clients the file opens; set, the file also has a service-client row. */
  readonly calls?: number;
  readonly hole?: string;
  readonly publicCallers?: string;
}

// The proofs most rows share.
const SEATS_TEST = 'app/api/seats/route.test.ts';
const SCHEDULES_TEST = 'app/api/report-files/schedules/site/[siteId]/route.test.ts';
const DELETION_TEST = '__tests__/v2/v2-027b-b-deletion-routes.test.tsx';
const EMAIL_TEST = 'app/api/account/email/route.test.ts';
const SHARE_TEST = 'app/api/report-files/[id]/share/route.test.ts';
const SETTINGS_TEST = 'app/(account)/settings/pages.test.tsx';
const S_PAGES_TEST = 'app/s/confirm/page.test.tsx';
const V1_ROUTES_TEST = '__tests__/security/access-proof-v1.test.ts';
const PAGES_TEST = '__tests__/security/access-proof-pages.test.ts';
const MATRIX_TEST = '__tests__/security/access-matrix.test.ts';
const STORED_INCIDENT_TEST = 'app/alerts/[id]/stored.db.test.tsx';
const PUBLIC_TEST = '__tests__/security/access-proof-public.test.ts';
const CALLERS_ARE_ROWS = 'every chain of importers from a caller row ends at a gated row';
const KEPT_TEST = 'app/(v2-kept)/kept-access.test.tsx';
const OPERATOR = 'an operator (a signed-in user `is_operator()` answers true for)';

/** A link-landing route: it moves the token into a cookie and reads nothing. */
const landing = (path: string, proof: Proof): Spec => ({
  path,
  v2: true,
  identity: 'anyone holding the emailed link',
  gate: 'public',
  detail:
    'Moves the token from the path into its HttpOnly cookie and redirects; reads and writes nothing.',
  proof,
});

const ROUTES: readonly Spec[] = [
  // v2: sites
  {
    path: 'api/sites',
    v2: true,
    identity: 'signed-in seat, in the account its switcher names',
    gate: 'seat_may',
    action: 'add_site',
    detail:
      'Adds a client site through `add_site` with the service role, after `seat_may(add_site)` and an unscoped seat; a repeat add’s re-send reads the account’s plan for the check’s page cap with the same client.',
    check: at('app/api/sites/route.ts', 'seat_may'),
    proof: by(
      'app/api/sites/route.test.ts',
      'a developer seat may not add a site (403), and nothing is written',
    ),
    calls: 1,
  },
  {
    path: 'api/sites/[id]',
    v2: true,
    identity: 'signed-in seat covering the site',
    gate: 'seat_may',
    action: 'edit_site',
    detail:
      'Edits or removes a site: `is_member_for_site`, then `seat_may(edit_site | remove_site)` on the site’s account.',
    check: at('app/api/sites/[id]/route.ts', 'seat_may'),
    proof: by(
      'app/api/sites/[id]/route.test.ts',
      'a developer seat may not edit or remove (403); nothing changes',
    ),
    calls: 2,
  },
  {
    path: 'api/sites/[id]/checks',
    v2: true,
    identity: 'signed-in seat covering the site, any role',
    gate: 'member_for_site',
    detail:
      'Starts a re-check of the site. The check is `readSite` through the session: row security (`is_member_for_site`) hides the site from a seat outside it, and the route answers 404. The explicit `is_member_for_site` call before it refuses the same seats (sweep: removing it alone reddens nothing).',
    check: at('app/api/sites/[id]/checks/route.ts', 'readSite'),
    proof: by(
      'app/api/sites/[id]/checks/route.test.ts',
      'a developer may re-check; a scoped seat outside the site is 404',
    ),
    calls: 1,
  },
  {
    path: 'api/sites/[id]/fixes-prompt',
    v2: true,
    identity: 'signed-in seat covering the site, any role',
    gate: 'member_for_site',
    detail:
      'Returns the site page’s “Copy all as one prompt” text, on a plan that opens every packet. The check is `siteOfCaller` through the session: row security (`is_member_for_site`) hides the site from a seat outside it, and the route answers 404. An explicit `is_member_for_site` call comes before it.',
    check: at('app/api/sites/[id]/fixes-prompt/route.ts', 'siteOfCaller'),
    proof: by(
      'app/api/sites/[id]/fixes-prompt/route.test.ts',
      'the same 404 for another account’s site, a removed site, no such site and a malformed id, with no service-role client',
    ),
  },
  {
    path: 'api/sites/[id]/manual-look',
    v2: true,
    identity: 'signed-in seat covering the site, any role, in its viewer account',
    gate: 'member_for_site',
    detail:
      'Starts a manual look at the site through `startManualLook`, whose service-role client `manualLookDeps` opens. The check is `readSite` through the session: row security (`is_member_for_site`) hides the site from a seat outside it, and the route answers 404, as it does for a removed site and for one that is not of the account the caller acts in (`viewerFor`). The explicit `is_member_for_site` call before it refuses the same seats.',
    check: at('app/api/sites/[id]/manual-look/route.ts', 'readSite'),
    proof: by(
      'app/api/sites/[id]/manual-look/route.test.ts',
      'a developer may start one; a site outside the seat is a 404',
    ),
  },
  {
    path: 'api/sites/[id]/status',
    v2: true,
    identity: 'signed-in seat covering the site, any role',
    gate: 'member_for_site',
    detail:
      'Returns the site’s check under way. The check is `readSiteCheck` through the session, the route’s one database request: row security (`is_member_for_site`) hides the site and its checks from a seat outside it, and the route answers 404, as it does to a caller who is not signed in.',
    check: at('app/api/sites/[id]/status/route.ts', 'readSiteCheck'),
    proof: by(
      'app/api/sites/[id]/status/route.test.ts',
      'the same 404 for a site the caller has no seat on, one outside a scoped seat, a removed seat, a removed site, no such site and a malformed id',
    ),
  },
  {
    path: 'api/sites/[id]/watched-pages',
    v2: true,
    identity: 'signed-in seat covering the site, in its viewer account; the owner to add or remove',
    gate: 'member_for_site',
    detail:
      'Lists the site’s watched pages with the caller’s own session, and adds or removes one with the service role. The check is `readSite` through the session: row security (`is_member_for_site`) hides the site from a seat outside it, and the route answers 404, as it does for a removed site and for one that is not of the account the caller acts in (`viewerFor`). A write is refused to a seat that is not the owner’s, and an addition on Free. The row’s account is the site’s and its author the caller’s seat; a removal names the site.',
    check: at('app/api/sites/[id]/watched-pages/route.ts', 'readSite'),
    proof: by(
      'app/api/sites/[id]/watched-pages/route.test.ts',
      'a developer reads the pages of their site and may not write; a site outside the seat is a 404',
    ),
    calls: 2,
  },
  {
    path: 'api/sites/[id]/alert-route',
    v2: true,
    identity: 'signed-in owner or account manager of an Agency account, whose seat covers the site',
    gate: 'seat_may',
    action: 'edit_account_alerts',
    detail:
      'Reads and saves one client site’s alert route, behind V2_AGENCY_TODAY (a 404 while it is off, or at `preview` for a user it does not list). `readSite` through the session hides a site outside the seat (404); `seat_may(edit_account_alerts)` refuses a developer (403), and a tier below Agency is a 403. The answer holds a webhook’s last four characters or host, never its address or its Vault secret’s id.',
    check: at('app/api/sites/[id]/alert-route/route.ts', 'seat_may'),
    proof: by(
      'app/api/sites/[id]/alert-route/route.test.ts',
      'R6: a developer is refused, and a scoped manager reaches only the site their seat covers',
    ),
    calls: 1,
  },
  {
    path: 'api/sites/[id]/alert-rules',
    v2: true,
    identity: 'signed-in seat covering the site, any role',
    gate: 'member_for_site',
    detail:
      'Sets the site’s alert override. The check is `readSite` through the session: row security (`is_member_for_site`) hides the site from a seat outside it, and the route answers 404. The explicit `is_member_for_site` call before it refuses the same seats (sweep: removing it alone reddens nothing).',
    check: at('app/api/sites/[id]/alert-rules/route.ts', 'readSite'),
    proof: by(
      'app/api/sites/[id]/alert-rules/route.test.ts',
      'answers 404 to a seat whose client scope leaves the site out, and writes on the site it covers (N1)',
    ),
    calls: 1,
  },
  {
    path: 'api/sites/[id]/deploy-hook',
    v2: true,
    identity: 'signed-in owner or account manager, whose seat covers the site',
    gate: 'seat_may',
    action: 'edit_site',
    detail:
      'Shows, creates, rotates and deletes one kept site’s deploy hook, behind V2_WEBHOOKS_AND_DEPLOY_HOOKS (a 404 while it is off, or at `preview` for a user id it does not list). `is_member_for_site` and `readSite` through the session hide a site outside the seat (404); `seat_may(edit_site)` refuses a developer (403). The token is stored as its hash, and its address is in the answer that created or rotated it alone.',
    check: at('app/api/sites/[id]/deploy-hook/route.ts', 'seat_may'),
    proof: by(
      'app/api/sites/[id]/deploy-hook/route.test.ts',
      'a developer seat is 403 role_refused on every method, and nothing is written',
    ),
    calls: 2,
  },
  {
    path: 'api/alert-rules',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'seat_may',
    action: 'edit_account_alerts',
    detail:
      'Sets the account’s alert rules and Slack destination after `seat_may(edit_account_alerts)`.',
    check: at('app/api/alert-rules/route.ts', 'seat_may'),
    proof: by(
      'app/api/alert-rules/route.test.ts',
      'a developer seat is 403 role_refused and nothing is written; an account manager may set it',
    ),
    calls: 1,
  },
  // v2: seats
  {
    path: 'api/seats',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'seat_may',
    action: 'invite_seat',
    detail:
      'Invites a seat; `invite_seat` keeps the role and the client scope to the proved account.',
    check: at('app/api/seats/route.ts', 'seat_may'),
    proof: by(
      SEATS_TEST,
      'a seat of role developer may not invite: 403, no service-role client, nothing written',
    ),
    calls: 1,
  },
  {
    path: 'api/seats/id/[id]',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'seat_may',
    action: 'change_seat',
    detail:
      'Changes or removes a seat; the RPCs filter on the proved account and refuse the owner’s seat.',
    check: at('app/api/seats/id/[id]/route.ts', 'seat_may'),
    proof: by(
      SEATS_TEST,
      'a seat of role developer may neither change nor remove a seat: 403, no service-role call',
    ),
    calls: 1,
  },
  {
    path: 'api/seats/id/[id]/resend',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'seat_may',
    action: 'invite_seat',
    detail: 'Re-sends an invitation of the proved account.',
    check: at('app/api/seats/id/[id]/resend/route.ts', 'seat_may'),
    proof: by(SEATS_TEST, 'an account manager may not resend: 403'),
    calls: 1,
  },
  {
    path: 'api/seats/accept',
    v2: true,
    identity: 'the invited person, signed in, holding the invitation cookie',
    gate: 'capability',
    detail:
      'Accepts the invitation whose token hash the cookie matches; the invited address must be the caller’s.',
    check: at('lib/v2/agency/seats-store.ts', 'hashToken'),
    proof: by(
      SEATS_TEST,
      'another person’s sign-in is 403, the cookie is kept, and the invited person can still accept',
    ),
    calls: 1,
  },
  {
    path: 'api/seats/switch',
    v2: true,
    identity: 'signed-in person',
    gate: 'member',
    detail: 'Sets the switcher cookie to an account only after `is_member` on it.',
    check: at('app/api/seats/switch/route.ts', 'is_member'),
    proof: by(
      'app/api/seats/switch/route.test.ts',
      'is a 404 with no cookie for an account the caller has no seat on',
    ),
  },
  landing(
    'invite/[token]',
    by(
      SEATS_TEST,
      'moves a token into the invitation’s cookie and sends the browser to /invite, reading nothing',
    ),
  ),
  // v2: billing
  {
    path: 'api/billing/seats',
    v2: true,
    identity: 'signed-in seat of the named account',
    gate: 'seat_may',
    action: 'buy_seats',
    detail:
      'Buys seats on the account the request names, after `seat_may(buy_seats)` on that account.',
    check: at('app/api/billing/seats/route.ts', 'seat_may'),
    proof: by(
      'app/api/billing/seats/route.test.ts',
      'a seat of role developer may not buy: 403 for the account it names, with no service-role client',
    ),
    calls: 1,
  },
  {
    path: 'api/billing/checkout',
    v2: true,
    identity: 'signed-in owner of the named account',
    gate: 'member',
    detail:
      'Opens a Checkout for the account once `member_role` answers owner on it (v1, flag off: the caller’s own users row).',
    check: at('app/api/billing/checkout/route.ts', 'member_role'),
    proof: by(
      'app/api/billing/checkout/route.test.ts',
      '403 not_owner for not a member of the account the request names',
    ),
    calls: 1,
  },
  {
    path: 'api/billing/portal',
    v2: true,
    identity: 'signed-in owner of the named account',
    gate: 'member',
    detail:
      'Opens the Stripe portal once `member_role` answers owner (v1: the caller’s own users row).',
    check: at('app/api/billing/portal/route.ts', 'member_role'),
    proof: by(
      'app/api/billing/portal/route.test.ts',
      '403 not_owner for a manager of the account the request names, before any Stripe call',
    ),
    calls: 1,
  },
  {
    path: 'api/billing/upgrade',
    v2: true,
    identity: 'signed-in owner of the named account',
    gate: 'member',
    detail:
      'Opens Stripe’s confirmation of the account’s own Pro subscription moving to Agency, once `member_role` answers owner.',
    check: at('app/api/billing/upgrade/route.ts', 'member_role'),
    proof: by(
      'app/api/billing/upgrade/route.test.ts',
      'a manager of the account the request names is refused before any Stripe call',
    ),
    calls: 1,
  },
  {
    path: 'api/billing/cancel',
    v2: true,
    identity: 'signed-in owner of the named account',
    gate: 'member',
    detail: 'Cancels the subscription once `member_role` answers owner.',
    check: at('app/api/billing/cancel/route.ts', 'member_role'),
    proof: by(
      'app/api/billing/cancel/route.test.ts',
      '403 not_owner for a manager of the account the request names, before any Stripe call',
    ),
    calls: 1,
  },
  {
    path: 'api/billing/pro-trial/start',
    v2: true,
    identity: 'signed-in owner of the named account',
    gate: 'member',
    detail: 'Starts the Pro trial on the account once `member_role` answers owner.',
    check: at('app/api/billing/pro-trial/start/route.ts', 'member_role'),
    proof: by(
      'app/api/billing/pro-trial/start/route.test.ts',
      'a stranger (no seat on the account) gets a 404, and no service-role client is made',
    ),
    calls: 1,
  },
  {
    path: 'api/agency-trial',
    v2: true,
    identity: 'signed-in person',
    gate: 'own_rows',
    detail:
      'Creates a new Agency-trial account owned by the caller’s user id; touches no other account.',
    check: at('app/api/agency-trial/route.ts', 'getUser'),
    proof: by('app/api/agency-trial/route.test.ts', '401 without a session, whatever the flag'),
    calls: 1,
  },
  {
    path: 'api/agency/brand',
    v2: true,
    identity: 'signed-in owner or account manager of the named account',
    gate: 'member',
    detail:
      'Sets the named Agency account’s brand name and logo once `member_role` answers owner or account manager there; no seat and a developer seat get the same 403.',
    check: at('app/api/agency/brand/route.ts', 'member_role'),
    proof: by(
      'app/api/agency/brand/route.test.ts',
      'answers an account the caller is not a member of exactly as a developer seat, so it says nothing about the account',
    ),
    calls: 1,
  },
  // v2: account
  {
    path: 'api/account',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'member',
    detail:
      'Edits or deletes the account by role from `member_role`: deletion owner-only, the email change owner-only.',
    check: at('app/api/account/route.ts', 'member_role'),
    proof: by('app/api/account/route.test.ts', 'refuses a developer with 403 and saves nothing'),
    calls: 1,
  },
  {
    path: 'api/account/email',
    v2: true,
    identity: 'signed-in owner of their personal account',
    gate: 'member',
    detail:
      'Requests a sign-in address change once `member_role` answers owner on the caller’s own personal account.',
    check: at('app/api/account/email/route.ts', 'member_role'),
    proof: by(EMAIL_TEST, 'refuses a manager with 403 not_owner, before the service role'),
    calls: 1,
  },
  {
    path: 'api/account/email/confirm',
    v2: true,
    identity: 'holder of the emailed change link (cookie)',
    gate: 'capability',
    detail:
      'Confirms the change whose token hash the cookie matches; no cookie is 410 before any read.',
    check: at('lib/v2/account/email-change.ts', 'hashToken'),
    proof: by(
      EMAIL_TEST,
      'refuses a token sent in the body, and answers no cookie as an unusable link',
    ),
    calls: 1,
  },
  {
    path: 'api/account/email/undo',
    v2: true,
    identity: 'holder of the “this wasn’t me” link (cookie)',
    gate: 'capability',
    detail: 'Restores the old address for the undo token the cookie holds.',
    check: at('lib/v2/account/email-change.ts', 'hashToken'),
    proof: by(
      EMAIL_TEST,
      'lands its token in its own cookie, and an undo token in the confirm’s cookie is refused',
    ),
    calls: 1,
  },
  {
    path: 'api/account/delete/confirm',
    v2: true,
    identity: 'holder of the emailed deletion link (cookie)',
    gate: 'capability',
    detail: 'Marks the link’s account for deletion through `confirm_account_deletion(hash)`.',
    check: at('lib/v2/account/deletion.ts', 'hashToken'),
    proof: by(DELETION_TEST, 'ignores a token in the body: a field is refused, and nothing acts'),
    calls: 1,
  },
  {
    path: 'api/account/restore',
    v2: true,
    identity: 'holder of the emailed restore link (cookie)',
    gate: 'capability',
    detail: 'Restores the link’s account through `restore_account(hash)`.',
    check: at('lib/v2/account/deletion.ts', 'hashToken'),
    proof: by(
      DELETION_TEST,
      'a restore token in the confirm cookie’s place is not read: each flow takes its own cookie only',
    ),
    calls: 1,
  },
  landing(
    '(account)/account/delete/[token]',
    by(
      DELETION_TEST,
      'the link lands its token in the cookie and redirects to a page URL without it',
    ),
  ),
  landing(
    '(account)/account/restore/[token]',
    by(
      DELETION_TEST,
      'the link lands its token in the cookie and redirects to a page URL without it',
    ),
  ),
  landing(
    '(account)/account/email/[token]',
    by(
      EMAIL_TEST,
      'lands the token in a cookie with no token in the Location, then confirms from the cookie',
    ),
  ),
  landing(
    '(account)/account/email-undo/[token]',
    by(
      EMAIL_TEST,
      'lands its token in its own cookie, and an undo token in the confirm’s cookie is refused',
    ),
  ),
  // v2: reports
  {
    path: 'api/reports',
    v2: true,
    identity: 'signed-in seat covering the site, any role',
    gate: 'member_for_site',
    detail:
      'Generates a report file from the site’s checks. The check is `readResultChecks` through the session: row security on `checks` (`is_member_for_site`) returns nothing to a seat outside the site, and the route answers 404. The explicit `is_member_for_site` call and the session `readSite` before it refuse the same seats (sweep: removing both reddens nothing); the fix by `is_member_for_fix`. With V2_PROOF_REPORTS_V1 on, also the PDF of one month’s proof report, for a caller who may open that report’s page (`openProofReport`; app/reports/proof-report-file.test.tsx).',
    check: at('app/api/reports/route.ts', 'readResultChecks'),
    proof: by(
      'app/api/reports/route.test.ts',
      'a developer whose seat does not cover the site: 404, never 403',
    ),
    calls: 1,
  },
  {
    path: 'api/report-files/[id]/download',
    v2: true,
    identity: 'signed-in seat covering the report’s site, any role',
    gate: 'member_for_site',
    detail:
      'Signs a download URL for a report. The check is the session’s read of `reports`: row security (`is_member_for_site`) returns no row to a seat outside the report’s site, and the route answers 404. The explicit `is_member_for_site` call after it refuses the same seats (sweep: removing it alone reddens nothing).',
    check: at('app/api/report-files/[id]/download/route.ts', 'from', 'reports'),
    proof: by(
      'app/api/report-files/[id]/download/route.test.ts',
      'a report of a site the caller’s seat does not cover: 404',
    ),
    calls: 1,
  },
  {
    path: 'api/report-files/[id]/share',
    v2: true,
    identity: 'signed-in seat covering the report’s site',
    gate: 'seat_may',
    action: 'share_report',
    detail:
      'Creates or revokes a share link: the report read under `reports_member_read`, then `seat_may(share_report)`.',
    check: at('app/api/report-files/[id]/share/route.ts', 'seat_may'),
    proof: by(
      SHARE_TEST,
      'refuses a developer whose seat covers the site: 403 role_refused, and nothing is written',
    ),
    calls: 2,
  },
  {
    path: 's/[token]',
    v2: true,
    identity: 'anyone holding a share link',
    gate: 'capability',
    detail:
      'Opens the report whose stored link hash the token matches; a token that is not token-shaped reads nothing.',
    check: at('lib/v2/reports/share-store.ts', 'hashShareToken'),
    proof: by(SHARE_TEST, 'answers 404 for a token no link holds, with the same headers'),
    calls: 1,
  },
  {
    path: 'api/report-files/schedules/site/[siteId]',
    v2: true,
    identity: 'signed-in seat covering the site',
    gate: 'seat_may',
    action: 'schedule_report',
    detail:
      'Sets or deletes the site’s report schedule: `is_member_for_site`, then `seat_may(schedule_report)`.',
    check: at('app/api/report-files/schedules/site/[siteId]/route.ts', 'seat_may'),
    proof: by(
      SCHEDULES_TEST,
      'each refuses a developer whose seat covers the site: 403 role_refused',
    ),
    calls: 1,
  },
  {
    path: 'api/report-files/schedules/site/[siteId]/client',
    v2: true,
    identity: 'signed-in seat covering the site',
    gate: 'seat_may',
    action: 'schedule_report',
    detail:
      'Writes the client contact of the schedule after `is_member_for_site` and `seat_may(schedule_report)`.',
    check: at('app/api/report-files/schedules/site/[siteId]/client/route.ts', 'seat_may'),
    proof: by(
      SCHEDULES_TEST,
      'each refuses a developer whose seat covers the site: 403 role_refused',
    ),
    calls: 1,
  },
  {
    path: 'api/report-files/schedules/site/[siteId]/confirm',
    v2: true,
    identity: 'signed-in seat covering the site',
    gate: 'seat_may',
    action: 'schedule_report',
    detail:
      'Asks the client to confirm the schedule after `is_member_for_site` and `seat_may(schedule_report)`.',
    check: at('app/api/report-files/schedules/site/[siteId]/confirm/route.ts', 'seat_may'),
    proof: by(
      SCHEDULES_TEST,
      'each refuses a developer whose seat covers the site: 403 role_refused',
    ),
    calls: 1,
  },
  {
    path: 'api/report-files/schedules/site/[siteId]/resume',
    v2: true,
    identity: 'signed-in seat covering the site',
    gate: 'seat_may',
    action: 'schedule_report',
    detail: 'Resumes a paused schedule after `is_member_for_site` and `seat_may(schedule_report)`.',
    check: at('app/api/report-files/schedules/site/[siteId]/resume/route.ts', 'seat_may'),
    proof: by(
      SCHEDULES_TEST,
      'each refuses a developer whose seat covers the site: 403 role_refused',
    ),
    calls: 1,
  },
  {
    path: 'api/report-files/confirm',
    v2: true,
    identity: 'the report’s recipient, holding the confirmation cookie',
    gate: 'capability',
    detail:
      'Confirms the recipient for the token hash the cookie holds; a token in the body is refused.',
    check: at('lib/v2/agency/schedules-store.ts', 'hashToken'),
    proof: by(
      SCHEDULES_TEST,
      'reads the token from the cookie alone: none there is 410, one in the body is 400, and nothing is confirmed',
    ),
    calls: 1,
  },
  {
    path: 'api/report-files/pause',
    v2: true,
    identity: 'the report’s recipient, holding the pause cookie',
    gate: 'capability',
    detail: 'Pauses the schedule whose pause-token hash the cookie holds.',
    check: at('lib/v2/agency/schedules-store.ts', 'hashToken'),
    proof: by(SCHEDULES_TEST, 'a confirmation link’s token pauses nothing'),
    calls: 1,
  },
  {
    path: 'api/report-files/decline',
    v2: true,
    identity: 'the report’s recipient, holding a link cookie',
    gate: 'capability',
    detail: 'Records the recipient’s refusal for the token hash the cookie holds.',
    check: at('lib/v2/agency/schedules-store.ts', 'hashToken'),
    proof: by(
      SCHEDULES_TEST,
      'refuses a field it does not know, a `from` that is not a page, and a token in the body: 400, nothing recorded',
    ),
    calls: 1,
  },
  landing(
    's/confirm/[token]',
    by(SCHEDULES_TEST, 'the link moves its token into a cookie and changes nothing'),
  ),
  {
    path: 's/pause/[token]',
    v2: true,
    identity: 'the report’s recipient, or their mail client’s one-click POST',
    gate: 'capability',
    detail:
      'GET moves the token into a cookie; the one-click POST pauses the schedule whose pause-token hash the path holds.',
    check: at('lib/v2/agency/schedules-store.ts', 'hashToken'),
    proof: by(
      SCHEDULES_TEST,
      'the one-click POST refuses any other body, an unknown token and a malformed one, and pauses nothing',
    ),
    calls: 1,
  },
  {
    path: 's/decline/[token]',
    v2: true,
    identity: 'the report’s recipient, or their mail client’s one-click POST',
    gate: 'capability',
    detail:
      'GET moves the token into a cookie; the one-click POST records the refusal for the token hash in the path.',
    check: at('lib/v2/agency/schedules-store.ts', 'hashToken'),
    proof: by(
      SCHEDULES_TEST,
      'a mail client’s one-click POST records the refusal with the token in the path and no cookie; any other body records nothing',
    ),
    calls: 1,
  },
  {
    path: 'api/reports/mint',
    v2: true,
    identity:
      'v2: signed-in owner or account manager covering the site; v1: whoever holds the audit id',
    gate: 'seat_may',
    action: 'mint_report',
    detail:
      'v2: mints a public report of a check read through the session, after `is_member_for_site` and `seat_may(mint_report)` on the site’s account, both through the session. v1: the audit id is the capability.',
    check: at('lib/v2/reports/mint-deps.ts', 'seat_may'),
    proof: by(
      '__tests__/security/mint-by-role.test.ts',
      'a developer whose seat covers the site is refused before any service-role read, and nothing is minted',
    ),
    calls: 2,
  },
  // v2: fixes
  {
    path: 'api/fixes/[id]/done',
    v2: true,
    identity: 'signed-in seat covering the fix’s site, any role',
    gate: 'member',
    detail: 'Marks a fix done once `is_member_for_fix` holds.',
    check: at('app/api/fixes/[id]/done/route.ts', 'is_member_for_fix'),
    proof: by(
      'app/api/fixes/[id]/done/route.test.ts',
      'the same 404 for another account’s fix and a malformed id: no service role, nothing written',
    ),
    calls: 1,
  },
  {
    path: 'api/fixes/[id]/email-developer',
    v2: true,
    identity: 'signed-in seat covering the fix’s site, any role',
    gate: 'member',
    detail:
      'Emails the fix packet once `is_member_for_fix` holds, within per-fix and per-user limits.',
    check: at('app/api/fixes/[id]/email-developer/route.ts', 'is_member_for_fix'),
    proof: by(
      'app/api/fixes/[id]/email-developer/route.test.ts',
      '404 for another account’s fix: no service role, no limit spent, nothing sent',
    ),
    calls: 1,
  },
  {
    path: 'api/fixes/[id]/packet',
    v2: true,
    identity: 'signed-in seat covering the fix’s site, any role',
    gate: 'member',
    detail: 'Returns the fix packet once `is_member_for_fix` holds.',
    check: at('app/api/fixes/[id]/packet/route.ts', 'is_member_for_fix'),
    proof: by(
      'app/api/fixes/[id]/packet/route.test.ts',
      'the same 404 for another account’s fix, no such fix and a malformed id, with no service-role client',
    ),
    calls: 1,
  },
  {
    path: 'api/fixes/[id]/retest',
    v2: true,
    identity: 'signed-in seat covering the fix’s site, any role',
    gate: 'member',
    detail:
      'Retests a fix once `is_member_for_fix` holds: marks it done when it can be and queues a fix re-check, within Free’s one proof per site.',
    check: at('app/api/fixes/[id]/retest/route.ts', 'is_member_for_fix'),
    proof: by(
      'app/api/fixes/[id]/retest/route.test.ts',
      'the same 404 for another account’s fix, no such fix and a malformed id, with no service-role client',
    ),
    calls: 1,
  },
  {
    path: 'alerts/[id]/workspace',
    v2: true,
    identity: 'signed-in seat covering the incident’s site, whichever account it acts in',
    gate: 'member_for_site',
    detail:
      'Acts in a stored incident’s account, then opens its page (issue #803): sets the account switcher’s cookie to it and writes nothing else. `readIncidentForPage` asks `is_member_for_site` through the session, and an incident the caller may not open is the 404 of a missing one, with no cookie. A 404 too with V2_CHECKS_PUBLIC off, or with V2_MONITORING_UI or the incident switches off for the caller. Only a page navigation by GET is acted on; any other request is answered before the session is read. A GET with neither `Sec-Fetch-Mode` nor `Sec-Fetch-Dest`, as some browsers and mail apps send, counts as a page navigation unless it is marked a prefetch or a prerender; with either header, both must say so. A signed-out caller is sent to sign in.',
    check: at('lib/v2/monitor/incident-state.ts', 'is_member_for_site'),
    proof: by(
      'app/alerts/[id]/workspace/route.db.test.tsx',
      'a person with no seat on its account gets a 404 and no cookie',
    ),
  },
  {
    path: 'api/incidents/[id]/state',
    v2: true,
    identity: 'signed-in owner or account manager covering the incident’s site, on Pro or Agency',
    gate: 'seat_may',
    action: 'edit_account_alerts',
    detail:
      'Acknowledges or accepts a stored incident. The incident’s site is read through the caller’s session and `is_member_for_site` asked first, so another account’s incident and one outside the seat’s sites are the 404 of a missing one; then the owner and an account manager may (`edit_account_alerts`), and a developer or any other role is 403. A Free account is 402; an active trial is not. A 404 unless V2_MONITORING_ENGINE and V2_INCIDENT_ALERTS are both on for the account, and in preview for the signed-in user too. The write is conditional on the incident still being open.',
    check: at('app/api/incidents/[id]/state/route.ts', 'seat_may'),
    proof: by(
      'app/api/incidents/[id]/state/route.db.test.ts',
      'a developer seat is 403 role_refused and writes nothing',
    ),
    calls: 1,
  },
  {
    path: 'api/fixes/[id]/state',
    v2: true,
    identity: 'signed-in seat covering the fix’s site, any role',
    gate: 'member',
    detail: 'Returns the fix’s state after Mark done once `is_member_for_fix` holds.',
    check: at('app/api/fixes/[id]/state/route.ts', 'is_member_for_fix'),
    proof: by(
      'app/api/fixes/[id]/state/route.test.ts',
      'the same 404 for another account’s fix, no such fix and a malformed id, with no service-role client',
    ),
    calls: 1,
  },
  {
    path: 'api/hooks/deploy/[hook]',
    v2: true,
    identity: 'a deploy pipeline holding the site’s hook address',
    gate: 'signature',
    detail:
      'Queues a deploy check of a live staging site after `verifyDeployHook` checks the address’s HMAC in constant time; no such site, a wrong signature and a site that is not a live staging site get the same 404. Behind V2_WEBHOOKS_AND_DEPLOY_HOOKS, a kept site’s address holds a random token: `hookOfToken` finds the hook in force by its hash, and the one look asked for is of that hook’s own site.',
    check: at('app/api/hooks/deploy/[hook]/route.ts', 'verifyDeployHook'),
    proof: by(
      'app/api/hooks/deploy/[hook]/route.test.ts',
      'a wrong signature is the same 404 as no site, and queues nothing',
    ),
    calls: 2,
  },
  {
    path: 'api/feedback',
    v2: true,
    identity: 'signed-in person (per-person daily limit)',
    gate: 'own_rows',
    detail: 'Stores a feedback message under the caller’s own address; reads nothing back.',
    check: at('app/api/feedback/route.ts', 'getUser'),
    proof: by(
      'app/api/feedback/route.test.ts',
      'stores the message under the session’s own address and names only the row in the event',
    ),
    calls: 1,
  },
  {
    path: 'api/me',
    v2: true,
    identity: 'signed-in person',
    gate: 'own_rows',
    detail: 'Sets the theme on the caller’s own active seats, keyed by their user id.',
    check: at('app/api/me/route.ts', 'getUser'),
    proof: by(
      'app/api/me/route.test.ts',
      'sets the theme on the caller’s own active seats, keyed by their user id only',
    ),
    calls: 1,
  },
  {
    path: 'api/me/shell',
    v2: true,
    identity: 'signed-in person',
    gate: 'own_rows',
    detail: 'The account frame the error page draws: the caller’s own account, seat and switcher.',
    check: at('app/api/me/shell/route.ts', 'getUser'),
    proof: by(
      'app/api/me/shell/route.test.ts',
      'gives each person their own account’s frame and no account they hold no seat on',
    ),
  },
  // v2: checks
  {
    path: 'api/checks',
    v2: true,
    identity:
      'anyone (Turnstile, per-IP, per-domain and global limits); a signed-in seat, in the account its switcher names',
    gate: 'public',
    detail:
      'Starts a check of a public site; returns only the new check’s id. For a person acting in an account it adds the site through `add_site` (after `seat_may(add_site)` and an unscoped seat) or re-checks a site the seat covers, with the service role, from our own pages only. The cross-account refusals are proved in `apps/web/app/api/checks/route.account.test.ts` (“somebody else’s data (J4)” and “a person with two accounts”).',
    proof: by(
      'app/api/checks/route.test.ts',
      '200 {checkId}, not to be stored, with one site, one check and one event',
    ),
  },
  {
    path: 'api/checks/[id]/cancel',
    v2: true,
    identity: 'holder of an unkept check’s id, or a member of the account that keeps it',
    gate: 'capability',
    detail:
      'Cancels a check `readableCheck` lets the caller read: the id for an unkept site, membership for a kept one.',
    check: at('app/api/checks/[id]/cancel/cancel.ts', 'readableCheck'),
    proof: by(
      'app/api/checks/[id]/cancel/cancel.test.ts',
      '404 for a kept check to a visitor and to another account; its member cancels it',
    ),
  },
  {
    path: 'api/checks/[id]/claim',
    v2: true,
    identity: 'signed-in person, into their own default account',
    gate: 'own_rows',
    detail: 'Keeps an unkept check into the caller’s account; another account’s check is a 404.',
    check: at('app/api/checks/[id]/claim/route.ts', 'getUser'),
    proof: by('app/api/checks/[id]/claim/route.test.ts', 'is a 401 without a session'),
  },
  {
    path: 'api/checks/[id]/notify',
    v2: true,
    identity: 'holder of an unkept check’s id, or a member of the account that keeps it',
    gate: 'capability',
    detail: 'Records a notify address for a check `readableCheck` lets the caller read.',
    check: at('app/api/checks/[id]/notify/notify.ts', 'readableCheck'),
    proof: by(
      'app/api/checks/[id]/notify/notify.test.ts',
      '404 for a kept check to a visitor and to another account; its member is served',
    ),
  },
  {
    path: 'api/checks/[id]/stream',
    v2: true,
    identity: 'holder of an unkept check’s id, or a member of the account that keeps it',
    gate: 'capability',
    detail: 'Streams the progress of a check `readableCheck` lets the caller read.',
    check: at('app/api/checks/[id]/stream/serve.ts', 'readableCheck'),
    proof: by(
      'app/api/checks/[id]/stream/serve.test.ts',
      'a kept check: 404 with no event and no evidence read for a visitor and for another account',
    ),
  },
  {
    path: 'api/unsubscribe',
    v2: true,
    identity: 'a mail recipient, by a signed link',
    gate: 'signature',
    detail:
      'Turns off the mail kind the HMAC-signed token names for its seat, or suppresses the address whose hash it names.',
    check: at('app/api/unsubscribe/route.ts', 'verifyUnsubscribeRequest'),
    proof: by(
      'app/api/unsubscribe/route.test.ts',
      'with no EMAIL_LINK_SECRET, verifies nothing and changes nothing',
    ),
    calls: 1,
  },
  {
    path: 'api/webhooks/stripe-account',
    v2: true,
    identity: 'Stripe',
    gate: 'signature',
    detail: 'Applies a v2 billing event after `constructEvent` verifies its signature.',
    check: at('app/api/webhooks/stripe-account/route.ts', 'constructEvent'),
    proof: by(
      'app/api/webhooks/stripe-account/route.test.ts',
      'a signature made with another secret: 400',
    ),
    calls: 1,
  },
  {
    path: 'api/webhooks/worker',
    v2: true,
    identity: 'the crawl worker',
    gate: 'signature',
    detail:
      'Sends the event that wakes a run waiting on a batch, after `verifySignal` passes. Reads and returns no data.',
    check: at('app/api/webhooks/worker/route.ts', 'verifySignal'),
    proof: by(
      'app/api/webhooks/worker/route.test.ts',
      'refuses a signature made for a batch post or a read',
    ),
    calls: 0,
  },
  {
    path: 'api/contact/agency-plus',
    v2: true,
    identity: 'anyone (Turnstile when enforced, per-IP and per-address limits)',
    gate: 'public',
    detail: 'Stores a contact request; reads nothing back.',
    proof: by(
      'app/api/contact/agency-plus/route.test.ts',
      'counts each address in a daily bucket and refuses past it with 429',
    ),
    calls: 1,
  },
  // v1 report pages, by domain ownership
  {
    path: 'api/reports/[slug]/claim',
    v2: false,
    identity: 'signed-in person who verified the report’s domain',
    gate: 'own_rows',
    detail: 'Claims a public report once `isDomainVerifiedForUser` holds for the caller’s user id.',
    check: at('app/api/reports/[slug]/claim/route.ts', 'isDomainVerifiedForUser'),
    proof: by(
      'app/api/reports/[slug]/claim/route.test.ts',
      '403 verification_required when the user has NOT verified the report domain — no write',
    ),
    calls: 1,
  },
  {
    path: 'api/reports/[slug]/logo',
    v2: false,
    identity: 'signed-in Pro person who verified the report’s domain',
    gate: 'own_rows',
    detail: 'Uploads a white-label logo once `isDomainVerifiedForUser` holds.',
    check: at('app/api/reports/[slug]/logo/route.ts', 'isDomainVerifiedForUser'),
    proof: by(
      'app/api/reports/[slug]/logo/route.test.ts',
      '403 when the caller has not verified the report domain — no upload',
    ),
    calls: 1,
  },
  {
    path: 'api/reports/[slug]/mine',
    v2: false,
    identity: 'signed-in person (anonymous: owned false)',
    gate: 'own_rows',
    detail: 'Answers whether the caller owns the report, by `isDomainVerifiedForUser`.',
    check: at('app/api/reports/[slug]/mine/route.ts', 'isDomainVerifiedForUser'),
    proof: by(
      'app/api/reports/[slug]/mine/route.test.ts',
      'signed-in NON-owner → {owned:false} (deny-by-default)',
    ),
    calls: 1,
  },
  {
    path: 'api/reports/[slug]/visibility',
    v2: false,
    identity: 'signed-in person who verified the report’s domain',
    gate: 'own_rows',
    detail: 'Lists or indexes a claimed report once `isDomainVerifiedForUser` holds.',
    check: at('app/api/reports/[slug]/visibility/route.ts', 'isDomainVerifiedForUser'),
    proof: by(
      'app/api/reports/[slug]/visibility/route.test.ts',
      '403 when the caller has not verified the report domain — no write',
    ),
    calls: 1,
  },
  {
    path: 'api/reports/[slug]/white-label',
    v2: false,
    identity: 'signed-in Pro person who verified the report’s domain',
    gate: 'own_rows',
    detail:
      'Sets the white-label fields once `isDomainVerifiedForUser` holds; the logo path is scoped to the slug.',
    check: at('app/api/reports/[slug]/white-label/route.ts', 'isDomainVerifiedForUser'),
    proof: by(
      'app/api/reports/[slug]/white-label/route.test.ts',
      '403 when the caller has not verified the report domain — no write',
    ),
    calls: 1,
  },
  {
    path: 'api/reports/[slug]/share-control',
    v2: true,
    identity: 'signed-in seat covering the link’s site',
    gate: 'seat_may',
    action: 'mint_report',
    detail:
      'S-13: the owner reads or sets a public share link’s expiry and revocation, and records a copy. The link’s site is read with the service role, then the caller’s session must be a member of the site and its seat must pass seat_may(mint_report); another account’s link is the same 404 as a missing one.',
    check: at('app/api/reports/[slug]/share-control/route.ts', 'seat_may'),
    proof: by(
      'app/api/reports/[slug]/share-control/route.test.tsx',
      'a developer whose seat covers the site may not change the link (403); a removed seat learns nothing',
    ),
    calls: 1,
  },
  {
    path: 'api/reports/[slug]/view',
    v2: false,
    identity: 'anyone',
    gate: 'public',
    detail:
      'Counts a view of a live report: a per-IP bucket and an event, nothing read back. The service-role read is the report’s `account_id` by slug, so the event can be marked internal.',
    proof: by(
      'app/api/reports/[slug]/view/route.test.ts',
      'a live v2 report: 204 and one report_viewed {kind: v2}, keyed by the report',
    ),
    calls: 3,
  },
  {
    path: 'api/reports/hide',
    v2: false,
    identity: 'whoever holds the audit id',
    gate: 'capability',
    detail:
      'Hides the public report of the audit the id names; the update is filtered by `audit_id`, which v2 rows do not carry.',
    check: at('app/api/reports/hide/route.ts', 'eq', 'audit_id'),
    proof: by(
      'app/api/reports/hide/route.test.ts',
      '404 when no report exists for that audit (0-row update AND no existing row)',
    ),
    calls: 1,
  },
  // v1 audits
  {
    path: 'api/audits/start',
    v2: false,
    identity: 'anyone (Turnstile, per-IP, per-domain and global limits)',
    gate: 'public',
    detail: 'Starts an audit of a public site; returns the new audit id.',
    proof: by(
      'app/api/audits/start/route.test.ts',
      'a bad/exhausted Turnstile token (IP exhausted) is rejected WITHOUT consuming the domain bucket',
    ),
    calls: 1,
  },
  {
    path: 'api/audits/[id]/cancel',
    v2: false,
    identity: 'the audit’s owner, or the browser whose anonymous session started it',
    gate: 'own_rows',
    detail:
      'Cancels a running audit once `authorizeCancel` matches the owner or the anonymous session.',
    check: at('app/api/audits/[id]/cancel/route.ts', 'authorizeCancel'),
    proof: by(
      'app/api/audits/[id]/cancel/route.test.ts',
      '403 when the caller is neither the owner nor the matching anon-session',
    ),
    calls: 1,
  },
  {
    path: 'api/audits/[id]/export',
    v2: false,
    identity: 'signed-in Pro owner of the audit',
    gate: 'own_rows',
    detail: 'Exports the audit as CSV when `audit.user_id` is the caller’s and the caller is Pro.',
    check: at('app/api/audits/[id]/export/route.ts', 'getUser'),
    proof: by(V1_ROUTES_TEST, 'export: another person’s audit is a 404, and its rows are not read'),
    calls: 1,
  },
  {
    path: 'api/audits/[id]/llms-txt',
    v2: false,
    identity: 'signed-in Pro owner of the audit',
    gate: 'own_rows',
    detail: 'Returns the audit’s llms.txt when it is the caller’s and the caller is Pro.',
    check: at('app/api/audits/[id]/llms-txt/route.ts', 'getUser'),
    proof: by(
      'app/api/audits/[id]/llms-txt/route.test.ts',
      '404 when the audit is not owned by the caller (same as missing — no id enumeration)',
    ),
    calls: 1,
  },
  {
    path: 'api/audits/[id]/notify',
    v2: false,
    identity: 'whoever holds the audit id',
    gate: 'capability',
    detail:
      'Sets the completion-mail address of a running audit, filtered by its id; per-IP and per-address limits.',
    check: at('app/api/audits/[id]/notify/route.ts', 'eq', 'id'),
    proof: by('app/api/audits/[id]/notify/route.test.ts', 'rejects a non-UUID audit id with 400'),
    calls: 1,
  },
  {
    path: 'api/audits/[id]/reaudit',
    v2: false,
    identity: 'signed-in Pro owner of the audit',
    gate: 'own_rows',
    detail: 'Starts a re-audit once `authorizeReaudit` matches the owner.',
    check: at('app/api/audits/[id]/reaudit/route.ts', 'authorizeReaudit'),
    proof: by(
      'app/api/audits/[id]/reaudit/route.test.ts',
      '404 (not 403) when signed in but not the owner — no existence leak',
    ),
    calls: 1,
  },
  {
    path: 'api/audits/[id]/stream',
    v2: false,
    identity: 'whoever holds the audit id; the owner for the gated fields',
    gate: 'capability',
    detail:
      'Streams the audit the id names, within a per-IP limit; the Pro fields go to the signed-in owner alone.',
    check: at('app/api/audits/[id]/stream/route.ts', 'getUser'),
    proof: by(
      'app/api/audits/[id]/stream/stream-conversion.test.ts',
      'SECURITY: a non-owner (different user) never receives the gated cure',
    ),
    calls: 1,
  },
  {
    path: 'api/verify/start',
    v2: false,
    identity: 'signed-in person',
    gate: 'own_rows',
    detail: 'Creates or returns the caller’s verification of a domain, keyed by their user id.',
    check: at('app/api/verify/start/route.ts', 'eq', 'user_id'),
    proof: by(
      V1_ROUTES_TEST,
      'verify/start: reads and writes the verification keyed by the caller’s user id',
    ),
    calls: 1,
  },
  {
    path: 'api/verify/check/[id]',
    v2: false,
    identity: 'signed-in person',
    gate: 'own_rows',
    detail:
      'Checks the caller’s own verification row (filtered by their user id) against DNS or the page.',
    check: at('app/api/verify/check/[id]/route.ts', 'eq', 'user_id'),
    proof: by(
      V1_ROUTES_TEST,
      'verify/check: another person’s verification is a 404, and nothing is fetched',
    ),
    calls: 1,
  },
  {
    path: 'api/billing/status',
    v2: false,
    identity: 'signed-in person',
    gate: 'own_rows',
    detail: 'Answers whether the caller’s own users row is Pro.',
    check: at('app/api/billing/status/route.ts', 'userIsPro'),
    proof: by(
      'app/api/billing/status/route.v1-pin.test.ts',
      '401 {"pro":false} without a session, and nothing read',
    ),
  },
  {
    path: 'billing',
    v2: false,
    identity: 'signed-in person',
    gate: 'own_rows',
    detail: 'Opens the Stripe portal for the customer on the caller’s own users row.',
    check: at('app/billing/route.ts', 'getUser'),
    proof: by(
      V1_ROUTES_TEST,
      'billing: the portal opens for the customer on the caller’s own users row',
    ),
  },
  // staff, auth, forms
  {
    path: 'api/internal/search',
    v2: true,
    identity: OPERATOR,
    gate: 'operator',
    detail:
      'The support console’s search: resolves the query (an address, a host or a check id) to account ids through the service role (`consoleStore`) and records its kind and count, not the query. `requireOperator` runs first; anyone else is a 404.',
    check: at('app/api/internal/search/route.ts', 'requireOperator'),
    proof: by('app/api/internal/search/route.test.ts', 'signed in'),
  },
  {
    path: 'api/internal/checks/[id]/rerun',
    v2: true,
    identity: OPERATOR,
    gate: 'operator',
    detail:
      'Re-runs a failed check through the member re-check’s start path, under the site’s own account’s cap, and records the re-run or its refusal in `operator_actions`. `requireOperator` runs first; anyone else is a 404.',
    check: at('app/api/internal/checks/[id]/rerun/route.ts', 'requireOperator'),
    proof: by('app/api/internal/checks/[id]/rerun/route.test.ts', 'signed in'),
  },
  {
    path: 'api/internal/checks/[id]/replay',
    v2: true,
    identity: OPERATOR,
    gate: 'operator',
    detail:
      'Asks for a check that failed `persist_failed` to be saved from its stored built file (issue #492), a check of a site no account keeps included. Sends the request and logs who asked; writes nothing itself. `requireOperator` runs first; anyone else is a 404.',
    check: at('app/api/internal/checks/[id]/replay/route.ts', 'requireOperator'),
    proof: by('app/api/internal/checks/[id]/replay/route.test.ts', 'signed in'),
  },
  {
    path: 'api/internal/accounts/[id]/sign-in-link',
    v2: true,
    identity: OPERATOR,
    gate: 'operator',
    detail:
      'Re-sends a sign-in link to the address of an active seat on the account, under the magic-link route’s per-address bucket, recorded in `operator_actions` first. `requireOperator` runs first; anyone else is a 404.',
    check: at('app/api/internal/accounts/[id]/sign-in-link/route.ts', 'requireOperator'),
    proof: by('app/api/internal/accounts/[id]/sign-in-link/route.test.ts', 'signed in'),
  },
  {
    path: 'api/admin/takedown/process',
    v2: false,
    identity: 'the operator (Bearer ADMIN_SECRET)',
    gate: 'operator',
    detail: 'Processes takedown requests once `authorized` compares the secret in constant time.',
    check: at('app/api/admin/takedown/process/route.ts', 'authorized'),
    proof: by(
      'app/api/admin/takedown/process/route.test.ts',
      '401 on a wrong token of the SAME length (timing-safe compare rejects it)',
    ),
    calls: 1,
  },
  {
    path: 'api/takedown',
    v2: false,
    identity: 'anyone (Turnstile when sent, per-IP and per-domain limits)',
    gate: 'public',
    detail: 'Stores a takedown request against an existing report; answers no report data.',
    proof: by(
      V1_ROUTES_TEST,
      'takedown: stores a request against the report and answers no report data',
    ),
    calls: 1,
  },
  {
    path: 'api/auth/magic-link',
    v2: false,
    identity: 'anyone (Turnstile, per-IP and per-address limits)',
    gate: 'public',
    detail: 'Sends a sign-in link and sets the browser’s binding cookie; reads no account.',
    proof: by(
      'app/api/auth/magic-link/route.test.ts',
      'does NOT set the cookie for an off-origin / absolute next (no open redirect)',
    ),
  },
  {
    path: 'api/auth/logout',
    v2: false,
    identity: 'the caller’s own browser',
    gate: 'public',
    detail: 'Expires the caller’s own session cookies.',
    proof: by(
      'app/api/auth/logout/route.test.ts',
      'expires every sb-*-auth-token cookie (the real session invalidation) and leaves others alone',
    ),
  },
  {
    path: 'login/verify',
    v2: false,
    identity: 'holder of the sign-in link',
    gate: 'capability',
    detail:
      'Signs in with the one-time token; claims the browser’s anonymous audits only when the binding cookie matches the address.',
    check: at('app/login/verify/route.ts', 'bindingMatches'),
    proof: by(
      'app/login/verify/route.csrf.test.ts',
      "records no device row for the victim's browser and claims none of its audits",
    ),
    calls: 2,
  },
  {
    path: 'api/developers',
    v2: false,
    identity: 'anyone (Turnstile, per-IP limit)',
    gate: 'public',
    detail: 'Stores a waitlist address; reads nothing back.',
    proof: by(
      'app/api/developers/route.test.ts',
      'production: a request WITHOUT a token is rejected and nothing is inserted',
    ),
    calls: 1,
  },
  {
    path: 'api/webhooks/stripe',
    v2: false,
    identity: 'Stripe',
    gate: 'signature',
    detail: 'Applies a v1 billing event after `constructEvent` verifies its signature.',
    check: at('app/api/webhooks/stripe/route.ts', 'constructEvent'),
    proof: by(V1_ROUTES_TEST, 'stripe webhook: a bad signature is 400, and no event is applied'),
    calls: 1,
  },
  {
    path: 'api/webhooks/resend',
    v2: false,
    identity: 'Resend',
    gate: 'signature',
    detail: 'Records bounces and complaints after the svix `verify` of the signature.',
    check: at('app/api/webhooks/resend/route.ts', 'verify'),
    proof: by(
      'app/api/webhooks/resend/route.test.ts',
      'refuses a bad signature and records nothing',
    ),
    calls: 2,
  },
  {
    path: 'api/webhooks/inngest',
    v2: false,
    identity: 'Inngest',
    gate: 'signature',
    detail: 'Runs the background functions; `serve` checks Inngest’s signing key on every call.',
    check: at('app/api/webhooks/inngest/route.ts', 'serve'),
    proof: by(PUBLIC_TEST, 'the Inngest route refuses an unsigned call when a signing key is set'),
  },
  {
    path: 'api/trpc/[trpc]',
    v2: false,
    identity: 'anyone, through their own session',
    gate: 'public',
    detail:
      'Queries only, through the caller’s own client, so row security decides; opens no service-role client.',
    proof: by(
      PUBLIC_TEST,
      'the tRPC route runs no procedure on a POST: the router has no mutation',
    ),
  },
  {
    path: 'api/health',
    v2: false,
    identity: 'nobody',
    gate: 'public',
    detail: 'Liveness: the version and commit, no database or network read.',
    proof: by(
      'app/api/health/route.test.ts',
      'depends on next/server and the health module only, which depends on package.json only, and neither calls fetch (a liveness probe must not reach Supabase or the network)',
    ),
  },
  {
    path: 'ingest/[...path]',
    v2: false,
    identity: 'anyone',
    gate: 'public',
    detail:
      'The PostHog proxy: passes a fixed list of headers, no cookie or referrer, to PostHog’s two hosts. Reads no data.',
    proof: by(
      'app/ingest/[...path]/route.test.ts',
      'a signed-in browser’s cookie and page address do not reach PostHog',
    ),
  },
  {
    path: 'embed/[domain]',
    v2: false,
    identity: 'anyone',
    gate: 'public',
    detail: 'The badge of the domain’s latest visible public report, and a view count.',
    proof: by(PUBLIC_TEST, 'the embed badge of a domain with no visible report shows no grade'),
    calls: 1,
  },
  {
    path: 'og/[card]',
    v2: false,
    identity: 'anyone',
    gate: 'public',
    detail: 'A social card with a fixed title per card key; reads nothing.',
    proof: by('app/og/[card]/route.test.tsx', 'has a card for each of those pages and no other'),
  },
  {
    path: 'llms.txt',
    v2: false,
    identity: 'anyone',
    gate: 'public',
    detail: 'Static text.',
    proof: by(
      '__tests__/llms-txt-route-guard.test.ts',
      'opens with the H1 and carries the four sections in order',
    ),
  },
  {
    path: 'robots.txt',
    v2: false,
    identity: 'anyone',
    gate: 'public',
    detail: 'Static text.',
    proof: by(PUBLIC_TEST, 'robots.txt serves the document lib/robots-txt.ts builds, as text'),
  },
  // Issue #659: outgoing webhooks
  {
    path: 'api/integrations/webhook',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'seat_may',
    action: 'edit_account_alerts',
    detail:
      'Reads, sets, tests and removes the account’s outgoing webhooks after `seat_may(edit_account_alerts)`, on a paid tier; removing one is open on Free too. A site’s own needs `is_member_for_site` as well, and a seat scoped to some sites is refused the account-wide one.',
    check: at('app/api/integrations/webhook/route.ts', 'seat_may'),
    proof: by(
      'app/api/integrations/webhook/route.test.ts',
      'a developer seat is 403 role_refused on every method, and nothing is written',
    ),
    calls: 2,
  },
];

const ENTRIES: readonly Spec[] = [
  // v2: account and settings
  {
    path: 'apps/web/app/(account)/settings/page.tsx',
    v2: true,
    identity: 'signed-in owner or account manager',
    gate: 'member',
    detail:
      'Settings of the viewer account; `member_role` decides the role. A developer reads a page that says the owner or a manager changes them, with no account form (D-03).',
    check: at('lib/v2/account/settings-pages.ts', 'member_role'),
    proof: by(
      SETTINGS_TEST,
      'a developer gets a page that says Settings are not theirs to change, never the 404 (D-03)',
    ),
  },
  {
    path: 'apps/web/app/(account)/settings/integrations/page.tsx',
    v2: true,
    identity: 'signed-in owner or account manager',
    gate: 'member',
    detail:
      'The Slack destination of the viewer account, as its last four characters, and whether the last alert to it failed (`slackFailure`: the URL is read and hashed on the server, never returned); `member_role` decides the role, a developer is a 404. While V2_WEBHOOKS_AND_DEPLOY_HOOKS is on for the reader, the caller’s session also reads the account-wide webhook, for a paid plan and a seat that covers every site, and the deploy hooks of the sites the seat covers: no address, Vault id or token hash.',
    check: at('lib/v2/account/settings-pages.ts', 'member_role'),
    proof: by(SETTINGS_TEST, 'Integrations is a 404 for a developer'),
    calls: 2,
  },
  {
    path: 'apps/web/app/(account)/settings/plan/page.tsx',
    v2: true,
    identity: 'signed-in owner',
    gate: 'member',
    detail: 'Settings › Plan; `member_role` decides, a manager and a developer are a 404.',
    check: at('lib/v2/account/settings-pages.ts', 'member_role'),
    proof: by(SETTINGS_TEST, 'the plan page is a 404 for an account manager and a developer'),
  },
  {
    path: 'apps/web/app/(account)/settings/delete/page.tsx',
    v2: true,
    identity: 'signed-in owner',
    gate: 'member',
    detail: 'Settings › Delete with the erasure plan; `member_role` decides, others are a 404.',
    check: at('lib/v2/account/settings-pages.ts', 'member_role'),
    proof: by(SETTINGS_TEST, 'the delete page is a 404 for an account manager and a developer'),
    calls: 1,
  },
  {
    path: 'apps/web/app/(account)/trial-ended/page.tsx',
    v2: true,
    identity: 'signed-in seat of the account, any role',
    gate: 'member',
    detail:
      'The trial-end page for every role; the card’s last four for the owner alone, “Managed by the account owner” for the rest.',
    check: at('lib/v2/account/settings-pages.ts', 'member_role'),
    proof: by(
      SETTINGS_TEST,
      'offers the owner the checkout, and the manager neither it nor a link to Settings › Plan',
    ),
    // `mintedLinks`, once the seat is established: the reader's own sites' live public reports (F-123);
    // and `packetedFixIds`, which of those sites' fixes have a packet, by id (#567).
    calls: 2,
  },
  {
    path: 'apps/web/app/(account)/account/delete/page.tsx',
    v2: true,
    identity: 'holder of the deletion link (cookie)',
    gate: 'capability',
    detail: 'Reads the deletion link whose token hash the cookie holds.',
    check: at('lib/v2/account/deletion-link.ts', 'hashToken'),
    proof: by(
      DELETION_TEST,
      'reads nothing for a value that is not a token, and passes on no id of the person',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/(account)/account/restore/page.tsx',
    v2: true,
    identity: 'holder of the restore link (cookie)',
    gate: 'capability',
    detail: 'Reads the restore link whose token hash the cookie holds.',
    check: at('lib/v2/account/deletion-link.ts', 'hashToken'),
    proof: by(
      DELETION_TEST,
      'reads nothing for a value that is not a token, and passes on no id of the person',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/(account)/account/email/page.tsx',
    v2: true,
    identity: 'holder of the change link (cookie)',
    gate: 'capability',
    detail: 'Shows the pending change whose token hash the cookie holds.',
    check: at('lib/v2/account/email-change-page.ts', 'hashToken'),
    proof: by(
      'app/(account)/account/email/page.test.tsx',
      'calls an undo token in its cookie unusable',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/(account)/account/email-undo/page.tsx',
    v2: true,
    identity: 'holder of the undo link (cookie)',
    gate: 'capability',
    detail: 'Shows the undo of a change whose token hash the cookie holds, the old address masked.',
    check: at('lib/v2/account/email-change-page.ts', 'hashToken'),
    proof: by(
      'app/(account)/account/email/page.test.tsx',
      'shows the old address masked and a form to the undo route, and no token',
    ),
    calls: 1,
  },
  // CC-41 D1: the signed-in layouts identify the browser with the viewer's own traits.
  ...(
    [
      'app/(account)/layout.tsx',
      'app/agency-trial/layout.tsx',
      'app/agency/layout.tsx',
      'app/alerts/layout.tsx',
      'app/changes/layout.tsx',
      'app/competitors/layout.tsx',
      'app/dashboard/v2/layout.tsx',
      'app/reports/layout.tsx',
      'app/seats/layout.tsx',
      'app/sites/layout.tsx',
      'app/timeline/layout.tsx',
    ] as const
  ).map(
    (layout): Spec => ({
      path: `apps/web/${layout}`,
      v2: true,
      identity: 'signed-in person, in their viewer account',
      gate: 'own_rows',
      detail:
        'Renders IdentifyPersonMount: the viewer’s own user id, account, state and check count, read through `loadViewer` and the session (row security bounds the count to an account they sit on), and whether that account is internal; no email or name.',
      check: at('lib/analytics/person-read.ts', 'loadViewer'),
      proof: by(
        'lib/analytics/person-read.test.ts',
        'reads the user, the account state, internal and the check count; no email or name',
      ),
      calls: 0,
    }),
  ),
  // v2: the account's pages
  {
    path: 'apps/web/app/dashboard/v2/page.tsx',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'member_for_site',
    detail:
      'The account home: the sites the seat’s scope covers, read by `sitesInScope` through the session. Its three service-role clients read the next check time of those sites alone (`readNextChecks`), the signed-in viewer’s own completed v1 audits, keyed by their user id (`readEarlierAudits`), and whether the viewer account has a Slack destination (`account_slack_last4`, of which only set or not reaches the page).',
    check: at('lib/v2/account/dataset.ts', 'sitesInScope'),
    proof: by(
      PAGES_TEST,
      '/dashboard/v2: a developer sees the client their seat covers alone, and a stranger neither',
    ),
    calls: 3,
  },
  {
    path: 'apps/web/app/internal/page.tsx',
    v2: true,
    identity: OPERATOR,
    gate: 'operator',
    detail:
      'The support console’s search page: the accounts its `?accounts=` names (at most 20), each recorded as a `list_accounts` line before it is read through the service role. `requireOperator` runs first; anyone else is a 404.',
    check: at('app/internal/page.tsx', 'requireOperator'),
    proof: by('app/internal/page.test.tsx', 'is a 404 for a caller signed in, before any read'),
  },
  {
    path: 'apps/web/app/internal/accounts/[id]/page.tsx',
    v2: true,
    identity: OPERATOR,
    gate: 'operator',
    detail:
      'One account in the support console, recorded in `operator_actions` before it is read through the service role. `requireOperator` runs first; anyone else is a 404.',
    check: at('app/internal/accounts/[id]/page.tsx', 'requireOperator'),
    proof: by('app/internal/accounts/[id]/page.test.tsx', 'signed in'),
  },
  {
    path: 'apps/web/app/(v2-kept)/v2-kept/audit/[id]/page.tsx',
    v2: true,
    identity: 'holder of the audit id (v1)',
    gate: 'capability',
    detail:
      'v1’s audit page in the v2 shell, with V2_CHECKS_PUBLIC on: the v1 audit the id names, filtered by that id through the service role. Any other id is sent to the v2 overview, which decides for itself.',
    check: at('app/audit/[id]/page.tsx', 'eq', 'id'),
    proof: by(
      KEPT_TEST,
      'the holder of an audit id sees that audit alone; an id that names none is sent to the v2 overview, and nothing is drawn',
    ),
  },
  {
    path: 'apps/web/app/(v2-kept)/v2-kept/login/page.tsx',
    v2: true,
    identity: 'anyone',
    gate: 'public',
    detail:
      'v1’s sign-in form in the v2 shell, with V2_CHECKS_PUBLIC on. It reads only the caller’s own session: a signed-in person is sent to a same-origin `next` (`safeNextPath`) or the dashboard (D-38); anyone else gets the form.',
    proof: by(
      'app/(v2-kept)/v2-kept/login/page.test.tsx',
      'never to another origin: an unsafe next goes to the dashboard',
    ),
  },
  {
    path: 'apps/web/app/(v2-kept)/v2-kept/verify/[id]/page.tsx',
    v2: true,
    identity: 'signed-in person',
    gate: 'own_rows',
    detail:
      'v1’s verification page in the v2 shell, with V2_CHECKS_PUBLIC on: the caller’s own verification row, filtered by their user id. Another person is a 404; signed out is sent to sign in.',
    check: at('app/verify/[id]/page.tsx', 'eq', 'user_id'),
    proof: by(
      KEPT_TEST,
      'the owner sees their verification; another signed-in person is a 404; signed out is sent to sign in',
    ),
  },
  {
    path: 'apps/web/app/alerts/(list)/page.tsx',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'member_for_site',
    detail:
      'Alerts of the sites the seat covers; the Slack destination only as a boolean, and the last alert to it as a failure code (`slackFailure`: the URL is read and hashed on the server, never returned). With V2_MONITORING_UI and the incident switches on for the caller (issue #740), the stored incidents of those sites and their messages, and the sent log of the messages stored for those sites (issue #747), its addresses masked on the server, and the stored alert rules with the seats they reach on those sites (issue #757), every address masked, and with V2_WEBHOOKS_AND_DEPLOY_HOOKS on for the caller the host of the webhook each site’s alert goes to, an account-wide one unnamed for a seat scoped to some sites, read through the session; the service role is asked for the switches’ preview seat alone.',
    check: at('lib/v2/account/dataset.ts', 'sitesInScope'),
    proof: by(
      PAGES_TEST,
      '/alerts: a developer sees the client their seat covers alone, and a stranger neither',
    ),
    calls: 4,
  },
  {
    path: 'apps/web/app/alerts/[id]/page.tsx',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'member_for_site',
    detail:
      'One incident, a 404 with V2_MONITORING_UI off. With the incident switches on for the caller (issue #717) it is the stored one: `readIncidentForPage` asks `is_member_for_site` through the session, and an incident outside the caller’s seats is a 404. One of another account they hold a seat on is not drawn: they are sent to `/alerts/[id]/workspace` to act in that account first (issue #803). Otherwise it is sample data (issue #646), the same for everyone, and only the page’s shell reads the account.',
    check: at('lib/v2/monitor/incident-state.ts', 'is_member_for_site'),
    proof: by(
      STORED_INCIDENT_TEST,
      'an incident that is not the caller’s to open is a 404 in the layout and in the page',
    ),
  },
  {
    path: 'apps/web/app/alerts/[id]/layout.tsx',
    v2: true,
    identity: 'signed-in seat covering the incident’s site, whichever account it acts in',
    gate: 'member_for_site',
    detail:
      'The incident page’s refusal (issue #717), from the page’s own read. An incident of another account the caller holds a seat on is let through to the page, which sends them to switch (issue #803). It reads nothing with either incident switch off.',
    check: at('lib/v2/monitor/incident-state.ts', 'is_member_for_site'),
    proof: by(
      STORED_INCIDENT_TEST,
      'an incident that is not the caller’s to open is a 404 in the layout and in the page',
    ),
  },
  {
    path: 'apps/web/app/changes/page.tsx',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'member_for_site',
    detail: 'Changes on the sites the seat covers.',
    check: at('lib/v2/account/dataset.ts', 'sitesInScope'),
    proof: by(
      PAGES_TEST,
      '/changes: a developer sees the client their seat covers alone, and a stranger neither',
    ),
  },
  {
    path: 'apps/web/app/timeline/page.tsx',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'member_for_site',
    detail:
      'One site’s changes, looks, messages and open incidents, read with the caller’s own session; a site that is not a live one of the viewer’s account is a 404 and nothing of it is read.',
    check: at('lib/v2/account/timeline-read.ts', 'readSites'),
    proof: by(
      'app/timeline/page.test.tsx',
      'is a 404 for a site of another account, a removed one and a malformed id, and reads no history',
    ),
  },
  {
    path: 'apps/web/app/timeline/watched-pages/page.tsx',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'member_for_site',
    detail:
      'One site’s watched pages, read with the caller’s own session; a site that is not a live one of the viewer’s account is a 404 and none of its pages is read.',
    check: at('lib/v2/account/timeline-read.ts', 'readSites'),
    proof: by(
      'app/timeline/watched-pages/page.test.tsx',
      'is a 404 for a site of another account, a removed one and a malformed id, and reads no pages',
    ),
  },
  {
    path: 'apps/web/app/competitors/page.tsx',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'member_for_site',
    detail:
      'The sites the seat covers, the competitors named for each and the comparisons stored on their checks (issue #500). It starts no crawl.',
    check: at('lib/v2/account/dataset.ts', 'sitesInScope'),
    proof: by(
      'app/competitors/page.test.tsx',
      'renders the reader’s sites and their competitors, and redirects to no Signals page',
    ),
  },
  {
    path: 'apps/web/app/seats/page.tsx',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'member_for_site',
    detail: 'The account’s people and the role table; the invite form by role.',
    check: at('lib/v2/account/dataset.ts', 'sitesInScope'),
    proof: by(
      PAGES_TEST,
      '/seats: a developer sees the client their seat covers alone, and a stranger neither',
    ),
  },
  {
    path: 'apps/web/app/sites/[id]/page.tsx',
    v2: true,
    identity: 'signed-in seat covering the site',
    gate: 'member_for_site',
    detail:
      'The site page: `siteOfCaller` reads the site through the session, so a site outside the seat’s scope is a 404.',
    check: at('app/sites/[id]/page.tsx', 'siteOfCaller'),
    proof: by(
      'app/sites/[id]/page.test.tsx',
      'another account’s site, a removed site, a missing site and a malformed id are each a 404',
    ),
    // The third, `siteLinkGate`: whether a new public link may be offered, once the site is the caller's (F-123).
    // The fourth, `readFullRenderControl`: the site's account's full-render count, once the site is the caller's (row 17).
    calls: 4,
  },
  {
    path: 'apps/web/app/sites/[id]/layout.tsx',
    v2: true,
    identity: 'signed-in seat covering the site',
    gate: 'member_for_site',
    detail:
      'The site page’s refusal, above its loading boundary: `siteOfCaller` reads the site through the session, so a site outside the seat’s scope is a 404 before anything is streamed.',
    check: at('app/sites/[id]/layout.tsx', 'siteOfCaller'),
    proof: by(
      'app/sites/[id]/layout.test.tsx',
      'is a 404 for a site the caller’s seat does not cover, read as the caller',
    ),
    calls: 0,
  },
  {
    path: 'apps/web/app/agency/(list)/page.tsx',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'member_for_site',
    detail: 'The agency matrix of the clients the seat covers.',
    check: at('lib/v2/account/dataset.ts', 'sitesInScope'),
    proof: by(
      'app/agency/(list)/page.test.tsx',
      'a developer whose seat covers one client sees that client alone, and no form to add one',
    ),
  },
  {
    path: 'apps/web/app/agency/clients/[siteId]/page.tsx',
    v2: true,
    identity: 'signed-in seat covering the client site',
    gate: 'member_for_site',
    detail:
      'One client: `openClient` reads it through the session first (`siteOfCaller`); outside the scope it is a 404.',
    check: at('lib/v2/agency/client-page.ts', 'siteOfCaller'),
    proof: by(
      'app/agency/clients/[siteId]/page.test.tsx',
      'a client the developer’s seat does not cover is a 404, as a site that does not exist is',
    ),
    calls: 0,
  },
  {
    path: 'apps/web/app/agency/clients/[siteId]/layout.tsx',
    v2: true,
    identity: 'signed-in seat covering the client site',
    gate: 'member_for_site',
    detail:
      'The refusal of a client’s two pages, above their loading boundary (issue #733), from the pages’ own read: a client outside the seat’s scope is a 404 before anything is streamed.',
    check: at('lib/v2/agency/client-page.ts', 'siteOfCaller'),
    proof: by(
      'app/agency/clients/[siteId]/layout.test.tsx',
      'a client that is not the caller’s to open is the same 404 as one that does not exist',
    ),
  },
  {
    path: 'apps/web/app/agency/clients/[siteId]/before-after/page.tsx',
    v2: true,
    identity: 'signed-in seat covering the client site',
    gate: 'member_for_site',
    detail:
      'One client’s first and latest checks compared (issue #541): `openClient` reads the site through the session first (`siteOfCaller`); outside the scope it is a 404.',
    check: at('lib/v2/agency/client-page.ts', 'siteOfCaller'),
    proof: by(
      'app/agency/clients/[siteId]/before-after/page.test.tsx',
      'a client the caller’s seat does not cover is a 404, refused at the first read',
    ),
    calls: 0,
  },
  {
    path: 'apps/web/app/agency/reports/page.tsx',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'member_for_site',
    detail: 'Report schedules of the clients the seat covers.',
    check: at('lib/v2/account/dataset.ts', 'sitesInScope'),
    proof: by(
      'app/agency/reports/page.test.tsx',
      'a developer whose seat covers one client sees that client alone, and no form',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/reports/(list)/page.tsx',
    v2: true,
    identity: 'signed-in seat, in its viewer account',
    gate: 'member_for_site',
    detail:
      'Report files of the sites the seat covers, and with V2_PROOF_REPORTS_V1 on, the proof reports of the same sites, whose looks, incidents and watched pages are read through the session.',
    check: at('lib/v2/account/settings-dataset.ts', 'sitesInScope'),
    proof: by(
      'app/reports/(list)/page.test.tsx',
      'a developer whose seat covers one client lists that client’s reports, with no share form',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/reports/[id]/page.tsx',
    v2: true,
    identity: 'signed-in seat covering the report’s site',
    gate: 'member_for_site',
    detail:
      'One report file: read through the session under `reports_member_read`, then `memberProof`. With V2_PROOF_REPORTS_V1 on, also one month’s proof report of a site among those the session reads (`sitesInScope`), a 404 for any other (app/reports/proof-reports.test.tsx).',
    check: at('lib/v2/reports/report-page.ts', 'memberProof'),
    proof: by(
      'app/s/view/[reportId]/page.test.tsx',
      'is a 404 for a seat that does not cover the report’s site and for a stranger, and reads no file',
    ),
  },
  {
    path: 'apps/web/app/reports/[id]/layout.tsx',
    v2: true,
    identity: 'signed-in seat covering the report’s site',
    gate: 'member_for_site',
    detail:
      'The report page’s refusal, above its loading boundary (issue #733), from the page’s own read: a report outside the seat’s scope is a 404 before anything is streamed. With V2_PROOF_REPORTS_V1 on, a month’s proof report outside the sites the session reads (`openProofReport`) is refused the same way.',
    check: at('lib/v2/reports/report-page.ts', 'memberProof'),
    proof: by(
      'app/reports/[id]/layout.test.tsx',
      'a report that is not the caller’s to open is the same 404 as one that does not exist',
    ),
  },
  {
    path: 'apps/web/app/s/view/[reportId]/page.tsx',
    v2: true,
    identity: 'holder of the share link (cookie)',
    gate: 'capability',
    detail: 'A shared report whose link hash the cookie holds, for that report alone.',
    check: at('app/s/view/[reportId]/page.tsx', 'isShareToken'),
    proof: by(
      'app/s/view/[reportId]/page.test.tsx',
      'is a 404 for another report’s link, though that link opens its own',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/s/confirm/page.tsx',
    v2: true,
    identity: 'the report’s recipient (cookie)',
    gate: 'capability',
    detail: 'The confirmation page for the token hash the cookie holds.',
    check: at('lib/v2/agency/schedules-store.ts', 'hashToken'),
    proof: by(
      S_PAGES_TEST,
      'says the link cannot be used for no cookie, a value that is not a token, a token in the address, and a pause link’s token',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/s/decline/page.tsx',
    v2: true,
    identity: 'the report’s recipient (cookie)',
    gate: 'capability',
    detail: 'The refusal page for the token hash the cookie holds.',
    check: at('lib/v2/agency/schedules-store.ts', 'hashToken'),
    proof: by(
      S_PAGES_TEST,
      'says the link cannot be used for no cookie and a value that is not a token',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/s/pause/page.tsx',
    v2: true,
    identity: 'the report’s recipient (cookie)',
    gate: 'capability',
    detail: 'The pause page for the pause-token hash the cookie holds.',
    check: at('lib/v2/agency/schedules-store.ts', 'hashToken'),
    proof: by(
      S_PAGES_TEST,
      'says the pause link cannot be used for no cookie, a value that is not a token, and a confirmation link’s token',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/invite/page.tsx',
    v2: true,
    identity: 'holder of the invitation (cookie), signed in or not',
    gate: 'capability',
    detail:
      'The invitation whose token hash the cookie holds; `read_seat_invite` returns no address.',
    check: at('lib/v2/agency/seats-store.ts', 'hashToken'),
    proof: by(
      'app/invite/page.test.tsx',
      'reads the token from the cookie alone: one in the address opens nothing',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/agency-trial/page.tsx',
    v2: true,
    identity: 'signed-in person',
    gate: 'member',
    detail:
      'The Agency-trial offer; billing is offered only on the Agency accounts `agencyStanding` finds the caller owns, from their own seats read through the session.',
    check: at('app/agency-trial/page.tsx', 'agencyStanding'),
    proof: by(
      PAGES_TEST,
      'the owner is offered the account’s billing; a manager, the developers and a stranger are not',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/v2-pricing/page.tsx',
    v2: true,
    identity: 'anyone; a signed-in seat sees its own account’s plan',
    gate: 'member',
    detail: 'The plans, with the viewer account’s current plan read through `readViewer`.',
    check: at('lib/v2/account/viewer.ts', 'readViewer'),
    proof: by(
      'app/v2-pricing/page.test.tsx',
      'renders the plans for the viewer it reads, on the asked interval',
    ),
  },
  {
    path: 'apps/web/app/v2-report/[slug]/page.tsx',
    v2: true,
    identity: 'anyone',
    gate: 'public',
    detail: 'A minted public v2 report: the snapshot taken at mint, nothing private.',
    proof: by(
      'app/v2-report/[slug]/page.test.tsx',
      'a hidden or taken-down v2 report shows the neutral page',
    ),
    calls: 2,
  },
  ...(
    [
      'access',
      'changes',
      'content',
      'fix/[fixId]',
      'links',
      'map',
      'nojs',
      'overview',
      'signals',
      'structure',
    ] as const
  ).map(
    (tab): Spec => ({
      path: `apps/web/app/audit/[id]/${tab}/page.tsx`,
      v2: true,
      identity: 'holder of an unkept check’s id, or a member of the account that keeps it',
      gate: 'capability',
      detail:
        'A result tab: `ReadyPage` reads the check through `readAudit` → `loadCheckFor`, which asks `readableCheck` first.',
      check: at('lib/v2/pipeline/load-for.ts', 'readableCheck'),
      proof: by(
        '__tests__/security/audit-read-by-role.test.ts',
        'a visitor holding the id, another account’s member, a removed seat and a developer on the other client read nothing',
      ),
    }),
  ),
  // v1 and public pages
  {
    path: 'apps/web/app/audit/[id]/page.tsx',
    v2: false,
    identity: 'holder of the audit id (v1), or of the check id (v2)',
    gate: 'capability',
    detail: 'The audit or check the id names, by `isReadableAudit`.',
    check: at('app/audit/[id]/page.tsx', 'isReadableAudit'),
    proof: by(
      'app/audit/[id]/audit-routes.test.tsx',
      '/audit/[id] is a plain 404 for an id no v1 audit has, with no redirect',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/dashboard/page.tsx',
    v2: false,
    identity: 'signed-in person',
    gate: 'own_rows',
    detail: 'The caller’s own audits and report settings, keyed by their user id.',
    check: at('app/dashboard/page.tsx', 'getUser'),
    proof: by(
      V1_ROUTES_TEST,
      'dashboard: reads the sites and report settings of the signed-in user alone',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/compare/[a]/[b]/page.tsx',
    v2: false,
    identity: 'holder of both audit ids',
    gate: 'capability',
    detail: 'Two audits by their ids, which must be UUIDs; only their domains are shown.',
    check: at('app/compare/[a]/[b]/page.tsx', 'isUuid'),
    proof: by(V1_ROUTES_TEST, 'compare: an id that is not a UUID is a 404 before any read'),
    calls: 1,
  },
  {
    path: 'apps/web/app/verify/[id]/page.tsx',
    v2: false,
    identity: 'signed-in person',
    gate: 'own_rows',
    detail: 'The caller’s own verification row, filtered by their user id.',
    check: at('app/verify/[id]/page.tsx', 'eq', 'user_id'),
    proof: by(V1_ROUTES_TEST, 'verify page: another person’s verification is a 404'),
  },
  {
    path: 'apps/web/app/r/[slug]/page.tsx',
    v2: false,
    identity: 'anyone',
    gate: 'public',
    detail: 'A public v1 report; hidden, taken-down and v2 rows are a 404.',
    proof: by(
      'app/r/[slug]/page.v2-row.test.tsx',
      'answers 404 rather than rendering ReportBody over a v2 snapshot',
    ),
  },
  {
    path: 'apps/web/app/r/[slug]/opengraph-image.tsx',
    v2: false,
    identity: 'anyone',
    gate: 'public',
    detail: 'The public report’s card; a hidden or taken-down report gets the placeholder.',
    proof: by('app/r/[slug]/opengraph-image.test.tsx', 'a hidden v2 report is the placeholder'),
    calls: 1,
  },
  {
    path: 'apps/web/app/sitemap.ts',
    v2: false,
    identity: 'anyone',
    gate: 'public',
    detail: 'Public URLs and the claimed, indexable reports.',
    proof: by(
      '__tests__/sitemap-report-urls.test.ts',
      'includes NO /r/ URL when there are no indexable reports (unclaimed mints never leak in)',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/top/[platform]/page.tsx',
    v2: false,
    identity: 'anyone',
    gate: 'public',
    detail: 'The leaderboard of visible, claimed reports.',
    proof: by(
      '__tests__/leaderboard-noindex-metadata.test.ts',
      'noindex + no description when the board is empty',
    ),
    calls: 2,
  },
];

const PIPELINE_FUNCTIONS = 'apps/web/lib/v2/pipeline/functions.ts';
const OPS_FUNCTIONS = 'apps/web/lib/v2/ops/functions.ts';
const callerProof: Proof = {
  ...repo(`apps/web/${MATRIX_TEST}`, CALLERS_ARE_ROWS),
  via: 'caller-check',
};

const LIBS: readonly Spec[] = [
  // v2
  {
    path: 'apps/web/lib/v2/account/viewer.ts',
    v2: true,
    identity: 'the signed-in person',
    gate: 'member',
    detail:
      'The viewer: the account the switcher names only where the caller holds an active seat; the service role reads their own default.',
    check: at('lib/v2/account/viewer.ts', 'readViewer'),
    proof: by(
      PAGES_TEST,
      '/dashboard/v2: a developer sees the client their seat covers alone, and a stranger neither',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/lib/v2/account/session-theme.ts',
    v2: true,
    identity: 'the signed-in person',
    gate: 'own_rows',
    detail:
      'The page theme: the caller’s own seats through their own client; the service role reads only their own `users.default_account_id`, to land on the seat the dashboard lands on (`pickSeat`).',
    check: at('lib/v2/account/session-theme.ts', 'sessionUser'),
    proof: by(
      'lib/v2/account/session-theme.test.tsx',
      'with no account chosen and seats on different themes, gives the landing seat’s, as the dashboard does',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/lib/v2/account/pages.ts',
    v2: true,
    identity: 'a seat of the account its caller proved',
    gate: 'member_for_site',
    detail:
      'The account pages’ dataset: sites by `sitesInScope`; the card’s last four read with the service role after `member_role`, for the owner alone.',
    check: at('lib/v2/account/dataset.ts', 'sitesInScope'),
    proof: by(
      '__tests__/v2-031-scope.test.ts',
      'the developer’s dataset holds no string of site2 at any depth, and names site1',
    ),
    // The dataset, by `readAccount` and by `startAccount`, which hands the same reads over while they
    // run (#773); `withSitePackets`: the packets of fixes that dataset already holds (#567);
    // `sitePacketed`: which of those fixes have one, by id (#683); and `withComparedFixes`: the
    // verified fixes of a site that dataset holds, and its counts (#541), with one page of that site's
    // open fixes for the page's filter (S-653).
    calls: 5,
  },
  {
    path: 'apps/web/lib/v2/monitor/incident-page.ts',
    v2: true,
    identity: 'signed-in seat covering the incident’s site, whichever account it acts in',
    gate: 'member_for_site',
    detail:
      'The one read of the incident page (issue #717) and of the route that switches to its account (issue #803): the site by `is_member_for_site` and the incident through the session; the service role then reads the switches’ preview seat and the incident’s events. For an incident of an account other than the one acted in, it names the account to switch to. It writes nothing.',
    check: at('lib/v2/monitor/incident-state.ts', 'is_member_for_site'),
    proof: by(
      STORED_INCIDENT_TEST,
      'an incident that is not the caller’s to open is a 404 in the layout and in the page',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/lib/v2/reports/report-page.ts',
    v2: true,
    identity: 'signed-in seat covering the report’s site',
    gate: 'member_for_site',
    detail:
      'The report page’s one read (issue #733): the report through the session under `reports_member_read` (`memberProof`); the service role then reads that report’s stored object. With V2_PROOF_REPORTS_V1 on, `openProofReport` reads one month’s proof report of a site among those the session reads, through `readSettingsPage` (`sitesInScope`). It writes nothing.',
    check: at('lib/v2/reports/report-page.ts', 'memberProof'),
    proof: by(
      'app/reports/[id]/layout.test.tsx',
      'a report that is not the caller’s to open is the same 404 as one that does not exist',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/lib/v2/account/settings-pages.ts',
    v2: true,
    identity: 'a seat of the viewer account',
    gate: 'member',
    detail:
      'The settings pages’ dataset by `member_role`; the card’s last four read with the service role after `member_role`, for the owner alone.',
    check: at('lib/v2/account/settings-pages.ts', 'member_role'),
    proof: by(
      SETTINGS_TEST,
      'a developer gets a page that says Settings are not theirs to change, never the 404 (D-03)',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/lib/v2/account/deletion-ports.ts',
    v2: true,
    identity: 'its callers',
    gate: 'caller',
    detail:
      'The deletion and erasure ports over the service role; each caller has proved the token or the account first.',
    callers: [
      'apps/web/app/(account)/account/delete/page.tsx',
      'apps/web/app/(account)/account/restore/page.tsx',
      'apps/web/app/api/account/delete/confirm/route.ts',
      'apps/web/app/api/account/restore/route.ts',
      'apps/web/app/api/account/route.ts',
      PIPELINE_FUNCTIONS,
    ],
    proof: callerProof,
    calls: 1,
  },
  {
    path: 'apps/web/lib/v2/pipeline/public-deps.ts',
    v2: true,
    identity: 'its callers',
    gate: 'caller',
    detail:
      'The check readers over the service role; `readableCheck` in each caller decides what is read.',
    callers: [
      'apps/web/app/api/checks/[id]/_lib/deps.ts',
      'apps/web/app/audit/[id]/_lib/access.ts',
    ],
    proof: by(
      'lib/v2/pipeline/public-deps.test.ts',
      'refuses a user id other than the session’s own without asking the database',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/app/audit/[id]/_lib/report-viewed.ts',
    v2: true,
    identity: 'its caller',
    gate: 'caller',
    detail:
      'S-12: reads the check’s site and that site’s account with the service role, only so the audit result’s `report_viewed` can name the keeping account for the internal mark. The account id is not returned to the page. Its caller is the overview, which has already passed `readableCheck`.',
    callers: ['apps/web/app/audit/[id]/overview/page.tsx'],
    proof: callerProof,
    calls: 1,
  },
  {
    path: 'apps/web/app/audit/[id]/_lib/ReadyPage.tsx',
    v2: true,
    identity: 'a member of the account that keeps the check',
    gate: 'member',
    detail:
      'The Without-JS page’s full-render control (row 17) and the Fix page’s Free developer-ticket count (S-10): read with the service role only for a kept check, after `readableCheck` has found its reader a member of the keeping account; an unkept check reads nothing.',
    check: at('lib/v2/pipeline/load-for.ts', 'readableCheck'),
    proof: by(
      'app/audit/[id]/_lib/full-render-read.test.ts',
      'an unkept check opens no service-role client and shows no control',
    ),
    calls: 2,
  },
  {
    path: 'apps/web/app/api/checks/[id]/_lib/deps.ts',
    v2: true,
    identity: 'its callers',
    gate: 'caller',
    detail: 'The check routes’ dependencies; each route runs `readableCheck` before it acts.',
    callers: [
      'apps/web/app/api/checks/[id]/cancel/route.ts',
      'apps/web/app/api/checks/[id]/notify/route.ts',
      'apps/web/app/api/checks/[id]/stream/route.ts',
    ],
    proof: callerProof,
    calls: 1,
  },
  {
    path: 'apps/web/app/api/checks/_lib/start-account-deps.ts',
    v2: true,
    identity: 'its caller',
    gate: 'caller',
    detail:
      'The signed-in start’s dependencies: `add_site` and `request_capped_check` with the service role, for the account the viewer acts in; every read is the caller’s own session.',
    callers: ['apps/web/app/api/checks/route.ts'],
    publicCallers:
      'its one caller, POST /api/checks, calls it only for a viewer acting in an account, after the session read; the account is the viewer’s own',
    proof: callerProof,
    calls: 1,
  },
  {
    path: 'apps/web/app/api/checks/_lib/start-deps.ts',
    v2: true,
    identity: 'its caller',
    gate: 'caller',
    detail: 'The check start’s dependencies: creates the site and check rows of a public check.',
    callers: ['apps/web/app/api/checks/route.ts'],
    publicCallers:
      'its one caller, POST /api/checks, starts a check for anyone; it writes a new site and check, and reads no existing row a person owns',
    proof: callerProof,
    calls: 1,
  },
  {
    path: 'apps/web/lib/v2/pricing/read.ts',
    v2: true,
    identity: 'its callers',
    gate: 'caller',
    detail: 'The pricing view’s read of the viewer account’s plan and Stripe customer.',
    callers: [
      'apps/web/app/agency-trial/page.tsx',
      'apps/web/app/api/agency-trial/route.ts',
      'apps/web/app/v2-pricing/page.tsx',
    ],
    proof: by('lib/v2/pricing/read.db.test.ts', 'another person’s cancelled trial is not read'),
    calls: 1,
  },
  {
    path: 'apps/web/lib/auth/door-deps.ts',
    v2: true,
    identity: 'its callers',
    gate: 'caller',
    detail: 'The sign-in door’s keep and claim stores over the service role.',
    callers: ['apps/web/app/api/checks/[id]/claim/route.ts', 'apps/web/app/login/verify/route.ts'],
    proof: callerProof,
    calls: 1,
  },
  {
    path: PIPELINE_FUNCTIONS,
    v2: true,
    identity: 'Inngest',
    gate: 'caller',
    detail:
      'The background functions, served by the Inngest route, which verifies Inngest’s signature.',
    callers: ['apps/web/app/api/webhooks/inngest/route.ts'],
    proof: callerProof,
    calls: 1,
  },
  ...(
    [
      ['apps/web/lib/v2/agency/schedules-wiring.ts', 'The report-schedule functions’ store.', 1],
      ['apps/web/lib/v2/competitors/functions.ts', 'The competitor audits’ store and requests.', 1],
      [
        'apps/web/lib/v2/monitor/sentinel-functions.ts',
        'The daily sentinel’s store and requests.',
        1,
      ],
      ['apps/web/lib/v2/monitor/schedule.ts', 'The scheduled re-check claims.', 1],
      ['apps/web/lib/billing/inngest-functions.ts', 'The billing functions’ stores.', 1],
    ] as const
  ).map(
    ([path, detail, calls]): Spec => ({
      path,
      v2: true,
      identity: 'Inngest',
      gate: 'caller',
      detail: `${detail} Registered by the pipeline functions, served by the signed Inngest route.`,
      callers: [PIPELINE_FUNCTIONS],
      proof: callerProof,
      calls,
    }),
  ),
  {
    path: 'apps/web/lib/v2/monitor/functions.ts',
    v2: true,
    identity: 'Inngest, and the manual-look route’s caller',
    gate: 'caller',
    detail:
      'The alert, summary and look functions’ stores, registered by the pipeline functions and served by the signed Inngest route; and `manualLookDeps`, which the manual-look route calls once its caller’s seat covers the site.',
    callers: ['apps/web/app/api/sites/[id]/manual-look/route.ts', PIPELINE_FUNCTIONS],
    proof: callerProof,
    calls: 1,
  },
  {
    path: 'apps/web/lib/v2/ledger/functions.ts',
    v2: true,
    identity: 'Inngest',
    gate: 'caller',
    detail:
      'The research ledger’s writer and backfill (CC-41 D4): reads an ended check’s row, its site and its draft, and writes the de-identified ledger rows through record_check_ledger. Registered by the pipeline functions, served by the signed Inngest route.',
    callers: [PIPELINE_FUNCTIONS],
    proof: callerProof,
    calls: 1,
  },
  {
    path: 'apps/web/lib/v2/mail/functions.ts',
    v2: true,
    identity: 'Inngest',
    gate: 'caller',
    detail:
      'The mail functions’ stores, and the mail log the support console’s functions share. Registered by the pipeline functions, served by the signed Inngest route.',
    callers: [PIPELINE_FUNCTIONS, OPS_FUNCTIONS],
    proof: callerProof,
    calls: 2,
  },
  {
    path: OPS_FUNCTIONS,
    v2: true,
    identity: 'Inngest',
    gate: 'caller',
    detail:
      'The founder’s notices and the sign-in canary (CC-33): the founder’s stores, and the canary’s `signin_delivery_seen` read, over the service role. Registered by the pipeline functions, served by the signed Inngest route.',
    callers: [PIPELINE_FUNCTIONS],
    proof: callerProof,
    calls: 1,
  },
  {
    path: 'apps/web/lib/v2/ops/internal-marker.ts',
    v2: true,
    identity: 'its callers',
    gate: 'caller',
    detail:
      'Asks `is_internal_subject` whether an analytics event’s account, seat or user is internal, for `captureServerEvent` to mark the event; answers a boolean that no response carries.',
    publicCallers:
      'it answers only whether an event names an internal account, and that answer goes to analytics, never to the caller',
    callers: ['apps/web/lib/analytics-server.ts', 'apps/web/lib/analytics/person-read.ts'],
    proof: callerProof,
    calls: 1,
  },
  {
    path: 'apps/web/lib/billing/reconcile-v2.ts',
    v2: true,
    identity: 'the reconcile cron',
    gate: 'caller',
    detail: 'Reads accounts and the ledger to compare with Stripe; writes nothing.',
    callers: ['apps/web/lib/billing/inngest-functions.ts'],
    proof: by(
      'lib/billing/reconcile-v2.test.ts',
      'refuses to run, before any read, when the key is live and the mode is test',
    ),
    calls: 1,
  },
  // v1 and shared
  {
    path: 'apps/web/lib/rate-limit.ts',
    v2: false,
    identity: 'its callers',
    gate: 'caller',
    detail: 'Counts rate-limit buckets by key; reads and writes no other table.',
    publicCallers: 'it counts requests by a key and reads or writes no person’s data',
    callers: [
      'apps/web/app/api/admin/takedown/process/route.ts',
      'apps/web/app/api/agency-trial/route.ts',
      'apps/web/app/api/agency/brand/route.ts',
      'apps/web/app/api/alert-rules/route.ts',
      'apps/web/app/api/audits/[id]/notify/route.ts',
      'apps/web/app/api/audits/[id]/reaudit/route.ts',
      'apps/web/app/api/audits/[id]/stream/route.ts',
      'apps/web/app/api/audits/start/route.ts',
      'apps/web/app/api/auth/magic-link/route.ts',
      'apps/web/app/api/checks/[id]/_lib/limits.ts',
      'apps/web/app/api/checks/_lib/start-limits.ts',
      'apps/web/app/api/contact/agency-plus/route.ts',
      'apps/web/app/api/developers/route.ts',
      'apps/web/app/api/feedback/route.ts',
      'apps/web/app/api/fixes/[id]/email-developer/route.ts',
      'apps/web/app/api/hooks/deploy/[hook]/route.ts',
      'apps/web/app/api/integrations/webhook/route.ts',
      'apps/web/app/api/internal/accounts/[id]/sign-in-link/route.ts',
      'apps/web/app/api/report-files/[id]/share/route.ts',
      'apps/web/app/api/report-files/confirm/route.ts',
      'apps/web/app/api/report-files/decline/route.ts',
      'apps/web/app/api/report-files/pause/route.ts',
      'apps/web/app/api/report-files/schedules/site/[siteId]/client/route.ts',
      'apps/web/app/api/report-files/schedules/site/[siteId]/confirm/route.ts',
      'apps/web/app/api/report-files/schedules/site/[siteId]/resume/route.ts',
      'apps/web/app/api/report-files/schedules/site/[siteId]/route.ts',
      'apps/web/app/api/reports/[slug]/claim/route.ts',
      'apps/web/app/api/reports/[slug]/logo/route.ts',
      'apps/web/app/api/reports/[slug]/share-control/route.ts',
      'apps/web/app/api/reports/[slug]/view/route.ts',
      'apps/web/app/api/reports/[slug]/visibility/route.ts',
      'apps/web/app/api/reports/[slug]/white-label/route.ts',
      'apps/web/app/api/reports/hide/route.ts',
      'apps/web/app/api/reports/mint/route.ts',
      'apps/web/app/api/reports/route.ts',
      'apps/web/app/api/seats/id/[id]/resend/route.ts',
      'apps/web/app/api/seats/route.ts',
      'apps/web/app/api/sites/[id]/route.ts',
      'apps/web/app/api/sites/[id]/watched-pages/route.ts',
      'apps/web/app/api/takedown/route.ts',
      'apps/web/app/api/verify/check/[id]/route.ts',
      'apps/web/app/api/verify/start/route.ts',
      'apps/web/app/s/[token]/route.ts',
      'apps/web/app/s/decline/[token]/route.ts',
      'apps/web/app/s/pause/[token]/route.ts',
      'apps/web/app/s/view/[reportId]/page.tsx',
      'apps/web/lib/v2/account/deletion-ports.ts',
      'apps/web/lib/v2/account/email-change-ports.ts',
      'apps/web/lib/v2/competitors/functions.ts',
      'apps/web/lib/v2/monitor/look-wiring.ts',
      'apps/web/lib/v2/reports/mint-deps.ts',
    ],
    proof: by(
      'lib/rate-limit.test.ts',
      'fails CLOSED on an RPC error when { failClosed: true } — the global cost ceiling must never uncap',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/lib/reports.ts',
    v2: false,
    identity: 'its callers',
    gate: 'caller',
    detail: 'Reads public reports by slug, without `minted_by`.',
    publicCallers: 'it reads minted public reports, which anyone may read, and never `minted_by`',
    callers: [
      'apps/web/app/api/reports/[slug]/claim/route.ts',
      'apps/web/app/api/reports/[slug]/logo/route.ts',
      'apps/web/app/api/reports/[slug]/mine/route.ts',
      'apps/web/app/api/reports/[slug]/view/route.ts',
      'apps/web/app/api/reports/[slug]/visibility/route.ts',
      'apps/web/app/api/reports/[slug]/white-label/route.ts',
      'apps/web/app/api/reports/hide/route.ts',
      'apps/web/app/r/[slug]/opengraph-image.tsx',
      'apps/web/app/r/[slug]/page.tsx',
      'apps/web/app/v2-report/[slug]/page.tsx',
      'apps/web/lib/takedown.ts',
    ],
    proof: by(
      'lib/reports.test.ts',
      'NEVER selects minted_by in either column set; the extended set carries the render columns',
    ),
    calls: 1,
  },
  {
    path: 'apps/web/lib/supabase/admin.ts',
    v2: false,
    identity: 'its callers',
    gate: 'caller',
    detail: 'The service-role client factory; each file that calls it has its own row here.',
    publicCallers:
      'it is the factory: each importer is a row here that states its own gate, a public one included',
    callers: [
      'apps/web/app/(account)/account/delete/page.tsx',
      'apps/web/app/(account)/account/email-undo/page.tsx',
      'apps/web/app/(account)/account/email/page.tsx',
      'apps/web/app/(account)/account/restore/page.tsx',
      'apps/web/app/(account)/settings/delete/page.tsx',
      'apps/web/app/(account)/settings/integrations/page.tsx',
      'apps/web/app/(account)/trial-ended/page.tsx',
      'apps/web/app/agency-trial/page.tsx',
      'apps/web/app/agency/reports/page.tsx',
      'apps/web/app/alerts/(list)/page.tsx',
      'apps/web/app/api/account/delete/confirm/route.ts',
      'apps/web/app/api/account/email/confirm/route.ts',
      'apps/web/app/api/account/email/route.ts',
      'apps/web/app/api/account/email/undo/route.ts',
      'apps/web/app/api/account/restore/route.ts',
      'apps/web/app/api/account/route.ts',
      'apps/web/app/api/admin/takedown/process/route.ts',
      'apps/web/app/api/agency-trial/route.ts',
      'apps/web/app/api/agency/brand/route.ts',
      'apps/web/app/api/alert-rules/route.ts',
      'apps/web/app/api/audits/[id]/cancel/route.ts',
      'apps/web/app/api/audits/[id]/export/route.ts',
      'apps/web/app/api/audits/[id]/llms-txt/route.ts',
      'apps/web/app/api/audits/[id]/notify/route.ts',
      'apps/web/app/api/audits/[id]/reaudit/route.ts',
      'apps/web/app/api/audits/[id]/stream/route.ts',
      'apps/web/app/api/audits/start/route.ts',
      'apps/web/app/api/billing/cancel/route.ts',
      'apps/web/app/api/billing/checkout/route.ts',
      'apps/web/app/api/billing/portal/route.ts',
      'apps/web/app/api/billing/pro-trial/start/route.ts',
      'apps/web/app/api/billing/seats/route.ts',
      'apps/web/app/api/billing/upgrade/route.ts',
      'apps/web/app/api/checks/[id]/_lib/deps.ts',
      'apps/web/app/api/checks/_lib/start-account-deps.ts',
      'apps/web/app/api/checks/_lib/start-deps.ts',
      'apps/web/app/api/contact/agency-plus/route.ts',
      'apps/web/app/api/developers/route.ts',
      'apps/web/app/api/feedback/route.ts',
      'apps/web/app/api/fixes/[id]/done/route.ts',
      'apps/web/app/api/fixes/[id]/email-developer/route.ts',
      'apps/web/app/api/fixes/[id]/packet/route.ts',
      'apps/web/app/api/fixes/[id]/retest/route.ts',
      'apps/web/app/api/fixes/[id]/state/route.ts',
      'apps/web/app/api/hooks/deploy/[hook]/route.ts',
      'apps/web/app/api/incidents/[id]/state/route.ts',
      'apps/web/app/api/integrations/webhook/route.ts',
      'apps/web/app/api/me/route.ts',
      'apps/web/app/api/report-files/[id]/download/route.ts',
      'apps/web/app/api/report-files/[id]/share/route.ts',
      'apps/web/app/api/report-files/confirm/route.ts',
      'apps/web/app/api/report-files/decline/route.ts',
      'apps/web/app/api/report-files/pause/route.ts',
      'apps/web/app/api/report-files/schedules/site/[siteId]/client/route.ts',
      'apps/web/app/api/report-files/schedules/site/[siteId]/confirm/route.ts',
      'apps/web/app/api/report-files/schedules/site/[siteId]/resume/route.ts',
      'apps/web/app/api/report-files/schedules/site/[siteId]/route.ts',
      'apps/web/app/api/reports/[slug]/claim/route.ts',
      'apps/web/app/api/reports/[slug]/logo/route.ts',
      'apps/web/app/api/reports/[slug]/mine/route.ts',
      'apps/web/app/api/reports/[slug]/share-control/route.ts',
      'apps/web/app/api/reports/[slug]/view/route.ts',
      'apps/web/app/api/reports/[slug]/visibility/route.ts',
      'apps/web/app/api/reports/[slug]/white-label/route.ts',
      'apps/web/app/api/reports/hide/route.ts',
      'apps/web/app/api/reports/mint/route.ts',
      'apps/web/app/api/reports/route.ts',
      'apps/web/app/api/seats/accept/route.ts',
      'apps/web/app/api/seats/id/[id]/resend/route.ts',
      'apps/web/app/api/seats/id/[id]/route.ts',
      'apps/web/app/api/seats/route.ts',
      'apps/web/app/api/sites/[id]/alert-route/route.ts',
      'apps/web/app/api/sites/[id]/alert-rules/route.ts',
      'apps/web/app/api/sites/[id]/checks/route.ts',
      'apps/web/app/api/sites/[id]/deploy-hook/route.ts',
      'apps/web/app/api/sites/[id]/route.ts',
      'apps/web/app/api/sites/[id]/watched-pages/route.ts',
      'apps/web/app/api/sites/route.ts',
      'apps/web/app/api/takedown/route.ts',
      'apps/web/app/api/unsubscribe/route.ts',
      'apps/web/app/api/verify/check/[id]/route.ts',
      'apps/web/app/api/verify/start/route.ts',
      'apps/web/app/api/webhooks/resend/route.ts',
      'apps/web/app/api/webhooks/stripe-account/route.ts',
      'apps/web/app/api/webhooks/stripe/route.ts',
      'apps/web/app/audit/[id]/_lib/ReadyPage.tsx',
      'apps/web/app/audit/[id]/_lib/report-viewed.ts',
      'apps/web/app/audit/[id]/page.tsx',
      'apps/web/app/compare/[a]/[b]/page.tsx',
      'apps/web/app/dashboard/page.tsx',
      'apps/web/app/dashboard/v2/page.tsx',
      'apps/web/app/embed/[domain]/route.ts',
      'apps/web/app/invite/page.tsx',
      'apps/web/app/login/verify/route.ts',
      'apps/web/app/r/[slug]/opengraph-image.tsx',
      'apps/web/app/reports/(list)/page.tsx',
      'apps/web/app/s/[token]/route.ts',
      'apps/web/app/s/confirm/page.tsx',
      'apps/web/app/s/decline/[token]/route.ts',
      'apps/web/app/s/decline/page.tsx',
      'apps/web/app/s/pause/[token]/route.ts',
      'apps/web/app/s/pause/page.tsx',
      'apps/web/app/s/view/[reportId]/page.tsx',
      'apps/web/app/sitemap.ts',
      'apps/web/app/sites/[id]/page.tsx',
      'apps/web/app/top/[platform]/page.tsx',
      'apps/web/app/v2-report/[slug]/page.tsx',
      'apps/web/lib/auth/door-deps.ts',
      'apps/web/lib/billing/reconcile-v2.ts',
      'apps/web/lib/rate-limit.ts',
      'apps/web/lib/reports.ts',
      'apps/web/lib/v2/account/pages.ts',
      'apps/web/lib/v2/account/session-theme.ts',
      'apps/web/lib/v2/account/settings-pages.ts',
      'apps/web/lib/v2/account/viewer.ts',
      'apps/web/lib/v2/monitor/incident-page.ts',
      'apps/web/lib/v2/ops/operator.ts',
      'apps/web/lib/v2/pipeline/fix-verified.ts',
      'apps/web/lib/v2/pipeline/public-deps.ts',
      'apps/web/lib/v2/pricing/read.ts',
      'apps/web/lib/v2/reports/report-page.ts',
    ],
    proof: callerProof,
    calls: 1,
  },
  {
    path: 'inngest/audit.ts',
    v2: false,
    identity: 'Inngest',
    gate: 'caller',
    detail: 'The v1 audit function: crawls and writes the audit its event names.',
    callers: ['apps/web/app/api/webhooks/inngest/route.ts', PIPELINE_FUNCTIONS],
    proof: callerProof,
    calls: 2,
  },
  {
    path: 'inngest/billing.ts',
    v2: false,
    identity: 'Inngest',
    gate: 'caller',
    detail: 'The v1 billing crons: reconcile, TTL cleanup, rate-limit pruning.',
    callers: ['apps/web/lib/billing/inngest-functions.ts', PIPELINE_FUNCTIONS],
    proof: callerProof,
    calls: 4,
  },
  {
    path: 'inngest/supabase.ts',
    v2: false,
    identity: 'Inngest',
    gate: 'caller',
    detail: 'The v1 functions’ service-role client.',
    callers: ['inngest/audit.ts', 'inngest/billing.ts'],
    proof: callerProof,
    calls: 1,
  },
];

function row(kind: AccessRow['kind'], s: Spec, path = s.path): AccessRow {
  const { v2: _v2, calls, ...rest } = s;
  return { kind, ...rest, path, ...(kind === 'service-client' ? { calls } : {}) };
}

const v2First = (specs: readonly Spec[]) => [
  ...specs.filter((s) => s.v2),
  ...specs.filter((s) => !s.v2),
];
const routeFileOf = (route: string) => `apps/web/app/${route}/route.ts`;
const SERVICE: readonly AccessRow[] = v2First([
  ...ROUTES.filter((s) => s.calls).map((s) => ({ ...s, path: routeFileOf(s.path) })),
  ...ENTRIES.filter((s) => s.calls),
  ...LIBS,
]).map((s) => row('service-client', s));

export const ACCESS_ROWS: readonly AccessRow[] = [
  ...v2First(ROUTES).map((s) => row('route', s)),
  ...v2First(ENTRIES).map((s) => row('entry', s)),
  ...SERVICE,
];
