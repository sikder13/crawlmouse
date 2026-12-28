// Decides which of CI's gated jobs run for a branch. It gives two answers.
//
// `visual` decides the visual jobs (visual-shard, visual-once, visual-production-build,
// visual-performance and visual-production-checks). They run when any file the branch changed
// matches a VISUAL pattern below: screen code, styles, copy, fixtures, snapshots and the visual
// harness, the install and gate files, and the shared engine, types and timing packages. A branch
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
