// Decides which of CI's gated jobs run for a branch. It gives two answers.
//
// `visual` decides the visual jobs (visual-shard, visual-once, visual-production-build,
// visual-performance and visual-production-checks). They run when any file the branch changed
// matches a VISUAL pattern below: screen code, styles, copy, fixtures, snapshots and the visual
// harness, the install and gate files, the shared engine, types and timing packages, and the mail,
// theme, map, motion, blog, content and data modules that shape what the screens draw. A branch
// that changes none of them skips the visual jobs, and the required `visual` job still reports.
//
// `security` decides security-browser and zap-baseline. It keeps the earlier rule: they run unless
// every file the branch changed is on the reviewed SKIP list below, a list of paths that cannot
// change what the preview pages render or how next start answers. The list is the reviewed part;
// apps/web/__tests__/security/ci-workflow.test.ts walks the imports of every non-test
// file under apps/web/app, the middleware, the Next, PostCSS, Tailwind, instrumentation and Sentry
// configs, the visual and security-browser specs and the locked design screens, and fails if any
// file they reach is skippable. The comment above that walk says what it cannot see.
//
// A path is skipped by `security` when it matches a SKIP pattern and no KEEP pattern. An empty list
// of changed files runs everything: an empty diff is more likely a broken diff than a branch with no
// change.
//
// CLI: changed paths on stdin, separated by NUL (when any is present) or newline. Prints
// `visual=true|false` and `security=true|false` (for $GITHUB_OUTPUT) on stdout, and the paths that
// forced a run on stderr.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * Paths that cannot affect rendering. Not `inngest/**`: the API routes next start serves to
 * security-browser and zap-baseline import it.
 */
export const SKIP = [
  'docs/**',
  '*.md',
  'infra/**',
  'scripts/**',
  'packages/worker/**',
  // The QA lab: a separate Vercel project (crawlmouse-qa-lab) that the app never imports or serves.
  'fixtures/qa-lab/**',
  // The staging journeys: run by hand against staging. Their pure guard specs run in the test job,
  // which this gate does not decide.
  'tests/journeys/**',
  'evidence/**',
  '**/*.test.ts',
  '**/*.test.tsx',
  '**/__tests__/**',
  '.github/workflows/db-*.yml',
  '.github/workflows/nightly.yml',
  // The issue-label builder: it runs on issues, and the app never reads or serves it.
  '.github/workflows/builder.yml',
  // Repository settings, templates and the manual worker deploy: none is read or served by the app.
  '.github/CODEOWNERS',
  '.github/ISSUE_TEMPLATE/**',
  '.github/pull_request_template.md',
  '.claude/**',
  '.github/workflows/worker-production.yml',
  // The k6 load harness, run by hand against staging.
  'tests/load/**',
  '.github/workflows/worker-staging.yml',
  '.github/workflows/scripts/**',
  'osv-scanner.toml',
  '.gitleaksignore',
  'renovate.json',
];

/** Exceptions to SKIP: these always run the jobs. */
export const KEEP = [
  // Read by tests/visual's reference, parity and copy specs.
  'docs/design/**',
  'tests/visual/**',
  'packages/types/**',
  'packages/engine/**',
  'packages/timing/**',
  // Tailwind scans every .ts/.tsx under these two for class names, test files included
  // (apps/web/tailwind.config.ts `content`).
  'apps/web/app/**',
  'apps/web/components/**',
  // security-browser's own specs and Playwright config.
  'apps/web/__tests__/security/browser/**',
  // This file decides what runs.
  '.github/workflows/scripts/changes.mjs',
  // A manifest changes what pnpm installs for every job, wherever it sits.
  '**/package.json',
];

/** Paths that run the visual jobs. */
export const VISUAL = [
  // Screen code.
  'apps/web/app/**',
  'apps/web/components/**',
  'apps/web/lib/v2/view/**',
  'apps/web/middleware.ts',
  // Styles.
  'apps/web/**/*.css',
  'apps/web/styles/**',
  'apps/web/app/globals.css',
  'apps/web/tailwind.config.ts',
  'apps/web/postcss.config.mjs',
  'apps/web/lib/brand.ts',
  'apps/web/lib/fonts.ts',
  'apps/web/lib/marketing-fonts.ts',
  'apps/web/lib/font-files/**',
  'apps/web/public/**',
  // Copy.
  'apps/web/lib/v2/copy/**',
  'apps/web/lib/v2/copy-registry.ts',
  'apps/web/lib/seo/site-copy.ts',
  'apps/web/lib/v2/words.ts',
  'apps/web/lib/v2/help/copy.ts',
  'apps/web/lib/blog/copy-edits.ts',
  'apps/web/lib/blog/ruled-copy.ts',
  'apps/web/lib/refusal-copy.ts',
  'apps/web/components/v2/screens/continue/continue-copy.ts',
  'apps/web/components/v2/screens/login/login-copy.ts',
  'apps/web/components/v2/screens/signup/door-copy.ts',
  'apps/web/app/audit/[id]/_lib/failure-copy.ts',
  // Fixtures.
  'apps/web/lib/fixtures/v2/**',
  'apps/web/lib/v2/fixtures.ts',
  'apps/web/lib/v2/fixture-names.ts',
  'apps/web/components/audit/__fixtures__/**',
  'apps/web/components/dashboard/__fixtures__/**',
  'apps/web/app/(v2-preview)/**',
  // Snapshots and the visual harness.
  'tests/visual/**',
  'docs/design/**',
  // Install and gate files.
  '**/package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'apps/web/next.config.mjs',
  '.github/workflows/ci.yml',
  '.github/workflows/scripts/changes.mjs',
  // Shared packages.
  'packages/engine/**',
  'packages/types/**',
  'packages/timing/**',
  // Mail preview templates and the mail frame.
  'apps/web/lib/v2/mail/templates/**',
  'apps/web/lib/v2/mail/layout.ts',
  'apps/web/lib/v2/mail/links.ts',
  'apps/web/lib/v2/mail/escape.ts',
  'apps/web/lib/v2/mail/after-trial.ts',
  'apps/web/lib/v2/mail/headers.ts',
  'apps/web/lib/v2/mail/types.ts',
  'apps/web/lib/v2/mail/unsubscribe.ts',
  'apps/web/lib/v2/mail/unsubscribe-token.ts',
  'apps/web/lib/v2/mail/flags.ts',
  // Theme, error styles, branding and share fonts.
  'apps/web/lib/theme-boot.ts',
  'apps/web/lib/v2/account/theme.ts',
  'apps/web/lib/v2/account/session-theme.ts',
  'apps/web/lib/v2/global-error-style.ts',
  'apps/web/lib/report-brand.ts',
  'apps/web/lib/v2/share-fonts.ts',
  'apps/web/lib/v2/reports/fonts/**',
  'apps/web/lib/v2/social-card.tsx',
  'apps/web/lib/v2/social-metadata.ts',
  'apps/web/lib/og-report-model.ts',
  'apps/web/lib/og-card-cache.ts',
  'apps/web/lib/logo-precheck.ts',
  'apps/web/lib/logo-upload.ts',
  'apps/web/lib/logo-validation.ts',
  'apps/web/lib/white-label-save.ts',
  // Map layout and motion.
  'apps/web/lib/v2/map-layout.ts',
  'apps/web/lib/v2/map-layout.worker.ts',
  'apps/web/lib/v2/layout-scheduler.ts',
  'apps/web/lib/v2/map-cap.ts',
  'apps/web/lib/v2/map-label.ts',
  'apps/web/lib/v2/generated-graph.ts',
  'apps/web/lib/v2/motion.ts',
  'apps/web/lib/v2/segment-motion.ts',
  'apps/web/lib/v2/player.ts',
  'apps/web/lib/v2/progress.ts',
  'apps/web/lib/v2/recording.ts',
  'apps/web/lib/v2/recordings.ts',
  'apps/web/lib/v2/synthesise.ts',
  'apps/web/lib/v2/whole-record.ts',
  'apps/web/lib/v2/real-audit.ts',
  // Blog content.
  'apps/web/lib/blog/**',
  // Help, legal and public page content.
  'apps/web/lib/v2/help/**',
  'apps/web/lib/legal/**',
  'apps/web/lib/v2/support/**',
  'apps/web/lib/seo/ai-readiness-checker.ts',
  'apps/web/lib/seo/faq.ts',
  'apps/web/lib/seo/jsonld.tsx',
  'apps/web/lib/seo/page-dates.ts',
  'apps/web/lib/v2/ops/health.ts',
  'apps/web/lib/platforms.ts',
  'apps/web/lib/leaderboard.ts',
  'apps/web/lib/badge-report.ts',
  'apps/web/lib/html-escape.ts',
  // Screen text, formatting and view inputs.
  'apps/web/lib/v2/format.ts',
  'apps/web/lib/v2/sentences.ts',
  'apps/web/lib/v2/letters.ts',
  'apps/web/lib/v2/packet-text.ts',
  'apps/web/lib/v2/host-breaks.ts',
  'apps/web/lib/v2/hostname.ts',
  'apps/web/lib/v2/dataset-lookups.ts',
  'apps/web/lib/v2/fix-page.ts',
  'apps/web/lib/v2/recheck.ts',
  'apps/web/lib/v2/sitemap-cap.ts',
  'apps/web/lib/v2/session-header.ts',
  'apps/web/lib/v2/session-cookie.ts',
  'apps/web/lib/v2/account/session-header-read.ts',
  'apps/web/lib/v2/features.ts',
  'apps/web/lib/feature-switch.ts',
  'apps/web/lib/v2/ai-letter.ts',
  'apps/web/lib/v2/readable-point.ts',
  'apps/web/lib/v2/fair-rules.ts',
  'apps/web/lib/v2/rewrites.ts',
  'apps/web/lib/v2/rewrite-target.ts',
  'apps/web/lib/v2/cutover.ts',
  'apps/web/lib/v2/unavailable.ts',
  'apps/web/lib/url-display.ts',
  'apps/web/lib/impact-label.ts',
  'apps/web/lib/report-content.ts',
  'apps/web/lib/numeric.ts',
  'apps/web/lib/domain.ts',
  'apps/web/lib/site-url.ts',
  'apps/web/lib/share-url.ts',
  'apps/web/lib/safe-next-path.ts',
  'apps/web/lib/failure-classification.ts',
  'apps/web/lib/audit-view-state.ts',
  'apps/web/lib/audit-v2.ts',
  'apps/web/lib/audit-activity.ts',
  'apps/web/lib/audit-stats.ts',
  'apps/web/lib/findings.ts',
  'apps/web/lib/graph-assembly.ts',
  'apps/web/lib/conversion-from-fixes.ts',
  'apps/web/lib/ai-readiness-packets.ts',
  'apps/web/lib/audit-stream-projection.ts',
  'apps/web/lib/audit-columns.ts',
  'apps/web/lib/audits.ts',
  'apps/web/lib/use-audit-stream.ts',
  'apps/web/lib/audit-stream-wiring.ts',
  'apps/web/lib/dashboard.ts',
  'apps/web/lib/dashboard-report-settings.ts',
  'apps/web/lib/report-snapshot.ts',
  'apps/web/lib/report-row.ts',
  'apps/web/lib/reports.ts',
  'apps/web/lib/report-visibility.ts',
  'apps/web/lib/report-owner-probe.ts',
  'apps/web/lib/mint-snapshot.ts',
  'apps/web/lib/mint-share.ts',
  'apps/web/lib/claim-report.ts',
  'apps/web/lib/visibility-save.ts',
  'apps/web/lib/submit-audit.ts',
  'apps/web/lib/notify-submit.ts',
  'apps/web/lib/verify-start.ts',
  'apps/web/lib/consent.ts',
  'apps/web/lib/analytics/consent-control.ts',
  'apps/web/lib/turnstile-client.ts',
  'apps/web/lib/turnstile-policy.ts',
  'apps/web/lib/trpc/Provider.tsx',
  'apps/web/lib/trpc/client.ts',
  'apps/web/lib/security/headers.mjs',
  'apps/web/lib/security/route-policy.ts',
  'apps/web/lib/security/same-origin.ts',
  // Sign-in, plan and price inputs.
  'apps/web/lib/auth/constants.ts',
  'apps/web/lib/auth/flags.ts',
  'apps/web/lib/auth/mask-email.ts',
  'apps/web/lib/auth/login-path.ts',
  'apps/web/lib/auth/site-host.ts',
  'apps/web/lib/auth/site-limit.ts',
  'apps/web/lib/auth/trial-variant.ts',
  'apps/web/lib/auth/continue-intent.ts',
  'apps/web/lib/billing/prices.ts',
  'apps/web/lib/billing/catalog.ts',
  'apps/web/lib/billing/plan-card.ts',
  'apps/web/lib/billing/flags.ts',
  'apps/web/lib/billing/checkout-refusal.ts',
  'apps/web/lib/billing/cancel.ts',
  'apps/web/lib/billing/portal-v2.ts',
  'apps/web/lib/billing/state-machine.ts',
  'apps/web/lib/billing/state-machine-sites.ts',
  'apps/web/lib/billing/request-body.ts',
  'apps/web/lib/billing/v1-purchases.ts',
  'apps/web/lib/entitlement-v2.ts',
  'apps/web/lib/entitlement.ts',
  'apps/web/lib/pro.ts',
  'apps/web/lib/tier.ts',
  'apps/web/lib/limits.ts',
  'apps/web/lib/crawl-pause.ts',
  'apps/web/lib/v2/pricing/read.ts',
  'apps/web/lib/v2/pricing/used-trial.ts',
  // Account, agency and report page inputs.
  'apps/web/lib/v2/account/email-change-page.ts',
  'apps/web/lib/v2/account/email-change-read.ts',
  'apps/web/lib/v2/account/email-change-answer.ts',
  'apps/web/lib/v2/account/link-cookie.ts',
  'apps/web/lib/v2/account/profile.ts',
  'apps/web/lib/v2/account/route.ts',
  'apps/web/lib/v2/account/tokens.ts',
  'apps/web/lib/v2/account/viewer.ts',
  'apps/web/lib/v2/account/viewer-read.ts',
  'apps/web/lib/v2/account/viewer-cookie.ts',
  'apps/web/lib/v2/account/seat-pick.ts',
  'apps/web/lib/v2/account/fix-rows.ts',
  'apps/web/lib/v2/account/fixes.ts',
  'apps/web/lib/v2/account/card.ts',
  'apps/web/lib/v2/account/crawl-crumb.ts',
  'apps/web/lib/v2/account/dataset.ts',
  'apps/web/lib/v2/account/pages.ts',
  'apps/web/lib/v2/account/rows.ts',
  'apps/web/lib/v2/account/settings-dataset.ts',
  'apps/web/lib/v2/account/settings-pages.ts',
  'apps/web/lib/v2/account/full-render-view.ts',
  'apps/web/lib/v2/account/full-render.ts',
  'apps/web/lib/v2/account/deletion-link.ts',
  'apps/web/lib/v2/account/deletion-plan.ts',
  'apps/web/lib/v2/account/public-links.ts',
  'apps/web/lib/v2/account/slack-failure.ts',
  'apps/web/lib/v2/account/ticket-limits.ts',
  'apps/web/lib/v2/account/trial-consent.ts',
  'apps/web/lib/v2/account/alert-rules.ts',
  'apps/web/lib/v2/account/site-check.ts',
  'apps/web/lib/v2/agency/gates.ts',
  'apps/web/lib/v2/agency/guard.ts',
  'apps/web/lib/v2/agency/confirm-bounds.ts',
  'apps/web/lib/v2/agency/extras-bounds.ts',
  'apps/web/lib/v2/agency/extras.ts',
  'apps/web/lib/v2/agency/schedules.ts',
  'apps/web/lib/v2/agency/schedules-link-view.ts',
  'apps/web/lib/v2/agency/seats.ts',
  'apps/web/lib/v2/agency/client-reports-read.ts',
  'apps/web/lib/v2/competitors/snapshot.ts',
  'apps/web/lib/v2/monitor/alert-rules.ts',
  'apps/web/lib/v2/monitor/alert-defaults.ts',
  'apps/web/lib/v2/ops/actions.ts',
  'apps/web/lib/v2/ops/console-view.ts',
  'apps/web/lib/v2/ops/search.ts',
  'apps/web/lib/v2/reports/build-snapshot.ts',
  'apps/web/lib/v2/reports/snapshot.ts',
  'apps/web/lib/v2/reports/client-report-doc.ts',
  'apps/web/lib/v2/reports/generate.ts',
  'apps/web/lib/v2/reports/generate-doc.ts',
  'apps/web/lib/v2/reports/csv.ts',
  'apps/web/lib/v2/reports/file-name.ts',
  'apps/web/lib/v2/reports/publishable.ts',
  'apps/web/lib/v2/reports/share.ts',
  'apps/web/lib/v2/reports/share-control.ts',
  'apps/web/lib/v2/reports/share-doc.ts',
  'apps/web/lib/v2/reports/share-gone.ts',
  'apps/web/lib/v2/reports/share-proof.ts',
  'apps/web/lib/v2/reports/share-expiry.ts',
  'apps/web/lib/v2/reports/pdf.ts',
  'apps/web/lib/v2/reports/pdf-layout.ts',
  // Check data the screens read.
  'apps/web/lib/v2/pipeline/anonymous-expiry.ts',
  'apps/web/lib/v2/pipeline/big-audits.ts',
  'apps/web/lib/v2/pipeline/big-line.ts',
  'apps/web/lib/v2/pipeline/deploy-bucket.ts',
  'apps/web/lib/v2/pipeline/limits.ts',
  'apps/web/lib/v2/pipeline/rows.ts',
  'apps/web/lib/v2/pipeline/public.ts',
  'apps/web/lib/v2/pipeline/load.ts',
  'apps/web/lib/v2/pipeline/load-for.ts',
  'apps/web/lib/v2/pipeline/load-fixes.ts',
  'apps/web/lib/v2/pipeline/page-cap.ts',
  'apps/web/lib/v2/pipeline/cancel-cause.ts',
  'apps/web/lib/v2/pipeline/redeploy.ts',
  'apps/web/lib/v2/pipeline/robots-miss.ts',
  'apps/web/lib/v2/pipeline/statuses.ts',
  'apps/web/lib/v2/pipeline/keep-held.ts',
  'apps/web/lib/v2/pipeline/stream.ts',
  'apps/web/lib/v2/pipeline/account-clock.ts',
  'apps/web/lib/v2/pipeline/types.ts',
  'inngest/check-events.ts',
  // Build and visual run inputs.
  'apps/web/.env.ci',
  'apps/web/tsconfig.json',
  'tsconfig.base.json',
  '.nvmrc',
  '.github/actions/setup/**',
  '.github/workflows/scripts/next-font-retry.sh',
  '.github/workflows/scripts/dev-memory.sh',
  'apps/web/lib/build-checks.mjs',
  'apps/web/scripts/prebuild.mjs',
  'apps/web/instrumentation-client.ts',
];

/** A glob over repository-relative paths: `**` crosses directories, `*` does not. */
export function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        out += '(?:.*/)?';
        i += 2;
      } else {
        out += '.*';
        i += 1;
      }
    } else if (c === '*') {
      out += '[^/]*';
    } else if (c === '?') {
      out += '[^/]';
    } else {
      out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${out}$`);
}

const SKIP_RE = SKIP.map(globToRegExp);
const KEEP_RE = KEEP.map(globToRegExp);
const VISUAL_RE = VISUAL.map(globToRegExp);

export function skippable(path) {
  return SKIP_RE.some((re) => re.test(path)) && !KEEP_RE.some((re) => re.test(path));
}

/** The changed paths that cannot be skipped by the security jobs. */
export function forcing(files) {
  return files.filter((f) => !skippable(f));
}

export function needsSecurity(files) {
  if (files.length === 0) return true;
  return forcing(files).length > 0;
}

export function runsVisual(path) {
  return VISUAL_RE.some((re) => re.test(path));
}

/** The changed paths that run the visual jobs. */
export function forcingVisual(files) {
  return files.filter((f) => runsVisual(f));
}

export function needsVisual(files) {
  if (files.length === 0) return true;
  return forcingVisual(files).length > 0;
}

/** NUL-separated when the input holds a NUL (`git diff -z`, where a newline can be in a name), else lines. */
export function parseChanged(text) {
  return text.split(text.includes('\0') ? '\0' : '\n').filter((f) => f !== '');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = parseChanged(readFileSync(0, 'utf8'));
  const visual = needsVisual(files);
  const security = needsSecurity(files);
  if (files.length === 0) {
    console.error('no changed files read: running everything');
  } else {
    if (visual) {
      const force = forcingVisual(files);
      console.error(`${force.length} of ${files.length} changed file(s) run the visual jobs:`);
      for (const f of force) console.error(`  ${f}`);
    } else {
      console.error(`none of the ${files.length} changed file(s) is on the visual list`);
    }
    if (security) {
      const force = forcing(files);
      console.error(`${force.length} of ${files.length} changed file(s) run the security jobs:`);
      for (const f of force) console.error(`  ${f}`);
    } else {
      console.error(`all ${files.length} changed file(s) are on the skip list`);
    }
  }
  console.log(`visual=${visual}`);
  console.log(`security=${security}`);
}
