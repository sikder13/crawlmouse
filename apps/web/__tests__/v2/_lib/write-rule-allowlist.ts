/**
 * Writes `docs/design/v2/rule-allowlist.json` from the tree on disk, keeping its `description` and
 * `notes`. Run it after removing offenders, so each `maxCount` is tightened to what is left:
 *
 *   pnpm --filter @crawlmouse/web exec tsx __tests__/v2/_lib/write-rule-allowlist.ts
 *
 * The guard test fails on a new offender whatever this writes; read the diff before committing it.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { ALLOWLIST_PATH, generate, readAllowlist, type Allowlist } from './rule-guard';

const FIRST: Allowlist = {
  description:
    'The v1 markers and v2 rule breaks in source on the day the guard was added (issue #423), per rule and file. apps/web/__tests__/v2/v1-leftovers-guard.test.ts fails on a new file/rule pair, on more hits than maxCount, on a maxCount above the count on disk, and on an entry whose file is gone, so this list can only shrink. Entries with `approved` are exceptions the issue names as approved, not to fix.',
  notes: [
    {
      file: 'apps/web/lib/v2/copy/product.ts',
      what: "The Product page's chapter numbering, n: '01' to '04' (rule 10 forbids 01/02/03 numbering).",
      status: 'Owner decision pending. Not a guard failure and not changed by this phase.',
    },
  ],
  entries: [],
};

const previous = existsSync(ALLOWLIST_PATH) ? readAllowlist() : FIRST;
const next = generate(previous);
writeFileSync(ALLOWLIST_PATH, `${JSON.stringify(next, null, 2)}\n`);
console.log(`wrote ${next.entries.length} entries to ${ALLOWLIST_PATH}`);
