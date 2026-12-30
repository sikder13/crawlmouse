import base from './playwright.config';
import { defineConfig } from './pw';

/**
 * The harness without the warm-up of every preview route, for a hand run that opens a few of them.
 * Every other setting is playwright.config.ts's, so a picture is drawn the same way. On a 16 GB runner
 * the full warm-up passes `next dev`'s memory threshold and the server restarts before the mail
 * previews are reached (S-660). CI does not use this file.
 *
 *   pnpm --filter @crawlmouse/web exec playwright test -c ../../tests/visual/no-warm-up.config.ts visual.spec.ts --project=chromium -g "Mail: Alert"
 */
export default defineConfig({ ...base, globalSetup: undefined });
