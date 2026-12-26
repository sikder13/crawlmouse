/**
 * Naming rules (A-1) for every event and property added from here on:
 *
 * - Events are snake_case `object_action`, the action in the past tense (`report_minted`).
 * - Properties are snake_case (`duration_ms`).
 * - Enum values are lowercase strings (`'manual'`, `'agency'`).
 * - Money is an integer number of cents plus a currency (`amount_cents`, `currency`).
 *
 * Older names that break them are being moved: `email-captured` is also sent as `email_captured`,
 * and camelCase properties also under their snake_case names (PROPERTY_RENAMES,
 * lib/analytics-events.ts), for one release. NAMING_RULES below is what docs/analytics/events.md
 * prints.
 *
 * The data dictionary of the PostHog events (CC-41 D6): for each name in FUNNEL_EVENTS, and the
 * server-only OTHER_EVENTS, who sends it, under which distinct id, with which properties, and behind
 * which consent gate. It is read by scripts/ops/posthog/render.ts, which writes
 * docs/analytics/events.md from it, and by the PostHog spec's tests (survey triggers). Nothing in the
 * app reads it at run time.
 *
 * `file` is the file, under apps/web, that writes the event's name at its send (analytics-registry
 * .test.ts checks that it does). An event with no sender is one no source file names; it carries
 * `plannedBy`, the issue or spec that plans its sender.
 */
import type { FunnelEvent } from './analytics-events';

export const NAMING_RULES: readonly string[] = [
  'Events are snake_case `object_action`, the action in the past tense (`report_minted`).',
  'Properties are snake_case (`duration_ms`).',
  "Enum values are lowercase strings (`'manual'`, `'agency'`).",
  'Money is an integer number of cents plus a currency (`amount_cents`, `currency`).',
];

/** PostHog events that are not funnel events: sent by a sender of their own, not by track(). */
export const OTHER_EVENTS = ['security.refused'] as const;

export type EventName = FunnelEvent | (typeof OTHER_EVENTS)[number];

/** Who the event is about: DISTINCT_ID_KINDS says what each kind is. */
export type DistinctId =
  | { kind: 'browser' }
  | { kind: 'user' }
  | { kind: 'owner' }
  | { kind: 'visitor'; fallback: string }
  | { kind: 'account'; fallback: string };

/** What lets the event be sent: CONSENT_GATES says what each gate is. */
export type ConsentGate = 'browser' | 'request' | 'no_request' | 'none';

export const DISTINCT_ID_KINDS: Record<DistinctId['kind'], string> = {
  browser:
    "the browser's PostHog id, which becomes the person's `users.id` once a signed-in page identifies the browser",
  user: 'the `users.id` of the human who acted',
  owner: "the `users.id` of the account's owner",
  visitor:
    "the signed-in human's `users.id`, else the browser's PostHog id from its consented cookie, else the fallback shown",
  account: 'the id shown, which names the account or the check, not a person',
};

export const CONSENT_GATES: Record<ConsentGate, string> = {
  browser: 'posthog-js capture, which sends nothing while capture is opted out',
  request: "`serverCaptureAllowed` on the request's `Cookie` header (lib/consent.ts)",
  no_request:
    'a step, cron or webhook with no request: `serverCaptureAllowed` is given no cookie, so no visitor’s decision is read',
  none: 'no consent check: an event about the service, which carries nothing of the visitor (no id, address, path or header value)',
};

export interface Sender {
  side: 'browser' | 'server';
  file: string;
  distinctId: DistinctId;
  consent: ConsentGate;
  properties: readonly string[];
}

export interface EventEntry {
  senders: readonly Sender[];
  /** For an event with no sender: the issue or spec that plans one. */
  plannedBy?: string;
  /** SURVEY_TRIGGERS says what each value means. */
  surveyTrigger?: SurveyTrigger;
}

export type SurveyTrigger = 'also' | 'only';

export const SURVEY_TRIGGERS: Record<SurveyTrigger, string> = {
  also: 'a survey trigger, counted like any other event',
  only: 'a survey trigger and nothing else (ruling Q11): `pnpm --filter @crawlmouse/scripts exec vitest run ops/posthog/spec.test.ts` fails when an action, cohort or insight counts it',
};

const browser = (file: string, properties: readonly string[] = []): Sender => ({
  side: 'browser',
  file,
  distinctId: { kind: 'browser' },
  consent: 'browser',
  properties,
});

const server = (
  file: string,
  distinctId: Exclude<DistinctId, { kind: 'browser' }>,
  consent: Exclude<ConsentGate, 'browser'>,
  properties: readonly string[] = [],
): Sender => ({ side: 'server', file, distinctId, consent, properties });

const USER = { kind: 'user' } as const;
const OWNER = { kind: 'owner' } as const;
const visitor = (fallback: string) => ({ kind: 'visitor', fallback }) as const;
const account = (fallback: string) => ({ kind: 'account', fallback }) as const;

const PAYMENT = 'lib/billing/payment-events.ts';
const REPORT_PROPS = ['kind', 'format'] as const;
const CHECK_STARTED = ['trigger', 'check_ref'] as const;
/** A-2: an upsell's click, and its being shown (components/analytics/funnel-props.ts). */
const UPGRADE_CLICK = ['trigger', 'surface', 'return_to'] as const;
const UPGRADE_SHOWN = ['trigger', 'surface', 'plan'] as const;
const CTA = ['cta_id', 'location', 'destination'] as const;
const LOGIN_LINK = ['from_page', 'is_returning'] as const;
const FIX_COPIED = ['type', 'fix_id', 'surface'] as const;
/** The spec that named the conversion-spine events whose senders are not built yet. */
const SPEC_02 = 'SPEC 02 (docs/specs/02-conversion-core-spec.md)';

export const EVENT_REGISTRY: Record<EventName, EventEntry> = {
  'landing-view': {
    senders: [browser('app/page.tsx'), browser('app/ai-readiness-checker/AiReadinessChecker.tsx')],
  },
  'audit-submitted': { senders: [browser('components/audit/UrlForm.tsx', ['domain'])] },
  'audit-completed': {
    senders: [
      browser('app/audit/[id]/AuditView.tsx', [
        'status',
        'grade',
        'score',
        'confidence',
        'coveragePct',
        'coverage_pct',
        'blockRate',
        'block_rate',
        'partial',
      ]),
    ],
  },
  'email-captured': {
    senders: [browser('lib/notify-submit.ts', ['source']), browser('app/login/LoginForm.tsx')],
  },
  // Sent by track() beside each `email-captured`, with the same properties (RENAMED_EVENTS).
  email_captured: { senders: [browser('lib/analytics.ts', ['source'])] },
  'public-share-clicked': { senders: [browser('components/share/SharePanel.tsx', ['slug'])] },
  // `auditId` holds the check id, the capability to read the check, so it is not sent (A-1).
  'csv-download': { senders: [browser('app/audit/[id]/AuditSurfaceView.tsx')] },
  'pro-upgrade': { senders: [browser('components/billing/ActivatingPro.tsx')] },
  grade_revealed: { senders: [browser('app/audit/[id]/AuditView.tsx', ['grade'])] },
  gap_viewed: { senders: [], plannedBy: SPEC_02 },
  free_fix_viewed: { senders: [], plannedBy: SPEC_02 },
  action_packet_copied: {
    senders: [browser('components/audit/ActionPacketCopy.tsx', ['fixId'])],
  },
  wall_viewed: { senders: [], plannedBy: SPEC_02 },
  // A-2: `return_to` is written by `sanitiseUrl` (`/audit/~`), never the address with its id.
  upgrade_clicked: {
    senders: [
      browser('components/billing/UpgradeLink.tsx', UPGRADE_CLICK),
      browser('components/v2/screens/result/AuditPage.tsx', UPGRADE_CLICK),
    ],
  },
  checkout_started: { senders: [], plannedBy: SPEC_02 },
  // `auditId` holds the check id, the capability to read the check, so it is not sent (A-1).
  reaudit_clicked: { senders: [browser('components/dashboard/ReauditButton.tsx')] },
  delta_viewed: { senders: [], plannedBy: SPEC_02 },
  report_minted: {
    senders: [
      browser('lib/mint-share.ts', ['slug']),
      server('lib/v2/reports/mint-deps.ts', USER, 'request', ['kind']),
    ],
  },
  report_claimed: { senders: [browser('components/report/owner/ClaimControl.tsx', ['slug'])] },
  report_hidden: {
    senders: [browser('components/report/owner/owner-controls-logic.ts', ['slug'])],
  },
  whitelabel_enabled: {
    senders: [browser('components/report/owner/WhiteLabelControls.tsx', ['slug'])],
  },
  report_pdf_printed: { senders: [browser('components/report/PrintButton.tsx')] },
  share_completed: {
    senders: [browser('components/share/ShareSurface.tsx', ['channel', 'grade'])],
  },
  compare_viewed: { senders: [browser('app/compare/[a]/[b]/page.tsx')] },
  leaderboard_opt_in: {
    senders: [
      browser('components/report/owner/owner-controls-logic.ts', ['slug']),
      browser('components/report/owner/WhiteLabelVisibilityPrompt.tsx', ['slug']),
    ],
  },
  activity_feed_first_event: { senders: [browser('app/audit/[id]/AuditView.tsx')] },
  referral_landing: { senders: [browser('lib/share-url.ts', ['source'])] },
  ai_score_revealed: {
    senders: [browser('components/ai/AiReadinessSection.tsx', ['score', 'band', 'confidence'])],
  },
  ai_homepage_view_opened: { senders: [browser('components/ai/AiReadinessSection.tsx')] },
  ai_whataisees_opened: { senders: [browser('components/ai/AiReadinessSection.tsx')] },
  ai_packet_copied: { senders: [browser('components/ai/AiPacketCopy.tsx', ['fixId'])] },
  llms_txt_generated: { senders: [browser('components/ai/LlmsTxtGenerator.tsx')] },
  ai_finding_expanded: { senders: [browser('components/ai/AiReadinessSection.tsx', ['kind'])] },
  ai_report_section_viewed: {
    senders: [browser('components/report/AiReadinessReportSection.tsx', ['band', 'confidence'])],
  },
  account_created: {
    senders: [
      // Named by the first login; the Continue page sends it (ContinueScreen.tsx).
      browser('lib/auth/first-login.ts', []),
    ],
  },
  trial_started: {
    senders: [
      // Named by the first login; the Continue page sends it (ContinueScreen.tsx).
      browser('lib/auth/first-login.ts', ['kind', 'variant']),
      server('app/api/billing/pro-trial/start/route.ts', USER, 'request', ['kind', 'variant']),
      server('app/api/agency-trial/_lib/start.ts', USER, 'request', ['kind', 'variant', 'stage']),
    ],
  },
  site_added: {
    senders: [
      browser('lib/auth/first-login.ts', ['n']),
      server('app/api/sites/route.ts', USER, 'request', ['n']),
    ],
  },
  home_viewed: { senders: [browser('components/v2/screens/home/LiveHome.tsx')] },
  check_started: {
    senders: [
      server('app/api/checks/route.ts', visitor('check:<ref>'), 'request', CHECK_STARTED),
      server('app/api/sites/route.ts', USER, 'request', CHECK_STARTED),
      server('app/api/sites/[id]/checks/route.ts', USER, 'request', CHECK_STARTED),
      server('lib/v2/account/fixes.ts', USER, 'request', CHECK_STARTED),
      server('lib/v2/account/retest.ts', USER, 'request', CHECK_STARTED),
    ],
  },
  check_finished: {
    senders: [
      server('app/api/checks/[id]/_lib/deps.ts', visitor('check:<ref>'), 'request', [
        'trigger',
        'status',
        'pages',
        'durationMs',
        'duration_ms',
        'seo',
        'aiReadability',
        'ai_readability',
        'withheld',
        'check_ref',
      ]),
      server(
        'lib/v2/mail/handlers.ts',
        account('account:<id>, or check:<ref> for a check no account keeps'),
        'no_request',
        ['trigger', 'status', 'check_ref', 'source'],
      ),
    ],
  },
  result_viewed: {
    senders: [
      browser('app/audit/[id]/_lib/CheckPage.tsx', [
        'variant',
        'check_ref',
        'grade',
        'is_first_check',
      ]),
    ],
    surveyTrigger: 'also',
  },
  fix_opened: {
    senders: [browser('app/audit/[id]/_lib/ReadyPage.tsx', ['type', 'free', 'check_ref'])],
  },
  keep_clicked: {
    senders: [browser('components/v2/screens/result/KeepBar.tsx', ['from', 'check_ref'])],
  },
  fix_marked_done: {
    senders: [
      server('lib/v2/account/fixes.ts', USER, 'request', ['type']),
      server('lib/v2/account/retest.ts', USER, 'request', ['type']),
    ],
  },
  fix_closed: {
    senders: [
      server('lib/v2/pipeline/persist.ts', account('account:<id>'), 'no_request', [
        'type',
        'checksToClose',
        'checks_to_close',
      ]),
    ],
  },
  account_email_changed: {
    senders: [server('lib/v2/account/email-change.ts', USER, 'request', ['tier'])],
  },
  account_deletion_requested: {
    senders: [server('lib/v2/account/deletion.ts', USER, 'request', ['tier'])],
  },
  account_deletion_confirmed: {
    senders: [server('lib/v2/account/deletion.ts', USER, 'request', ['tier', 'accounts'])],
  },
  account_restored: { senders: [server('lib/v2/account/deletion.ts', USER, 'request', ['tier'])] },
  account_purged: {
    senders: [
      server('lib/v2/account/deletion-purge.ts', account('account:<id>'), 'no_request', ['counts']),
    ],
  },
  seat_invited: {
    senders: [server('lib/v2/agency/seats.ts', USER, 'request', ['role', 'scoped'])],
  },
  seat_accepted: { senders: [server('lib/v2/agency/seats.ts', USER, 'request', ['role'])] },
  report_generated: {
    senders: [
      server('app/api/reports/route.ts', USER, 'request', REPORT_PROPS),
      server('app/api/checks/[id]/one-pager/route.ts', USER, 'request', REPORT_PROPS),
    ],
  },
  report_downloaded: {
    senders: [server('app/api/report-files/[id]/download/route.ts', USER, 'request', REPORT_PROPS)],
  },
  report_shared: {
    senders: [
      server('lib/v2/reports/share.ts', USER, 'request', [...REPORT_PROPS, 'plan']),
      server('lib/v2/reports/mint-deps.ts', USER, 'request', ['kind', 'format', 'plan']),
      server('app/api/reports/[slug]/share-control/route.ts', USER, 'request', [
        'kind',
        'format',
        'plan',
      ]),
    ],
  },
  share_link_opened: {
    senders: [server('lib/v2/reports/share.ts', visitor('account:<id>'), 'request', REPORT_PROPS)],
  },
  proof_viewed: {
    senders: [
      server('app/reports/[id]/page.tsx', USER, 'request', ['via']),
      server('app/s/view/[reportId]/page.tsx', visitor('account:<id>'), 'request', ['via']),
    ],
  },
  first_client_added: {
    senders: [
      server('app/api/sites/route.ts', USER, 'request'),
      server('app/api/agency-trial/route.ts', USER, 'request'),
    ],
  },
  first_client_report_sent: {
    senders: [
      server('lib/v2/agency/schedules-run.ts', account('account:<id>'), 'no_request'),
      server('lib/v2/mail/handlers.ts', account('account:<id>'), 'no_request'),
    ],
  },
  seats_bought: {
    senders: [server('app/api/billing/seats/route.ts', USER, 'request', ['seats', 'sites'])],
  },
  alert_sent: {
    senders: [
      server('lib/v2/monitor/functions.ts', account('account:<id>'), 'no_request', [
        'channel',
        'changes',
      ]),
    ],
  },
  summary_sent: {
    senders: [
      server('lib/v2/monitor/functions.ts', account('account:<id>'), 'no_request', [
        'sites',
        'changes',
      ]),
    ],
  },
  unsubscribed: {
    senders: [server('app/api/unsubscribe/route.ts', visitor('seat:<id>'), 'request', ['kind'])],
  },
  pricing_viewed: {
    senders: [
      server('app/v2-pricing/page.tsx', visitor('anon:<random uuid>'), 'request', [
        'interval',
        'signedIn',
        'signed_in',
      ]),
    ],
  },
  plan_chosen: {
    senders: [server('app/api/agency-trial/_lib/start.ts', USER, 'request', ['plan', 'interval'])],
  },
  report_viewed: {
    senders: [
      server('app/api/reports/[slug]/view/route.ts', visitor('report:<slug>'), 'request', ['kind']),
      // S-12: an audit's own result page, `kind: 'audit'`.
      server('app/audit/[id]/_lib/report-viewed.ts', visitor('check:<check_ref>'), 'request', [
        'kind',
        'check_ref',
      ]),
    ],
  },
  subscription_started: {
    senders: [
      server(PAYMENT, OWNER, 'no_request', [
        'plan',
        'interval',
        'trial',
        'amount_cents',
        'currency',
      ]),
    ],
  },
  trial_converted: { senders: [server(PAYMENT, OWNER, 'no_request', ['plan', 'via'])] },
  plan_changed: { senders: [server(PAYMENT, OWNER, 'no_request', ['from', 'to'])] },
  subscription_canceled: {
    senders: [server(PAYMENT, OWNER, 'no_request', ['plan', 'at_period_end'])],
  },
  subscription_uncanceled: { senders: [server(PAYMENT, OWNER, 'no_request', ['plan'])] },
  subscription_ended: { senders: [server(PAYMENT, OWNER, 'no_request', ['plan'])] },
  payment_failed: { senders: [server(PAYMENT, OWNER, 'no_request', ['plan', 'attempt'])] },
  fix_done_confirmed: {
    senders: [browser('components/v2/screens/site/MarkDone.tsx', ['type'])],
    surveyTrigger: 'only',
  },
  finding_expanded: {
    senders: [
      browser('components/v2/screens/result/FindingFold.tsx', [
        'finding_type',
        'severity',
        'surface',
        'check_ref',
      ]),
    ],
  },
  upgrade_prompt_shown: {
    senders: [
      browser('components/v2/screens/result/AuditPage.tsx', UPGRADE_SHOWN),
      browser('components/billing/UpgradeCard.tsx', UPGRADE_SHOWN),
    ],
  },
  cta_clicked: {
    senders: [
      browser('components/analytics/CtaLink.tsx', CTA),
      browser('components/v2/CtaButton.tsx', CTA),
    ],
  },
  login_link_requested: {
    senders: [
      browser('components/v2/screens/login/LoginForm.tsx', LOGIN_LINK),
      browser('components/v2/screens/signup/SignupForm.tsx', LOGIN_LINK),
    ],
  },
  // Sent beside `action_packet_copied` and `ai_packet_copied` for one release.
  fix_copied: {
    senders: [
      browser('components/v2/screens/segment/CopyText.tsx', FIX_COPIED),
      browser('components/audit/ActionPacketCopy.tsx', FIX_COPIED),
      browser('components/ai/AiPacketCopy.tsx', FIX_COPIED),
    ],
  },
  // S-10: no ticket text, address or URL in either.
  ticket_copied: {
    senders: [
      browser('components/v2/screens/fix/TicketCard.tsx', ['finding_type', 'surface', 'plan']),
    ],
  },
  ticket_sent: {
    senders: [
      server('lib/v2/account/fixes.ts', USER, 'request', ['finding_type', 'plan', 'tickets_used']),
    ],
  },
  share_viewed: {
    senders: [
      server('lib/v2/reports/share-events.ts', visitor('visitor:share'), 'request', [
        'kind',
        'expired',
        'revoked',
        'viewer_signed_in',
      ]),
    ],
  },
  share_signup: {
    senders: [server('lib/v2/reports/share-events.ts', USER, 'request', ['ref', 'kind'])],
  },
  // S-14: no URL, host or page text in either.
  retest_requested: {
    senders: [
      server('lib/v2/account/retest.ts', USER, 'request', ['finding_type', 'scheduled', 'plan']),
    ],
  },
  fix_verified: {
    senders: [
      server('lib/v2/pipeline/fix-verified.ts', account('account:<id>'), 'no_request', [
        'finding_type',
        'hours_to_fix',
        'plan',
      ]),
    ],
  },
  'security.refused': {
    senders: [
      server('lib/security/refusal-event.ts', account('server:security'), 'none', [
        'reason',
        'route',
        'class',
        'method',
        'status',
      ]),
    ],
  },
};
