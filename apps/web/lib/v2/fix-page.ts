/**
 * A page of a site's live fixes (issue #572). The diff ranks a site's live fixes 1 to n
 * (`reranked`, packages/engine/src/v2/diff/diff.ts), so page p is the ranks from 50(p − 1) + 1 to
 * 50p. The loader (account/fix-rows.ts) and the site page's table read the page from here.
 */
import type { Fix } from '@crawlmouse/types/v2';

export const FIXES_PER_PAGE = 50;

/**
 * What an account page's read left out of one site's fixes. A site whose fixes were all read has no
 * such record.
 */
export interface FixesLeftOut {
  /** Every live fix of the site, when there is more than one page of them; null when all were read. */
  live: number | null;
  /** Whether fixes a check verified were left out, past the FIXES_PER_PAGE read for the site. */
  proven: boolean;
}

/** How many live fixes come before page `page`. */
export const fixesBefore = (page: number): number => (page - 1) * FIXES_PER_PAGE;

/** The ranks of page `page`. */
export const ranksOfPage = (page: number): number[] =>
  Array.from({ length: FIXES_PER_PAGE }, (_, i) => fixesBefore(page) + i + 1);

export const onFixPage = (f: Pick<Fix, 'rank'>, page: number): boolean =>
  f.rank !== null && f.rank > fixesBefore(page) && f.rank <= fixesBefore(page + 1);

/** The page an address asks for with `?page=`: 1 when it names none, or not a page number. */
export function fixPageOf(query: Readonly<Record<string, string | string[] | undefined>>): number {
  const page = query.page;
  return typeof page === 'string' && /^[1-9]\d{0,3}$/.test(page) ? Number(page) : 1;
}

/** `page`, or 1 when a site of `live` fixes has no such page. */
export const pageShown = (page: number, live: number): number =>
  fixesBefore(page) < live ? page : 1;

/** How many pages `total` fixes fill, one at least. */
export const pagesOf = (total: number): number => Math.max(1, Math.ceil(total / FIXES_PER_PAGE));

/** `page`, or the last page when a list of `total` has no such page. */
export const pageWithin = (page: number, total: number): number => Math.min(page, pagesOf(total));

/** The states an open finding can be in, in the order the filter lists them. */
export const OPEN_STATES = ['open', 'reopened', 'marked_done', 'unable_to_verify'] as const;
export type OpenState = (typeof OPEN_STATES)[number];

/** The state an address asks for with `?state=`: null, every state, when it names none of them. */
export const openStateOf = (
  query: Readonly<Record<string, string | string[] | undefined>>,
): OpenState | null => OPEN_STATES.find((s) => s === query.state) ?? null;
