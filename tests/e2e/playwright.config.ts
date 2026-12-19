import { execFileSync } from 'node:child_process';
import { defineConfig } from './pw';

/**
 * The launch walk (CC-38 D4): one spec per journey, on the production build (`next start`) against the
 * stand-in (harness/). Run by ./run.sh, which builds, starts both servers and stops them; it is not in
 * CI (docs/specs/v2/38-launch-qa.md). The JSON results are what `golive:check --go-no-go` reads.
 */
export default defineConfig({
  testDir: '.',
  testMatch: /\d-[a-z-]+\.spec\.ts$/,
  // Journey 8 (CC-41 D7) needs a build with PostHog pointed at the stand-in; run.sh makes one and sets
  // WALK_DATA only when it is selected (`bash tests/e2e/run.sh 8-data`), so the others run as before.
  testIgnore: process.env.WALK_DATA === '1' ? [] : [/8-data-foundation\.spec\.ts$/],
  // The journeys share one database and run in order: a later one may read what an earlier made.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 180_000,
  expect: {
    timeout: 20_000,
    // As the visual harness's (tests/visual/playwright.config.ts): 0.2% of the pixels may differ.
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.002,
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
    },
  },
  outputDir: '../../apps/web/test-results/e2e',
  // Journey 9's element screenshots (issue #487): one file per name, tests/e2e/__snapshots__/<name>.png.
  // A missing baseline is written only when asked (`--update-snapshots=missing`); otherwise it fails.
  snapshotPathTemplate: '{testDir}/__snapshots__/{arg}{ext}',
  updateSnapshots: 'none',
  reporter: [['list'], ['json', { outputFile: 'results.json' }]],
  // The commit walked, and whether the tree held changes it does not name (a walk on those is stale).
  metadata: {
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    dirty: execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim() !== '',
  },
  use: {
    baseURL: process.env.WALK_BASE ?? 'http://localhost:3238',
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure',
  },
});
