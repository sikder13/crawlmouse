import { writeFileSync } from 'node:fs';
import { withSentryConfig } from '@sentry/nextjs';
import { skipBuildChecks } from './lib/build-checks.mjs';
import { securityHeaders } from './lib/security/headers.mjs';

// On Vercel only: the type check and the lint are CI's there (lib/build-checks.mjs).
const SKIP_BUILD_CHECKS = skipBuildChecks(process.env);

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Only under the v2 visual harness (tests/visual/playwright.config.ts sets the variable): keep
  // every compiled preview in `next dev`, which otherwise drops pages beyond a small buffer and
  // recompiles each one the harness revisits, growing its heap on every pass until it restarts
  // mid-run. `next build` and production ignore onDemandEntries.
  ...(process.env.CRAWLMOUSE_VISUAL_HARNESS === '1'
    ? { onDemandEntries: { maxInactiveAge: 60 * 60 * 1000, pagesBufferLength: 100 } }
    : {}),
  experimental: {
    // Compile in Next's build worker. Next turns it on by default only without a custom webpack
    // config (next 15.5 dist/build/index.js: `webpackBuildWorker === undefined && !config.webpack`),
    // and this file has one, so it was off and every compilation shared one process (CTO 094).
    webpackBuildWorker: true,
    // Lower the compile's peak memory: Next turns on webpack's string interning (next 15.5
    // dist/build/webpack-build/impl.js). Off by default (S-656).
    webpackMemoryOptimizations: true,
  },
  typescript: { ignoreBuildErrors: SKIP_BUILD_CHECKS },
  eslint: { ignoreDuringBuilds: SKIP_BUILD_CHECKS },
  // typedRoutes graduated from `experimental` to a top-level key in Next 15.5; the app relies on it.
  typedRoutes: true,
  // No X-Powered-By: Next.js header (ZAP's baseline flags it; it tells a scanner what to try).
  poweredByHeader: false,
  // AI crawlers don't run JavaScript, so metadata Next streams into <body> never reaches their <head>:
  // every agent gets blocking metadata (CC-40 ruling 4; __tests__/next-config-html-limited-bots.test.ts).
  htmlLimitedBots: /.*/,
  // PostHog's same-origin proxy is the route app/ingest/[...path], which forwards no cookie.
  // skipTrailingSlashRedirect keeps PostHog's trailing-slash paths from 308-redirecting.
  skipTrailingSlashRedirect: true,
  // `/docs` has no page of its own: the help centre answers it (issue #665). Permanent, so a 308.
  async redirects() {
    return [{ source: '/docs', destination: '/help', permanent: true }];
  },
  // Security headers on every response (lib/security/headers.mjs). headers() runs at build time, so
  // the CSP reports to the Sentry project of the DSN the build was given and allows its Supabase.
  async headers() {
    return securityHeaders({
      sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
      posthogHost: process.env.NEXT_PUBLIC_POSTHOG_HOST,
      dev: process.env.NODE_ENV === 'development',
      // The deploy's environment, carried on each CSP report (S-02, docs/ops/sentry-alerts.md).
      environment: process.env.VERCEL_ENV,
    });
  },
  transpilePackages: ['@crawlmouse/engine', '@crawlmouse/types'],
  // The report PDF's fonts are read from disk when a report is made (lib/v2/reports/pdf.ts), which
  // the file tracer does not follow, so they are named for the route that makes a report and for
  // the Inngest route. The share cards read the same IBM Plex files (lib/v2/share-fonts.ts); a key
  // matches any route whose path contains it, so 'opengraph-image' names the root, blog and report
  // cards and '/og/' the v2 pages' cards.
  outputFileTracingIncludes: {
    '/api/reports': ['./lib/v2/reports/fonts/*'],
    '/api/webhooks/inngest': ['./lib/v2/reports/fonts/*'],
    'opengraph-image': ['./lib/v2/reports/fonts/IBMPlex*.ttf'],
    '/og/': ['./lib/v2/reports/fonts/IBMPlex*.ttf'],
  },
  serverExternalPackages: [
    'crawlee',
    '@crawlee/basic',
    '@crawlee/cheerio',
    '@crawlee/browser',
    '@crawlee/browser-pool',
    '@crawlee/puppeteer',
    '@crawlee/playwright',
    '@crawlee/core',
    '@crawlee/http',
    'puppeteer',
    'puppeteer-core',
    'playwright',
  ],
  webpack(config, { isServer, nextRuntime }) {
    // Allow webpack to resolve TypeScript source files imported with .js extensions
    // (ESM convention used by workspace packages like @crawlmouse/engine and inngest/).
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      '.js': ['.ts', '.tsx', '.js'],
      '.mjs': ['.mts', '.mjs'],
    };

    // Mark heavy browser-automation packages as externals so webpack does not attempt
    // to bundle them (or their optional peer puppeteer/playwright). These are only used
    // at run-time inside the Inngest worker process, not in the Next.js server bundle.
    const browserExternals = [
      'crawlee',
      '@crawlee/basic',
      '@crawlee/cheerio',
      '@crawlee/browser',
      '@crawlee/browser-pool',
      '@crawlee/puppeteer',
      '@crawlee/playwright',
      '@crawlee/core',
      '@crawlee/http',
      'puppeteer',
      'puppeteer-core',
      'playwright',
      '@playwright/test',
    ];
    const existingExternals = config.externals ?? [];
    config.externals = [
      ...(Array.isArray(existingExternals) ? existingExternals : [existingExternals]),
      ({ request }, callback) => {
        if (browserExternals.some((pkg) => request === pkg || request?.startsWith(pkg + '/'))) {
          return callback(null, 'commonjs ' + request);
        }
        callback();
      },
    ];

    if (process.env.BUILD_PHASE_FILE) {
      const phaseFile = process.env.BUILD_PHASE_FILE;
      config.plugins = config.plugins || [];
      config.plugins.push({
        apply(compiler) {
          compiler.hooks.compile.tap('BuildPhaseMemory', () => {
            const phase = !isServer
              ? 'client compile'
              : nextRuntime === 'edge'
                ? 'edge compile'
                : 'server compile';
            writeFileSync(phaseFile, phase);
          });
        },
      });
    }

    return config;
  },
};

// Wrap with withSentryConfig so the Sentry build plugin uploads source maps + creates a release
// at build time (using SENTRY_AUTH_TOKEN). Without this wrapper the runtime Sentry.init() still
// captures prod errors, but their stack traces stay minified and un-actionable. The token is only
// present in CI/Vercel builds; local builds without it skip upload gracefully (a logged warning).
// Sentry build-plugin options — exported as a named object so the guard test can assert the REAL
// resolved values (robust against source-text spellings like quoted keys or truthy non-literals,
// and against comment-blindness).
export const sentryBuildOptions = {
  org: 'nahl-technologies-inc',
  project: 'crawlmouse',
  // Source-map upload auth — env only, never a committed literal.
  authToken: process.env.SENTRY_AUTH_TOKEN,
  // Quiet during CI/Vercel builds; verbose locally so a misconfig is visible.
  silent: !process.env.CI,
  // Upload the fuller client map set for readable client-side traces.
  widenClientFileUpload: true,
  // Strip the generated .map files from the build output after upload so they are never served
  // publicly (keeps source off the CDN while Sentry still has them for symbolication).
  // A Vercel preview has no upload token, so its maps are never uploaded: generate none there, which
  // saves the memory they take (S-656, __tests__/build-memory-config.test.ts).
  sourcemaps:
    process.env.VERCEL_ENV === 'preview'
      ? { disable: true }
      : { deleteSourcemapsAfterUpload: true },
  // Don't phone home plugin telemetry to Sentry from our builds.
  telemetry: false,
  // Best-effort upload: a Sentry/CI hiccup or a missing/expired token must NEVER block a production
  // deploy. Log and continue instead of re-throwing; the first deploy's build log is checked to
  // confirm maps actually uploaded.
  errorHandler: (err) => {
    console.warn('[sentry] non-fatal build/sourcemap error:', err);
  },
};

export default withSentryConfig(nextConfig, sentryBuildOptions);
