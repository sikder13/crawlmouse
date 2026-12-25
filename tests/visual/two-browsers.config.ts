import base from './playwright.config';
import { defineConfig } from './pw';

/**
 * The phone checks of #534 and the Feedback form's, in Chromium and Firefox. Run by hand: CI runs
 * the harness in Chromium only. It opens four previews, so it skips the warm-up of every route.
 *
 *   pnpm --filter @crawlmouse/web exec playwright test -c ../../tests/visual/two-browsers.config.ts
 */
export default defineConfig({
  ...base,
  testMatch: ['mobile-polish.spec.ts', 'feedback-form.spec.ts'],
  globalSetup: undefined,
  outputDir: '../../apps/web/test-results/two-browsers',
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
  ],
});
