import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

// The error pages' click-through (page gate step 3) on `next start` of a production build, with
// production's flags. Build first, from apps/web:
//   set -a && . ./.env.ci && set +a
//   V2_CHECKS_PUBLIC=1 V2_BILLING=1 V2_ACCOUNT_DOOR=1 \
//   V2_HIDE_FEATURES=nojs:coming,rendering:coming,agency_white_label:coming,agency_domain:coming pnpm build
//   pnpm exec playwright test -c tests/e2e/error-pages.config.ts
// `next start` reads the same variables at run time, so keep them in the environment.
const PORT = 3210;

export default defineConfig({
  testDir: '.',
  testMatch: 'error-pages.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}` },
  webServer: {
    command: `pnpm exec next start -p ${PORT}`,
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    // The signed-in error screen is reached through its preview (error-pages.spec.ts says why).
    env: { V2_PREVIEW_ON_NEXT_START: '1' },
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } },
    },
    { name: 'phone', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 } } },
  ],
});
