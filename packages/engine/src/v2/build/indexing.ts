/**
 * What the crawl read about indexing that no PageResult keeps, counted when the check is built into
 * `coverage.indexing` (issue #532): how many URLs the sitemap gave the crawl, which of them robots.txt
 * keeps a search engine from, and which of them ask not to be indexed. The rest of the indexing help
 * (status, redirects, canonicals, robots.txt on a crawled page) is read from the page rows
 * (apps/web/lib/v2/view/segment/indexing.ts). No grade and no detector reads it.
 *
 * - A sitemap URL robots.txt kept our crawler from (`robots_disallowed`) is counted when robots.txt
 *   also disallows it for a search engine. One our crawler read has a PageResult, whose
 *   `robots_search` says it.
 * - noindex is read of the homepage and the sitemap URLs: a page the site asks to have indexed. A page
 *   outside both that says noindex contradicts nothing, so it is not listed. A request that landed on
 *   another page read that page's noindex, so it is left out, as is an answer other than 200.
 */
import {
  MAX_INDEXING_URLS,
  type Coverage,
  type CrawlPage,
  type SearchRobots,
} from '@crawlmouse/types/v2';
import { SEARCH_ENGINES } from '../detectors/scope.js';
import { landedOn } from './plan.js';

type IndexingRow = Pick<
  CrawlPage,
  'url' | 'outcome' | 'status_code' | 'final_url' | 'noindex' | 'robots_search'
>;

const disallowedForOne = (verdicts: SearchRobots): boolean =>
  verdicts.some((v) => SEARCH_ENGINES.includes(v.ua) && v.verdict === 'disallowed_by_robots');

export function indexingFacts(
  homepage: string,
  /** The crawlable sitemap URLs, in canonical spelling. */
  sitemap: readonly string[],
  rows: readonly IndexingRow[],
): NonNullable<Coverage['indexing']> {
  const inSitemap = new Set(sitemap);
  const list = (of: readonly IndexingRow[]) => {
    const urls = of
      .map((r) => r.url)
      .sort((a, b) => Number(b === homepage) - Number(a === homepage) || (a < b ? -1 : 1));
    return { count: urls.length, urls: urls.filter((_, i) => i < MAX_INDEXING_URLS) };
  };
  const read = rows.filter(
    (r) =>
      r.outcome === 'fetched' &&
      r.status_code === 200 &&
      (r.url === homepage || inSitemap.has(r.url)) &&
      landedOn(r) === r.url &&
      r.noindex !== null,
  );
  return {
    sitemap_urls: inSitemap.size,
    sitemap_disallowed: list(
      rows.filter(
        (r) =>
          r.outcome === 'robots_disallowed' &&
          inSitemap.has(r.url) &&
          disallowedForOne(r.robots_search),
      ),
    ),
    noindex_read: read.length,
    noindex_listed: list(read.filter((r) => r.noindex === true)),
  };
}
