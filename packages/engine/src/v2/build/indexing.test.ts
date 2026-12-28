/**
 * `coverage.indexing` (issue #532), built from worker rows: each fact on a page that should be listed
 * and on one that should not.
 */
import { describe, expect, it } from 'vitest';
import {
  CrawlPageSchema,
  MAX_INDEXING_URLS,
  type CrawlPage,
  type SearchRobots,
} from '@crawlmouse/types/v2';
import { crawlRow, oneBatchBuild } from '../../../fixtures/v2/build/rows.js';
import { buildCheck } from './build.js';
import type { BuildInput } from './types.js';

const HOME = 'https://indexing.test';
const at = (path: string) => `${HOME}${path}`;

const ok = (path: string, noindex: boolean | null = false): CrawlPage => ({
  ...crawlRow({ url: at(path), outcome: 'fetched', status: 200 }),
  noindex,
});
const robots = (google: string, bing: string) =>
  [
    { ua: 'Googlebot', verdict: google },
    { ua: 'Bingbot', verdict: bing },
  ] as SearchRobots;
/** A URL robots.txt keeps our crawler from, with what it says to each search engine. */
const keptOut = (path: string, google: string, bing: string): CrawlPage =>
  CrawlPageSchema.parse({
    ...crawlRow({ url: at(path), outcome: 'robots_disallowed' }),
    robots_search: robots(google, bing),
  });

/** The built check's facts; every row but the homepage and `linked` is a sitemap URL. */
function facts(rows: CrawlPage[], linked: string[] = []) {
  const input: BuildInput = oneBatchBuild(HOME, rows);
  const notListed = new Set(linked.map(at));
  return buildCheck({ ...input, seeds: input.seeds.filter((s) => !notListed.has(s.url)) }).check
    .coverage!.indexing!;
}
const NO = 'disallowed_by_robots';

describe('sitemap_urls', () => {
  it('counts the sitemap URLs given to the crawl, and is 0 when the sitemap gave none', () => {
    expect(facts([ok(''), ok('/a'), ok('/b')]).sitemap_urls).toBe(2);
    expect(facts([ok(''), ok('/a')], ['/a']).sitemap_urls).toBe(0);
  });
});

describe('sitemap_disallowed', () => {
  it('lists a sitemap URL robots.txt keeps a search engine from', () => {
    expect(
      facts([ok(''), keptOut('/both', NO, NO), keptOut('/bing', 'allowed', NO)]).sitemap_disallowed,
    ).toEqual({ count: 2, urls: [at('/bing'), at('/both')] });
  });

  it('does not list one only our crawler is kept from, or one the sitemap does not list', () => {
    expect(
      facts([ok(''), keptOut('/ours', 'allowed', 'allowed'), keptOut('/cart', NO, NO)], ['/cart'])
        .sitemap_disallowed,
    ).toEqual({ count: 0, urls: [] });
  });
});

describe('noindex', () => {
  it('lists the homepage first, then the sitemap URLs that ask not to be indexed', () => {
    const f = facts([ok('', true), ok('/b', true), ok('/a', true), ok('/fine')]);
    expect(f.noindex_read).toBe(4);
    expect(f.noindex_listed).toEqual({ count: 3, urls: [HOME, at('/a'), at('/b')] });
  });

  it('does not list an indexable page, or a noindex page the sitemap does not list', () => {
    const f = facts([ok(''), ok('/fine'), ok('/thanks', true)], ['/thanks']);
    expect(f.noindex_read).toBe(2);
    expect(f.noindex_listed).toEqual({ count: 0, urls: [] });
  });

  it('counts a page as read only when its own noindex was read', () => {
    const moved: CrawlPage = {
      ...crawlRow({ url: at('/old'), outcome: 'fetched', status: 200, final_url: at('/new') }),
      noindex: true,
    };
    const gone: CrawlPage = {
      ...crawlRow({ url: at('/gone'), outcome: 'fetched', status: 404 }),
      noindex: true,
    };
    const f = facts([ok(''), ok('/partly', null), moved, gone]);
    expect(f.noindex_read).toBe(1);
    expect(f.noindex_listed.count).toBe(0);
  });

  it('reads a page served at its own address with a trailing slash as that page', () => {
    const slash: CrawlPage = {
      ...crawlRow({ url: at('/about'), outcome: 'fetched', status: 200, final_url: at('/about/') }),
      noindex: true,
    };
    expect(facts([ok(''), slash]).noindex_listed.urls).toEqual([at('/about')]);
  });

  it(`keeps ${MAX_INDEXING_URLS} URLs and the whole count`, () => {
    const many = Array.from({ length: MAX_INDEXING_URLS + 3 }, (_, i) => ok(`/n${i}`, true));
    const f = facts([ok(''), ...many]).noindex_listed;
    expect(f.count).toBe(MAX_INDEXING_URLS + 3);
    expect(f.urls).toHaveLength(MAX_INDEXING_URLS);
  });
});
