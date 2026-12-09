import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

// The sign-in landing (Continue) and Check email's resend on `next start` of a production build,
// with production's flags. Build first, from apps/web:
//   set -a && . ./.env.ci && set +a
//   V2_CHECKS_PUBLIC=1 V2_BILLING=1 V2_ACCOUNT_DOOR=1 \
//   V2_HIDE_FEATURES=nojs:coming,rendering:coming,agency_white_label:coming,agency_domain:coming pnpm build
//   pnpm exec playwright test -c tests/e2e/door-landing.config.ts
// `next start` reads the same variables at run time, so keep them in the environment. The server's
// answers are given by the spec (`page.route`), so no link is spent and no database is read.
const PORT = 3212;

export default defineConfig({
  testDir: '.',
  testMatch: 'door-landing.e2e.ts',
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
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } },
    },
    { name: 'phone', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 } } },
  ],
});
