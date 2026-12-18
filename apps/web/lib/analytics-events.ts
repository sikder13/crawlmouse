// The funnel events. Keep this list and the call sites in sync; it also drives the sampling
// allow-list (analytics-sampling.ts) so a funnel event is never dropped by the cost-control sampler.
// Two cohorts: the original launch funnel (kebab-case) and the SPEC 02 conversion-spine funnel
// (snake_case). SPEC 03 fires the snake_case ones via trackRaw() until rebase, then typed track().
export const FUNNEL_EVENTS = [
  // Launch funnel
  'landing-view',
  'audit-submitted',
  'audit-completed',
  'email-captured',
  // A-1 — the snake_case name of `email-captured`. track() sends both for one release (A-12 removes
  // the old one): lib/analytics.ts RENAMED_EVENTS.
  'email_captured',
  'public-share-clicked',
  'csv-download',
  'pro-upgrade',
  // SPEC 02 conversion spine (trustworthy result → wow → gap → free cure → wall → stay)
  'grade_revealed',
  'gap_viewed',
  'free_fix_viewed',
  'action_packet_copied',
  'wall_viewed',
  'upgrade_clicked',
  'checkout_started',
  'reaudit_clicked',
  'delta_viewed',
  // SPEC 04 §13 — viral loop (mint → share → claim → white-label) + attribution. One funnel; snake_case
  // like the SPEC 02 cohort. `share_completed` carries a `channel` prop (richer sibling of the launch
  // `public-share-clicked`); `referral_landing` fires when a `?ref=` landing is captured (K measurement).
  'report_minted',
  'report_claimed',
  'report_hidden',
  'whitelabel_enabled',
  'report_pdf_printed',
  'share_completed',
  'compare_viewed',
  'leaderboard_opt_in',
  'activity_feed_first_event',
  'referral_landing',
  // SPEC 05 — AI/agent-readiness funnel (§14). Fired via the typed track() path only.
  'ai_score_revealed',
  'ai_homepage_view_opened',
  'ai_whataisees_opened',
  'ai_packet_copied',
  'llms_txt_generated',
  'ai_finding_expanded',
  // §10 — the AI section on a shared public report. Distinct from `ai_score_revealed` (the audit page):
  // this one measures the VIRAL surface, where the viewer is usually not the site owner.
  'ai_report_section_viewed',
  // CC-25 — the account door. Fired by the Continue page after the sign-in POST answers, through
  // track(), so a visitor's consent decision applies: `trial_started {kind, variant}` when the first
  // login starts the no-card Pro trial, `site_added {n}` when it attaches the named first site.
  'trial_started',
  'site_added',
  // CC-22b — the public check flow. `check_started` and `check_finished` are sent from the server
  // (app/api/checks/_lib/events.ts); the other four go through track(), so a visitor's consent
  // decision applies.
  'home_viewed',
  'check_started',
  'check_finished',
  'result_viewed',
  'fix_opened',
  'keep_clicked',
  // CC-26b — the signed-in product (ARCH-2 §8), sent from the server (lib/v2/account/events.ts):
  // `fix_marked_done {type}` from mark done, and `fix_closed {type, checksToClose}` when a check
  // verifies a fix. Its re-checks and first checks send CC-22b's `check_started {trigger, check_ref}`.
  'fix_marked_done',
  'fix_closed',
  // CC-27b — the account's identity and exit. Sent from the server (lib/v2/account/account-events.ts),
  // keyed by the person (the purge: by the account; CC-41 D1), with no address: the email change
  // applied, and a deletion requested, confirmed, restored and purged.
  'account_email_changed',
  'account_deletion_requested',
  'account_deletion_confirmed',
  'account_restored',
  'account_purged',
  // CC-31 — the agency's workspace (lib/v2/agency/events.ts), sent from the server and keyed by the
  // person who acted, a link holder's browser or the account (CC-41 D1), with no address and no host. ARCH-2 §8 names `seat_invited`, `report_generated`
  // and `share_link_opened`; the other seven are this step's.
  'seat_invited',
  'seat_accepted',
  'report_generated',
  'report_downloaded',
  'report_shared',
  'share_link_opened',
  'proof_viewed',
  'first_client_added',
  'first_client_report_sent',
  'seats_bought',
  // CC-28 — monitoring. Sent from the server (lib/v2/monitor/functions.ts), keyed by the account's id,
  // with no address or webhook URL: an alert sent on one channel `{channel, changes}`, and a weekly
  // summary sent `{sites, changes}`.
  'alert_sent',
  'summary_sent',
  // CC-28 — sent from the server, with no address: a seat's unsubscribe link used (`unsubscribed
  // {kind}`, app/api/unsubscribe/route.ts). `check_finished` above is also sent once per check by the
  // check.finished listener, with `source: 'pipeline'` (lib/v2/mail/handlers.ts).
  'unsubscribed',
  // CC-29 — the public pages that sell, sent from the server through captureServerEvent and gated by
  // serverCaptureAllowed: `pricing_viewed` at the pricing page's per-request render; `plan_chosen
  // {plan, interval}` from POST /api/agency-trial only, since Free's and Pro's buttons start on pages
  // and routes CC-29 does not change and send none; and `report_viewed {kind}` from the shared
  // report's view beacon (the page is cached). The Agency trial sends CC-25's `trial_started` with
  // `{kind: 'agency', variant: 'card_required', stage: 'checkout_opened'}`; a v2 mint sends SPEC 04's
  // `report_minted` with `{kind: 'v2'}`.
  'pricing_viewed',
  'plan_chosen',
  'report_viewed',
  // CC-41 D3 — payment events, sent from the server by the v2 Stripe webhook (lib/billing/
  // payment-events.ts), keyed by the account owner's users.id with an `account_id` property, with
  // amounts read from the Stripe event: `subscription_started {plan, interval, trial, amount_cents,
  // currency}`, `trial_converted {plan, via}` (`checkout`: a no-card trial's paying checkout;
  // `subscription`: a card trial's subscription turning active), `plan_changed {from, to}`, `subscription_canceled {plan,
  // at_period_end}`, `subscription_uncanceled {plan}` (a scheduled end withdrawn, note 032),
  // `subscription_ended {plan}` and `payment_failed {plan, attempt}`.
  'subscription_started',
  'trial_converted',
  'plan_changed',
  'subscription_canceled',
  'subscription_uncanceled',
  'subscription_ended',
  'payment_failed',
  // CC-41 — the sign-up: `account_created {}`, named by the first login (lib/auth/first-login.ts)
  // and sent by the Continue page through track(), so a visitor's consent decision applies.
  'account_created',
  // CC-41 D8 — a survey trigger only, never counted in a dashboard: the browser's `fix_done_confirmed
  // {type}` once Mark done's answer says the mark stands (components/v2/screens/site/MarkDone.tsx).
  // A mark is counted by the server's `fix_marked_done`.
  'fix_done_confirmed',
  // A-2 — the stranger-to-paid funnel's browser events (docs/analytics/funnel.md). `finding_expanded`,
  // `cta_clicked` and the v2 upgrade clicks are read from the page by components/analytics/
  // dom-events.ts; `fix_copied` is sent beside `action_packet_copied` and `ai_packet_copied` for one
  // release.
  'finding_expanded',
  'upgrade_prompt_shown',
  'cta_clicked',
  'login_link_requested',
  'fix_copied',
  // S-10 — a finding's developer ticket: `ticket_copied {finding_type, surface, plan}` from the
  // browser when it is copied as Markdown, and `ticket_sent {finding_type, plan, tickets_used}` from
  // the server when its email is accepted (lib/v2/account/fixes.ts). Neither carries ticket text,
  // an address or a URL.
  'ticket_copied',
  'ticket_sent',
  // S-13 — share links: `share_viewed` when a non-owner opens one, `share_signup` when an account
  // is created after arriving from one. Both from the server.
  'share_viewed',
  'share_signup',
  // S-14 — a fix's retest: `retest_requested {finding_type, scheduled, plan}` from the server when a
  // retest starts (lib/v2/account/retest.ts), and `fix_verified {finding_type, hours_to_fix, plan}`
  // from the server when a fix re-check confirms the fix (lib/v2/pipeline/fix-verified.ts).
  'retest_requested',
  'fix_verified',
] as const;

export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

/**
 * A-1 — camelCase properties renamed to snake_case. For one release an event carries both names
 * (A-12 removes the old ones); `renamedProperties` adds the new name beside the old.
 */
export const PROPERTY_RENAMES = {
  durationMs: 'duration_ms',
  aiReadability: 'ai_readability',
  coveragePct: 'coverage_pct',
  blockRate: 'block_rate',
  signedIn: 'signed_in',
  returnTo: 'return_to',
  checksToClose: 'checks_to_close',
} as const;

const CHECK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `props` with each PROPERTY_RENAMES name it holds also sent under its snake_case name (a caller's
 * own snake_case value wins). `auditId` is never sent: a check id (a uuid, the capability to read
 * the check) is dropped, and any other value is sent as `audit_ref`.
 */
export function renamedProperties(
  props: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(props)) {
    if (k === 'auditId') continue;
    out[k] = v;
  }
  for (const [from, to] of Object.entries(PROPERTY_RENAMES)) {
    if (Object.hasOwn(props, from) && !Object.hasOwn(props, to)) out[to] = props[from];
  }
  if (Object.hasOwn(props, 'auditId')) {
    const id = props.auditId;
    if (
      !(typeof id === 'string' && CHECK_ID.test(id)) &&
      id != null &&
      !Object.hasOwn(props, 'audit_ref')
    )
      out.audit_ref = id;
  }
  return out;
}
