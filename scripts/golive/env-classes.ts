/**
 * Every environment name the code reads, sorted by who sets it (CC-35 D3b). env-scan.test.ts fails
 * when the scan finds a name in no class, so a new variable cannot ship without someone deciding
 * whether production needs it.
 *
 * Only `REQUIRED_ENV` is compared with production's Vercel variables (probes/vercel-env.ts). The
 * switch-on flags are the steps themselves, so they are not a precondition of their own step.
 */
import type { Step } from './steps';

type Why = Readonly<Record<string, string>>;

/** Set in Vercel Production before the step, each with what breaks without it. */
export const REQUIRED_ENV: Readonly<Record<Step, Why>> = {
  1: {
    NEXT_PUBLIC_SUPABASE_URL: 'every database read and write',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sign-in and the session client',
    SUPABASE_SERVICE_ROLE_KEY: 'audits, checks and every capability-URL read',
    NEXT_PUBLIC_BASE_URL: 'links in mail and the sign-in redirect',
    TURNSTILE_SECRET_KEY: 'Turnstile fails closed in production without it (PROJECT_OVERVIEW §6)',
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'the client widget; without it a gated request cannot pass',
    STRIPE_SECRET_KEY: "v1's checkout, portal and reconcile",
    STRIPE_WEBHOOK_SECRET: "v1's Stripe webhook refuses every event without it",
    STRIPE_PRICE_ID_PRO_MONTHLY: "v1's checkout and pricing page",
    STRIPE_PRICE_ID_PRO_YEARLY: "v1's checkout and pricing page",
    RESEND_API_KEY: "v1's audit-finished mail and every v2 mail",
    SENTRY_DSN: 'server errors reach Sentry, which each step watches for 30 minutes',
    NEXT_PUBLIC_SENTRY_DSN: 'browser errors reach Sentry',
    NEXT_PUBLIC_POSTHOG_KEY: 'the funnel events (OPERATING-RULES §4)',
    INNGEST_SIGNING_KEY: 'the Inngest SDK verifies the sync and every call; read by the SDK',
    INNGEST_EVENT_KEY: 'the Inngest SDK sends events; read by the SDK',
    CRAWL_WORKER_URL:
      'the app reaches the production worker (apps/web/lib/worker-client/client.ts)',
    WORKER_SIGNING_SECRET: 'the app signs each worker request',
    WORKER_JWT_PRIVATE_KEY_PKCS8_B64: 'the app signs the batch JWT the worker verifies',
  },
  2: {
    RESEARCH_SITE_KEY:
      "the research ledger's site key; unset, no check is written to the ledger (CC-41 D4, reported once per deployment as ledger-key-missing)",
  },
  3: {
    TRIAL_LEDGER_PEPPER: 'without it a first login silently gets no trial (spec 25)',
  },
  4: {
    EMAIL_LINK_SECRET: 'alert and summary mail is not sent without it (CC-31, senders.md §4)',
    RESEND_WEBHOOK_SECRET: 'the Resend webhook answers 500 and records no bounce (senders.md §4)',
  },
  5: {
    STRIPE_ACCOUNT_SECRET_KEY:
      "the v2 Stripe account's live key; every v2 billing route 500s without it",
    STRIPE_ACCOUNT_WEBHOOK_SECRET: "the v2 account's webhook refuses every event without it",
    STRIPE_ACCOUNT_LIVEMODE: "must be 'true' with a live key, or stripeAccount() refuses it",
    STRIPE_RECONCILE_LIVEMODE: "unset, the reconcile's livemode guard does not run (v1-audit)",
  },
};

/** Read when set, with a working default or a deliberate "off" when unset. */
export const OPTIONAL_ENV: Why = {
  V2_AGENCY_SALES: 'unset keeps Agency "coming": its checkout and trial refuse with billing on',
  V2_BILLING_ONLY_USER:
    "unset opens paying to everyone once V2_BILLING is on; set to the owner's user id, only he can pay (specs/billing-switch-on)",
  V2_HIDE_FEATURES:
    'unset shows every feature; a name hides that feature, `name:coming` marks it "Coming soon" (Goal 1 rule 2, lib/feature-switch.ts)',
  V2_READABLE_POINT:
    'unset grades each new check at GRADE_VERSION (2.0.0) as before; `1` creates it at 2.1.0, Readable as a point over Readable groups (CTO note 058, lib/v2/readable-point.ts); on on staging only until the owner signs the panel',
  V2_AI_LETTER_THREE_PARTS:
    'unset grades the AI letter from its four parts as before; `1` creates each new check at 2.2.0 (2.3.0 with V2_READABLE_POINT), the letter from Access, Readable and Signals × 100/80, content checks not yet in the score (CTO notes 058 and 061, lib/v2/ai-letter.ts); on on staging only until the owner signs the panel',
  V2_FAIR_RULES:
    'unset grades each new check as before; `1`, with both switches above on, creates it at 2.4.0: hreflang tiers, schema.org absent from 95 % read, no canonical fix on a file, a new render pick order with failed renders replaced (issue #595, lib/v2/fair-rules.ts); turn it on only with no check queued or running',
  V2_RECOVERY_NOTICES:
    'unset sends no recovery notice; `1` lets an alert rule also send when a problem it alerted on is resolved (issue #537, lib/v2/mail/flags.ts)',
  V2_WITHHELD_EMAIL:
    'unset sends the check-notify email as before; `1` has it say when a score was withheld (issue #537, lib/v2/mail/flags.ts)',
  V2_AGENCY_TODAY:
    'unset keeps the current /agency and Integrations; `preview` for the users in V2_SPRINT_PREVIEW_USERS only and `1` for every agency show the Today board, from the account’s own records, and per-client routing, which saves (issue #647, lib/v2/screen-flags.ts). In the Agency menu, unset marks Today as coming, and on links it to the board at /agency, with Clients at /agency?view=clients (issue #642, lib/v2/sprint-switch.ts)',
  V2_PROOF_REPORTS_V1:
    'unset keeps the current /reports; `1` shows the proof reports list and the proof report, from the account’s own records (issue #647, lib/v2/screen-flags.ts)',
  V2_DIRECT_BUY:
    'unset shows no new buy button; `1` shows them beside the trials on pricing and home, `preview` on pricing for V2_SPRINT_PREVIEW_USERS only (issue #644, lib/v2/sprint-flags.ts)',
  V2_PRO_TO_AGENCY_UPGRADE:
    'unset offers a paid Pro account no upgrade and /api/billing/upgrade answers 404; `1` offers it on pricing and Plan & billing, `preview` to V2_SPRINT_PREVIEW_USERS only; Agency must be on sale too (docs/ops/pro-to-agency-upgrade.md, lib/v2/sprint-flags.ts)',
  V2_YEARLY_RENEWAL_EMAIL:
    'unset, the yearly renewal reminder is not registered; `1` registers and sends it, `preview` sends it to V2_SPRINT_PREVIEW_USERS only (issue #644, lib/v2/sprint-flags.ts)',
  V2_RUNNING_FIRST_RESULTS:
    'unset shows the running audit as before; `1` adds the first results card and the long-audit email request, `preview` adds them for V2_SPRINT_PREVIEW_USERS alone (issue #643, lib/v2/sprint-flags.ts)',
  V2_MONITORING_UI:
    'unset, the menu’s entry for /changes reads Changes, /alerts is as before and /alerts/[id] is a 404; `1` has the menu read Timeline for everyone, draws incidents, rules and the sent log (sample data unless the incident switches are on for the reader), and has the Today board link incidents and offer Check now; `preview` does the same for the users in `V2_SPRINT_PREVIEW_USERS` only (issues #642, #646 and #786, lib/v2/sprint-switch.ts); leave it off in production until the stores are wired',
  V2_MONITORING_ENGINE:
    'unset registers no monitoring look and stores none; `preview` runs them for the lab accounts only, `1` for every Pro and Agency site (issue #641, lib/v2/sprint-flags.ts)',
  V2_INCIDENT_ALERTS:
    'unset stores no incident and no delivery, and the Today board reads no incident; `preview` or `1` does both only where V2_MONITORING_ENGINE is on too (issues #662 and #647, docs/ops/incident-storage-switch.md, lib/v2/sprint-flags.ts)',
  V2_WEBHOOKS_AND_DEPLOY_HOOKS:
    'unset, /api/integrations/webhook and /api/sites/[id]/deploy-hook answer 404, no outgoing webhook is sent or retried and no deploy of a kept site is looked at; `preview` opens them to the lab users only, `1` to every Pro and Agency account (issues #659 and #763, lib/v2/sprint-flags.ts)',
  V2_SPRINT_PREVIEW_USERS:
    'unset, a switch at `preview` is on for nobody; else the lab user ids, comma-separated, whose accounts it is on for (issue #641, lib/v2/sprint-flags.ts)',
  V2_ACCOUNT_FRAME_FN:
    'unset, a signed-in page reads the caller’s seats and account a table at a time; `1` reads them in one `account_frame` call, for everyone (lib/v2/sprint-flags.ts, lib/v2/account/frame.ts); leave it off where migration 20261230000002 is not applied: every signed-in page fails there',
  V2_STAGING_SUPABASE_COUNTER:
    'unset counts nothing; `1` or `preview` logs the Supabase calls of each request the two lab users make, on the staging environment only, and production refuses it in code (issue #699, lib/supabase/call-recorder.ts)',
  ADMIN_SECRET: 'unset, the admin takedown route refuses every request (closed by default)',
  DEPLOY_HOOK_SECRET:
    'unset or under 32 characters, every deploy hook answers 503 not_configured (closed by default)',
  AI_READINESS_EXTRACTION: 'engine switch; unset keeps the default extraction',
  CRAWL_PAUSED: 'the global crawl pause, set only to pause (PROJECT_OVERVIEW §6)',
  CRAWL_WALL_CLOCK_MS: "engine budget override; unset uses the engine's default",
  ENGINE_V2: 'engine switch; unset keeps the default engine path',
  FOUNDER_NOTIFY_TO:
    'unset, no founder notice or digest is sent and each run logs founder.unconfigured (CC-33 D3)',
  HOMEPAGE_FETCH_TIMEOUT_MS: "engine timeout override; unset uses the engine's default",
  INNGEST_AUDIT_CONCURRENCY:
    'unset is AUDIT_CONCURRENCY_DEFAULT (5); any value is clamped to PLAN_CONCURRENCY_CAP (inngest/concurrency.ts)',
  INNGEST_CHECK_CONCURRENCY:
    'unset is CHECK_CONCURRENCY_DEFAULT (16, the worker’s batch slots); any value is clamped to the plan cap',
  INNGEST_ALERT_CONCURRENCY: "unset uses inngest/alerts.ts's default",
  INNGEST_SUMMARY_CONCURRENCY: "unset uses inngest/summary.ts's default",
  INNGEST_COMPETITOR_CONCURRENCY: "unset uses inngest/competitors.ts's default",
  INNGEST_SENTINEL_CONCURRENCY: "unset uses inngest/sentinel.ts's default",
  NEXT_PUBLIC_POSTHOG_HOST: 'unset uses the /ingest proxy default',
  INNGEST_ENV:
    "the Inngest environment events are sent to and functions served in; set on staging and Preview, unset on production, which uses Inngest's default (settings-parity, c/036)",
  SENTRY_AUTH_TOKEN: 'build-time source-map upload; unset ships without source maps',
  SENTRY_ENVIRONMENT:
    'unset tags server events with VERCEL_ENV, else NODE_ENV (S-02, lib/sentry-runtime.ts)',
  SENTRY_RELEASE:
    'unset tags server events with VERCEL_GIT_COMMIT_SHA, the release the build plugin uploads source maps under (S-02, lib/sentry-runtime.ts)',
  SIGNIN_CANARY_TO:
    'unset, the sign-in canary is not registered; set, it runs every 10 minutes (CC-33 D6, docs/ops/uptime.md)',
  RENDER_MAX_BROWSER_SECONDS_PER_CHECK:
    'rendering stays off until the owner sets the caps (spec 14)',
  RENDER_MAX_BROWSER_SECONDS_PER_DAY: 'rendering stays off until the owner sets the caps (spec 14)',
  RENDER_MAX_IN_FLIGHT: 'rendering stays off until the owner sets the caps (spec 14)',
  CLOUDFLARE_ACCOUNT_ID: 'Browser Rendering; rendering stays off without it (spec 14)',
  CLOUDFLARE_BROWSER_RENDERING_TOKEN: 'Browser Rendering; rendering stays off without it (spec 14)',
};

/** The switch-on flags: setting one is a step, not a precondition. */
export const SWITCH_FLAGS: Why = {
  V2_PIPELINE: 'step 2',
  V2_ACCOUNT_DOOR: 'step 3',
  V2_CHECKS_PUBLIC: 'step 4',
  V2_BILLING: 'step 5',
};

/** Set by Vercel, Node or the runtime, never in the project's variables. */
export const PLATFORM_ENV: Why = {
  VERCEL: 'Vercel system variable',
  VERCEL_ENV: 'Vercel system variable',
  VERCEL_TARGET_ENV:
    'Vercel system variable, the custom environment’s name where there is one (`staging`)',
  VERCEL_GIT_COMMIT_SHA: 'Vercel system variable',
  NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA:
    'Vercel system variable, exposed to the browser build when system variables are on',
  NEXT_RUNTIME: 'set by Next.js per runtime',
  NODE_ENV: 'set by Next.js and the test runner',
  CI: 'set by CI runners',
  AWS_LAMBDA_FUNCTION_MEMORY_SIZE:
    "Vercel's function runtime; the engine re-asserts it (PROJECT_OVERVIEW §11)",
};

/** Read only by test harnesses running a build outside Vercel. */
export const TEST_ONLY_ENV: Why = {
  CRAWLMOUSE_VISUAL_HARNESS: 'the visual harness sets it for next dev (next.config.mjs)',
  V2_PREVIEW_ON_NEXT_START: 'CI sets it to serve the previews on next start; ignored on Vercel',
  PERF_STRICT: "packages/timing's strict job",
  PERF_SAMPLES_DIR: "packages/timing's sample output",
  POSTHOG_CAPTURE_URL:
    "the launch walk's capture stub for server events (tests/e2e/run.sh); ignored when VERCEL_ENV is production (lib/analytics-server.ts)",
};

/**
 * The crawl worker's environment on Fly (packages/worker). The worker is not a Vercel app: these are
 * Fly secrets (set by the owner, worker-runbook.md), its fly.toml `[env]`, or Fly's own.
 */
export const WORKER_FLY_ENV: Why = {
  WORKER_SIGNING_SECRET: 'Fly secret, the pair of the app variable of the same name',
  WORKER_JWT_PUBLIC_KEY:
    "Fly secret, the public half of the app's WORKER_JWT_PRIVATE_KEY_PKCS8_B64",
  APP_SIGNAL_URL:
    "fly.toml [env], the production app's route for a batch's end (PR 5a, F-332); the staging worker's Fly secret of the same name takes its place",
  APP_SIGNAL_PROTECTION_BYPASS:
    'Fly secret on the staging worker only, to reach a protected staging app; ignored on production',
  BATCH_CONCURRENCY: 'fly.toml [env]',
  FLY_APP_NAME: 'set by Fly on the Machine; only the staging-only settings read it',
  LAB_HOST_POLITENESS: 'staging worker only, a Fly secret (docs/ops/worker-runbook.md, F-018)',
  CRAWL_PAUSED: 'Fly secret, set only to pause the worker',
  PORT: 'fly.toml [env]',
  FLY_REGION: 'set by Fly',
  FLY_MACHINE_ID: 'set by Fly',
};

/** Names a library reads, which no scan of this repository can find. */
export const READ_BY_LIBRARIES: Why = {
  INNGEST_SIGNING_KEY: 'the inngest SDK',
  INNGEST_EVENT_KEY: 'the inngest SDK',
  INNGEST_DEV: 'the inngest SDK',
  INNGEST_ENV: 'the inngest SDK',
};

/** Must NOT be set for Production: the Vercel probe fails step 1 when one is. */
export const FORBIDDEN_ENV: Why = {
  INNGEST_DEV:
    'puts the Inngest SDK in dev mode: production events go to a dev server that is not there',
};

/** The class an app (non-worker) name is in, or null. */
export function appClassOf(name: string): string | null {
  for (const step of [1, 2, 3, 4, 5] as const) {
    if (Object.hasOwn(REQUIRED_ENV[step], name)) return `required (step ${step})`;
  }
  if (Object.hasOwn(OPTIONAL_ENV, name)) return 'optional';
  if (Object.hasOwn(SWITCH_FLAGS, name)) return 'switch flag';
  if (Object.hasOwn(PLATFORM_ENV, name)) return 'platform';
  if (Object.hasOwn(TEST_ONLY_ENV, name)) return 'test only';
  return null;
}

/** Required names up to and including `step`. */
export function requiredThrough(step: Step): string[] {
  return ([1, 2, 3, 4, 5] as const)
    .filter((s) => s <= step)
    .flatMap((s) => Object.keys(REQUIRED_ENV[s]));
}
