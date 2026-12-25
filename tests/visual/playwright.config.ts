import { totalmem, userInfo } from 'node:os';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from './pw';
import { ONCE_GROUPS, ONCE_SPECS, parseOnceGroup, parsePart } from './part';

/**
 * Visual harness for the v2 design system: screenshots, layout, accessibility and motion checks
 * over the dev-only preview pages. See README.md in this folder.
 *
 * It runs `next dev` by default. With VISUAL_SERVER=start it runs `next start` on the production
 * build instead (built beforehand), with V2_PREVIEW_ON_NEXT_START=1, the one way a production build
 * serves the previews (_preview/guard.ts); the performance budgets and production.spec.ts run so.
 */
/** The dev server's heap limit: three quarters of the machine's memory (see webServer.env). */
const HEAP_MB = Math.floor((totalmem() / 1024 / 1024) * 0.75);
const PORT = Number(process.env.VISUAL_PORT ?? 3130);
const CI = Boolean(process.env.CI);
const START = process.env.VISUAL_SERVER === 'start';
/** This job's share of the preview routes (part.ts); the specs that do not loop over them run in the first. */
const PART = parsePart(process.env.VISUAL_PART);
/**
 * A `visual-once` job (CI): only the specs of this group of ONCE_SPECS. The route shards set
 * VISUAL_ROUTES_ONLY=1 and leave the ONCE_SPECS out, since the once jobs run them. Neither set, as
 * on a local run, every spec runs.
 */
const ONCE_GROUP = parseOnceGroup(process.env.VISUAL_ONCE_GROUP);
const ROUTES_ONLY = process.env.VISUAL_ROUTES_ONLY === '1';
if (ONCE_GROUP && ROUTES_ONLY)
  throw new Error('VISUAL_ONCE_GROUP and VISUAL_ROUTES_ONLY=1 exclude each other');
const ALL_SPECS = readdirSync(fileURLToPath(new URL('.', import.meta.url))).filter((f) =>
  f.endsWith('.spec.ts'),
);

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts$/,
  // The performance budget runs on its own (VISUAL_PERF=1, one worker): beside other specs it
  // would measure their load, not the page's.
  // production.spec.ts needs the production build, so it runs only with VISUAL_SERVER=start.
  testIgnore: [
    // The budgets are set for the production build: they run only on next start.
    ...(process.env.VISUAL_PERF && START ? [] : [/perf\.spec\.ts$/]),
    ...(START ? [] : [/production\.spec\.ts$/]),
    ...(ROUTES_ONLY || (PART.k > 1 && !ONCE_GROUP) ? ONCE_SPECS.map((f) => `**/${f}`) : []),
    ...(ONCE_GROUP
      ? ALL_SPECS.filter((f) => !(ONCE_GROUPS[ONCE_GROUP] as readonly string[]).includes(f)).map(
          (f) => `**/${f}`,
        )
      : []),
  ],
  // Compiles each preview route once before the tests (warm-routes.ts).
  globalSetup: './warm-routes.ts',
  timeout: 120_000,
  // One retry on CI. next dev exits once its used heap passes 80% of its limit (Next 15.5,
  // start-server.js): the requests in flight end empty and the next ones wait for a recompile. That
  // is not preventable by heap size here: measured in #352's run, next-server peaked at 11.68 GB RSS
  // on a 15.6 GB runner with 1.82 GB left, so a larger heap trades the restart for an out-of-memory
  // kill. A test caught by a restart retries inside the job, rather than the whole job re-running.
  // Not for the performance budgets: perf-retry.sh retries those itself and reads attempt 1.
  retries: CI && !process.env.VISUAL_PERF ? 1 : 0,
  workers: 2,
  fullyParallel: true,
  forbidOnly: CI,
  outputDir: '../../apps/web/test-results/visual',
  reporter: CI
    ? [
        ['list'],
        ['html', { open: 'never', outputFolder: '../../apps/web/playwright-report/visual' }],
      ]
    : 'list',
  // One file per screenshot, named by the test: tests/visual/__snapshots__/<name>.png
  snapshotPathTemplate: '{testDir}/__snapshots__/{arg}{ext}',
  // CI never writes a baseline, so a missing one fails the run. Locally a missing one is written.
  updateSnapshots: CI ? 'none' : 'missing',
  expect: {
    timeout: 15_000,
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.002,
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      stylePath: './screenshot.css',
    },
  },
  use: {
    baseURL: `http://localhost:${PORT}`,
    deviceScaleFactor: 1,
    trace: 'retain-on-failure',
  },
  // Firefox runs the signed-in surfaces only (#505): it reads computed styles. The baselines and the
  // other specs' measurements are Chromium's.
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    {
      name: 'firefox',
      testMatch: /app-surfaces\.spec\.ts$/,
      use: {
        browserName: 'firefox',
        // Firefox will not start when another user owns $HOME, as in a CI container run as root
        // with the runner's $HOME: it gets the running user's own home directory.
        launchOptions: {
          env: { ...(process.env as Record<string, string>), HOME: userInfo().homedir },
        },
      },
    },
  ],
  webServer: {
    command: START
      ? `pnpm --filter @crawlmouse/web exec next start -p ${PORT}`
      : `pnpm --filter @crawlmouse/web exec next dev -p ${PORT}`,
    cwd: '../..',
    url: `http://localhost:${PORT}/v2-preview`,
    reuseExistingServer: !CI,
    timeout: 240_000,
    stdout: 'ignore',
    stderr: 'pipe',
    // CRAWLMOUSE_VISUAL_HARNESS keeps every compiled preview in `next dev` (next.config.mjs):
    // without it the server recompiles each page the harness revisits, measured at 1.3–1.5 GB of
    // heap per pass over the 40 previews, until it restarts at 80% of its heap limit and the
    // tests in flight time out. With it, a second pass compiles nothing and the heap holds steady.
    // The heap limit is raised from Next's default of half the machine's memory to three quarters,
    // as margin. Playwright merges this over the inherited environment.
    // On next start, V2_PREVIEW_ON_NEXT_START is the flag that lets a production build serve the
    // previews (_preview/guard.ts).
    env: {
      CRAWLMOUSE_VISUAL_HARNESS: '1',
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --max-old-space-size=${HEAP_MB}`.trim(),
      ...(START ? { V2_PREVIEW_ON_NEXT_START: '1' } : {}),
    },
  },
});
