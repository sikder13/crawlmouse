import { fileURLToPath } from 'node:url';
import { defineConfig } from './pw';
import base from './playwright.config';

/**
 * Issue #536's check, run by hand: agency-check.spec.ts in Chromium and in Firefox, with a
 * screenshot of each state in apps/web/test-results/agency-check, and in Chromium the committed
 * baselines of the agency previews. See README.md.
 */
export default defineConfig({
  ...base,
  // Only the agency's routes are opened, so the harness's warm-up of every preview is left out.
  globalSetup: undefined,
  workers: 3,
  retries: 0,
  reporter: 'list',
  metadata: {
    agencyShots: fileURLToPath(
      new URL('../../apps/web/test-results/agency-check', import.meta.url),
    ),
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
      testMatch: ['agency-check.spec.ts', 'visual.spec.ts'],
      grep: /agency screens|Final-Ag-|Clients?, |Client reports, |Loading, /,
    },
    { name: 'firefox', use: { browserName: 'firefox' }, testMatch: 'agency-check.spec.ts' },
  ],
});
