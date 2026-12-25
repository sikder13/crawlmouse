import { defineConfig, devices } from '@playwright/test';
import base from '../../playwright.config';

/** Issue #516's report actions in Chrome and in Firefox. The main config runs them in Chrome only. */
export default defineConfig({
  ...base,
  testDir: '.',
  outputDir: '../../test-results/ui4',
  testMatch: 'ui4-report-actions.spec.ts',
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
});
