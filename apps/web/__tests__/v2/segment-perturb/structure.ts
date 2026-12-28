import type { FixtureDataset } from '@crawlmouse/types/v2';
import { CHECKS } from '../../../lib/v2/recordings';
import type { PerturbTable } from './types';

const orphans = (d: FixtureDataset) =>
  d.page_results.filter((p) => p.check_id === CHECKS.badFirstAudit && p.is_orphan);
const page = (d: FixtureDataset, path: string) =>
  d.page_results.find((p) => p.check_id === CHECKS.badFirstAudit && p.url.endsWith(path))!;
const anchors = (d: FixtureDataset) => d.fixes.find((f) => f.type === 'generic_anchor_text')!;
const BAD = 'https://example-outfitter.com';
/** Indexing facts with nothing listed, for the 201 of its 214 pages in the sitemap; the bad site's
    check was stored without any. */
const indexing = {
  sitemap_urls: 201,
  sitemap_disallowed: { count: 0, urls: [] },
  noindex_read: 202,
  noindex_listed: { count: 0, urls: [] },
};
const moved = (d: FixtureDataset) => {
  const p = orphans(d)[0]!;
  p.final_url = `${BAD}/collections/tents`;
  p.redirect = { hops: [{ from: p.url, status: 301, location: p.final_url }], loop: false };
};

export const STRUCTURE_PERTURB: PerturbTable = {
  'structure-verdict': {
    'checks[].structure.orphan_pages': [
      {
        change: (c) => (c.structure!.orphan_pages = 8),
        expect: {
          structure: [
            'Eight pages have no links pointing at them.',
            '7 of 8 orphan pages are listed in this record.',
          ],
        },
      },
    ],
    'checks[].technical_seo.site_structure_score': [
      {
        change: (c) => (c.technical_seo!.site_structure_score = 68.2),
        expect: { structure: ['68 / 100'] },
      },
    ],
  },
  'structure-figures': {
    'checks[].structure.internal_links': [
      {
        change: (c) => (c.structure!.internal_links = 801),
        expect: { structure: ['Internal links 801'] },
      },
    ],
    'checks[].structure.js_only_pages': [
      {
        change: (c) => (c.structure!.js_only_pages = 6),
        expect: { structure: ['Six more pages are reachable only', 'JavaScript-only · 6'] },
      },
    ],
    'checks[].structure.avg_click_depth': [
      {
        change: (c) => (c.structure!.avg_click_depth = 2.7),
        expect: { structure: ['2.7 clicks'] },
      },
    ],
    'checks[].structure.hubs': [
      { change: (c) => (c.structure!.hubs = 3), expect: { structure: ['Three hub pages carry'] } },
    ],
    'checks[].structure.hub_pagerank_share': [
      {
        change: (c) => (c.structure!.hub_pagerank_share = 0.58),
        expect: { structure: ['58% of the site'] },
      },
    ],
    'checks[].structure.generic_anchor_share': [
      {
        change: (c) => (c.structure!.generic_anchor_share = 0.41),
        expect: { structure: ['41% of anchors are generic.'] },
      },
    ],
  },
  'structure-pages': {
    'checks[].coverage.pages_crawled': [
      {
        change: (c) => {
          c.coverage!.pages_crawled = 210;
          c.coverage!.templates.find((t) => t.label === 'Products')!.pages -= 4;
        },
        expect: { structure: ['Pages 210', 'Explore all 210'] },
      },
    ],
    'checks[].coverage.pages_discovered': [
      {
        change: (c) => (c.coverage!.pages_discovered = 230),
        expect: { structure: ['Tested 214 of 230 pages'] },
      },
    ],
  },
  'structure-orphans': {
    'page_results[].is_orphan': [
      {
        change: (_, d) => (page(d, '/collections/sleep').is_orphan = true),
        expect: { structure: ['/collections/sleep'] },
      },
    ],
    'page_results[].url': [
      {
        change: (_, d) => (orphans(d)[0]!.url = 'https://example-outfitter.com/products/ridge-4p'),
        expect: { structure: ['/products/ridge-4p'] },
      },
    ],
    'page_results[].links_in': [
      {
        change: (_, d) => (orphans(d)[0]!.links_in = 1),
        expect: { structure: ['/products/ridge-3p 1 sitemap.xml'] },
      },
    ],
    'page_results[].found_via': [
      {
        change: (_, d) => (orphans(d)[0]!.found_via = 'link'),
        expect: { structure: ['/products/ridge-3p 0 a link'] },
      },
    ],
    'page_results[].suggested_parent_url': [
      {
        change: (_, d) =>
          (orphans(d)[0]!.suggested_parent_url = 'https://example-outfitter.com/collections/tarps'),
        expect: { structure: ['/collections/tarps'] },
      },
    ],
    'page_results[].crawlers_reading_text': [
      {
        change: (_, d) => (orphans(d)[0]!.crawlers_reading_text = 2),
        expect: { structure: ['/collections/tents 2 of 6'] },
      },
    ],
    'page_results[].crawlers_reached': [
      {
        change: (_, d) =>
          orphans(d)
            .filter((p) => p.url.includes('/products/'))
            .forEach((p) => (p.crawlers_reached = 5)),
        expect: { structure: ['reached by 5 of 6 AI crawlers'] },
      },
    ],
    'page_results[].sitemap_lastmod': [
      {
        change: (_, d) => (orphans(d)[0]!.sitemap_lastmod = '2026-09-20'),
        expect: { structure: ['20 Sep 2026'] },
      },
    ],
  },
  'structure-indexing': {
    'checks[].coverage.indexing.sitemap_urls': [
      {
        change: (c) =>
          (c.coverage!.indexing = {
            ...indexing,
            sitemap_urls: 212,
            sitemap_disallowed: { count: 4, urls: [`${BAD}/private`] },
          }),
        expect: { structure: ['Of 212 sitemap addresses, robots.txt keeps 4 from'] },
      },
    ],
    'checks[].coverage.indexing.sitemap_disallowed.count': [
      {
        change: (c) =>
          (c.coverage!.indexing = {
            ...indexing,
            sitemap_disallowed: { count: 4, urls: [`${BAD}/private`] },
          }),
        expect: { structure: ['Of 201 sitemap addresses, robots.txt keeps 4 from'] },
      },
    ],
    'checks[].coverage.indexing.sitemap_disallowed.urls': [
      {
        change: (c) =>
          (c.coverage!.indexing = {
            ...indexing,
            sitemap_disallowed: { count: 1, urls: [`${BAD}/kept-out`] },
          }),
        expect: { structure: ['/kept-out'] },
      },
    ],
    'checks[].coverage.indexing.noindex_read': [
      {
        change: (c) => (c.coverage!.indexing = { ...indexing, noindex_read: 190 }),
        expect: { structure: ['0 of 190 homepage and sitemap pages read say noindex.'] },
      },
    ],
    'checks[].coverage.indexing.noindex_listed.count': [
      {
        change: (c) =>
          (c.coverage!.indexing = {
            ...indexing,
            noindex_listed: { count: 5, urls: [`${BAD}/hidden`] },
          }),
        expect: { structure: ['5 of 202 homepage and sitemap pages read', '/hidden and 4 more'] },
      },
    ],
    'checks[].coverage.indexing.noindex_listed.urls': [
      {
        change: (c) =>
          (c.coverage!.indexing = {
            ...indexing,
            noindex_listed: { count: 1, urls: [`${BAD}/asks-to-be-left-out`] },
          }),
        expect: { structure: ['/asks-to-be-left-out'] },
      },
    ],
    'page_results[].found_via': [
      {
        change: (_, d) => (orphans(d)[0]!.found_via = 'link'),
        expect: { structure: ['200 of 214 crawled pages are in the sitemap.'] },
      },
    ],
    'page_results[].robots_search': [
      {
        change: (_, d) =>
          (page(d, '/collections/sleep').robots_search = [
            { ua: 'Googlebot', verdict: 'disallowed_by_robots' },
            { ua: 'Bingbot', verdict: 'allowed' },
          ]),
        expect: {
          structure: ['robots.txt keeps Googlebot from 1 of 214 pages read.'],
        },
      },
    ],
    'page_results[].kind': [
      {
        change: (_, d) => (page(d, '/collections/sleep').kind = 'utility'),
        expect: {
          structure: ['robots.txt allows Bingbot and Googlebot on 213 of 213 pages read.'],
        },
      },
    ],
    'page_results[].is_html': [
      {
        change: (_, d) => (page(d, '/collections/sleep').is_html = false),
        expect: {
          structure: ['robots.txt allows Bingbot and Googlebot on 213 of 213 pages read.'],
        },
      },
    ],
    'page_results[].status_code': [
      {
        change: (_, d) => (orphans(d)[0]!.status_code = 404),
        expect: { structure: ['Of 201 sitemap pages read, 1 is missing (404 or 410).'] },
      },
    ],
    // Both are read together: a hop alone, or a final URL with no hop, is not a move.
    'page_results[].final_url': [
      {
        change: (_, d) => moved(d),
        expect: { structure: ['Of 201 sitemap pages read, 1 redirects.'] },
      },
    ],
    'page_results[].redirect': [
      {
        change: (_, d) => moved(d),
        expect: { structure: ['Of 201 sitemap pages read, 1 redirects.'] },
      },
    ],
    'page_results[].canonical_declared': [
      {
        change: (_, d) =>
          (orphans(d)[0]!.canonical_declared = { href: `${BAD}/ridge`, url: `${BAD}/ridge` }),
        expect: { structure: ['1 of 201 sitemap pages read names another address as canonical'] },
      },
    ],
  },
  'structure-pro-fixes': {
    'fixes[].title': [
      {
        change: (_, d) => (anchors(d).title = 'Rewrite the generic anchor text on 6 pages'),
        expect: { structure: ['Rewrite the generic anchor text on 6 pages'] },
      },
    ],
    'fixes[].detail': [
      {
        change: (_, d) => (anchors(d).detail = 'the four hub pages only'),
        expect: { structure: ['the four hub pages only'] },
      },
    ],
  },
};
