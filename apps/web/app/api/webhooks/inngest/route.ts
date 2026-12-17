import { serve } from 'inngest/next';
import { setInngestFailureReporter, inngest as workerInngest } from '@crawlmouse/inngest';
import { setAuditFailureReporter, setCrawlHealthReporter } from '@crawlmouse/inngest/audit';
import { sentryAuditFailureReporter } from '@/lib/audit-failure-sentry';
import { sentryCrawlHealthReporter } from '@/lib/audit-crawl-health-telemetry';
import { sentryInngestFailureReporter } from '@/lib/inngest-failure-sentry';
import { inngestFunctions } from '@/lib/v2/pipeline/functions';

// Wire the worker's failure-reporter seam to the app's Sentry client (which is initialized here in
// the Next runtime). This module loads before any Inngest invocation it serves, so the reporter is
// registered before auditFn's onFailure can fire — a permanently-failed audit then emits the
// `signal: audit-failed` event the prod alert rule watches. Kept out of @crawlmouse/inngest so that
// package carries no Sentry dependency.
setAuditFailureReporter(sentryAuditFailureReporter);

// Wire the worker's crawl-health seam (SPEC 01 §10) to the app's Sentry client too. Fires only for
// v2 audits (the worker gates on result.crawlHealth), so this is inert on the v1 prod path until the
// ENGINE_V2 flip. Separate `signal: crawl-degraded` tag — the `audit-failed` path above is unchanged.
setCrawlHealthReporter(sentryCrawlHealthReporter);

// Any step or run that fails its final attempt, in any function this route serves, reaches Sentry
// with its function id and run id (S-02, inngest/failure-reporting.ts).
setInngestFailureReporter(sentryInngestFailureReporter);

// This route runs the audit worker (crawlee), which requires the Node.js runtime — never Edge. Pin
// it explicitly (matching the Stripe webhook route) so a future default change can't move it.
export const runtime = 'nodejs';

// Each audit step runs as an HTTP invocation of this serve route, so the route's duration ceiling
// bounds a single step. The Hobby default (~60s) kills large-site crawls mid-run. 800 s is Vercel
// Pro's maximum with Fluid compute (300 s without it, where a higher value fails the deploy): margin
// for a 2,000-page check's build step (note 086), whose budgets elsewhere are still sized under 300 s.
export const maxDuration = 800;

export const { GET, POST, PUT } = serve({
  client: workerInngest,
  // v1's four functions; with V2_PIPELINE=1 also checkFn, its cancel handler and the reaper (D3).
  functions: inngestFunctions(process.env),
});
