/**
 * Writes freeze.json. Run from packages/engine, and commit it alone: that commit is the freeze, and
 * its sha names the draw.
 *   pnpm --filter @crawlmouse/engine exec tsx fixtures/v2/content/quotable/write-freeze.ts
 */
import { writeFileSync } from 'node:fs';
import { freezeRecord } from './freeze.js';

writeFileSync(
  new URL('./freeze.json', import.meta.url),
  `${JSON.stringify(freezeRecord(), null, 2)}\n`,
);
