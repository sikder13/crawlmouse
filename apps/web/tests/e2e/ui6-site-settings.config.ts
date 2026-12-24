import { defineConfig, devices } from '@playwright/test';
import base from '../../playwright.config';

// Issue #518's page checks in Chrome and Firefox, on `next dev`. From the repository root:
//   pnpm --filter @crawlmouse/web exec playwright test -c tests/e2e/ui6-site-settings.config.ts
export default defineConfig({
  ...base,
  testDir: '.',
  testIgnore: [],
  testMatch: 'ui6-site-settings.spec.ts',
  outputDir: '../../test-results/ui6',
  projects: [
    { name: 'chrome', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
});
