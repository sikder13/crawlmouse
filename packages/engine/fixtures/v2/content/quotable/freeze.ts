/**
 * Quotable's freeze (e1 notes 008, 017): the rules the sealed draw runs, fixed before any page is drawn.
 * `freezeRecord()` is what freeze.json holds; freeze.test.ts fails when the code no longer matches it,
 * so a rule cannot change after the freeze without a new freeze commit, and a draw made under the
 * old one stops matching. The draw script (draw.ts) refuses to run on a tree that does not match.
 *
 * The digest covers checks.ts and candidates.ts and every engine file they import at runtime
 * (closureOf), and the installed cheerio, which parses every page.
 */
import { closureOf, digestOf, versionOf } from '../../grade/guard.js';

/** The checks the draw labels: four drawn 30 firings and 30 passes each, one page a host. */
export const DRAWN = [
  'question_headings',
  'schema_with_description',
  'author_and_date',
  'opens_with_subject',
  'heading_order',
] as const;
export type Drawn = (typeof DRAWN)[number];

/** Pages drawn per check and side, and the most pages any one host gives one check's draw. */
export const PER_SIDE = 30;
export const PER_HOST = 1;

export const RULE_ENTRIES = ['v2/content/checks.ts', 'v2/content/candidates.ts'] as const;

export function freezeRecord() {
  const files = closureOf(RULE_ENTRIES);
  return {
    drawn: [...DRAWN],
    per_side: PER_SIDE,
    per_host: PER_HOST,
    files,
    rules_digest: digestOf(files),
    cheerio: versionOf('cheerio'),
  };
}
