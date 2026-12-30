/**
 * The fix list's rows by finding type (issue #595): the findings of one type that the engine records
 * once per page are one row with a page count, not one row per page. A site whose every page lacks an
 * hreflang `x-default` had 499 rows for it.
 *
 * Grouped are the types whose record is about one page, one URL or one hreflang cluster. A finding about
 * a template or a crawler has one fix for the whole of it already, with its own page count, and keeps
 * its row.
 */
import type { Fix, FixType } from '@crawlmouse/types/v2';
import { count, plural } from '../words';

type Grouped = Pick<Fix, 'type' | 'affected_pages'>;

const pages = (n: number) => `${count(n)} ${plural(n, 'page', 'pages')}`;

/** The row's title for `n` pages: the engine's title of the type (grade/outcomes.ts) in the plural. */
const TITLES: Partial<Record<FixType, (n: number) => string>> = {
  orphan_pages: (n) => `Link to ${pages(n)} from another page`,
  deep_pages: (n) => `Bring ${pages(n)} within 3 clicks of the homepage`,
  generic_anchor_text: (n) => `Use descriptive link text on ${pages(n)}`,
  // A redirecting URL may loop, so the title does not say to link to where it ends.
  redirect_chain: (n) => `Fix the redirects of ${count(n)} ${plural(n, 'URL', 'URLs')}`,
  canonical_mismatch: (n) => `Correct the canonical of ${pages(n)}`,
  hreflang_gap: (n) => `Complete the hreflang annotations of ${pages(n)}`,
};

/**
 * How many pages the group is about: the fixes, each on a page of its own, except that an hreflang
 * record is a cluster's and counts the pages it marks. A page is in one cluster. The other records'
 * `affected_pages` can count the pages that link to theirs, so it is not read.
 */
const pagesOf = (type: FixType, group: readonly Grouped[]): number =>
  type === 'hreflang_gap' ? group.reduce((n, f) => n + f.affected_pages, 0) : group.length;

/** The title of a row that stands for two or more fixes of one grouped type. */
export function groupTitle(group: readonly Grouped[]): string {
  const { type } = group[0]!;
  const title = TITLES[type];
  if (title === undefined) throw new Error(`No grouped title for ${type}`);
  return title(pagesOf(type, group));
}

/**
 * `fixes` as the list's rows: each grouped type's fixes together, where the first of them stood, and
 * every other fix alone. The fixes keep their order within a row, and the rows keep the order of their
 * first fix, so the largest effect stays first.
 */
export function groupByType<F extends Pick<Fix, 'type'>>(fixes: readonly F[]): F[][] {
  const rows: F[][] = [];
  const byType = new Map<FixType, F[]>();
  for (const f of fixes) {
    const row = byType.get(f.type);
    if (row) {
      row.push(f);
      continue;
    }
    const fresh = [f];
    rows.push(fresh);
    if (TITLES[f.type]) byType.set(f.type, fresh);
  }
  return rows;
}

/**
 * The places a grouped row holds, as its first column writes them: each run of consecutive places as a
 * range, and the runs in order with commas between them ("1–4, 171–172, 180").
 */
export function placeRanges(places: readonly number[]): string {
  const runs: [first: number, last: number][] = [];
  for (const n of [...places].sort((a, b) => a - b)) {
    const run = runs.at(-1);
    if (run && n <= run[1] + 1) run[1] = n;
    else runs.push([n, n]);
  }
  return runs.map(([first, last]) => (first === last ? `${first}` : `${first}–${last}`)).join(', ');
}
