import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  // v1-keep.spec.ts and login.spec.ts run on a production build through their own configs
  // (tests/e2e/v1-keep.config.ts, tests/e2e/login.config.ts).
  testIgnore: ['v1-keep.spec.ts', 'login.spec.ts'],
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
  },
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // Issues #515, #517 and #519 ask for their changes in both browsers.
    {
      name: 'firefox',
      testMatch: [
        'monitoring-group.spec.ts',
        'ui3-fix-workspace.spec.ts',
        'ui7-cancel-confirm.spec.ts',
      ],
      use: { ...devices['Desktop Firefox'] },
    },
  ],
});
