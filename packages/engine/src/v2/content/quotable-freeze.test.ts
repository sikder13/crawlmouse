/** fixtures/v2/content/quotable/freeze.ts: the rules match the freeze: any change to them after it fails here until a new freeze is committed. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CANDIDATE_CHECKS } from './candidates.js';
import { CONTENT_CHECKS } from './checks.js';
import { DRAWN, freezeRecord } from '../../../fixtures/v2/content/quotable/freeze.js';

const frozen = JSON.parse(
  readFileSync(
    new URL('../../../fixtures/v2/content/quotable/freeze.json', import.meta.url),
    'utf8',
  ),
);

describe('the Quotable freeze', () => {
  it('the rule code, the files it imports and cheerio are the ones frozen', () => {
    expect(freezeRecord()).toEqual(frozen);
  });

  it('covers both rule modules and the reader they read pages with', () => {
    for (const f of ['v2/content/checks.ts', 'v2/content/candidates.ts', 'v2/content/read.ts']) {
      expect(frozen.files).toContain(f);
    }
  });

  it('draws only checks that exist, and none of them is scored', () => {
    for (const c of DRAWN) {
      const def =
        (CONTENT_CHECKS as Record<string, { scored: boolean }>)[c] ??
        (CANDIDATE_CHECKS as Record<string, { scored: boolean }>)[c];
      expect(def, c).toBeDefined();
      expect(def!.scored, c).toBe(false);
    }
  });
});
