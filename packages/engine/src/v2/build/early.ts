/**
 * The fixes one crawl batch already shows, for the waiting screen while the rest of the crawl runs.
 *
 * Only two detectors are asked: canonical mismatches and redirect chains. A `detected` verdict of
 * theirs rests on what pages of this batch answered, so pages read later do not take it back in the
 * ordinary case. The others judge the whole crawl (an orphan is a page nothing links to, and depth
 * and anchor weight move as pages are read), so a batch cannot answer for them.
 *
 * The records are the structure detectors' own, so a fix here has the fingerprint and the title the
 * built check gives it. The build stays the only source of the result: nothing here is stored.
 */
import type { CrawlBatchResult, CrawlPage, FixSection, PageResult } from '@crawlmouse/types/v2';
import { templateKeyFor } from '../../analysis/template-key.js';
import { detectCanonicalMismatch } from '../detectors/canonical-mismatch.js';
import { subjectOfKey } from '../detectors/fingerprint.js';
import { detectRedirectChains } from '../detectors/redirect-chains.js';
import type { DetectorInput } from '../detectors/types.js';
import { FIX_SECTION } from '../diff/subjects.js';
import { titleOf } from '../grade/outcomes.js';

export interface EarlyFinding {
  fingerprint: string;
  title: string;
  section: FixSection;
  /** Pages of this batch the fix is about; the whole crawl can hold more. */
  affected_pages: number;
}

type EarlyBatch = Pick<CrawlBatchResult, 'pages' | 'link_edges'>;

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The rows by URL, the first of each: the detectors refuse a URL listed twice. */
function firstOfEach(rows: readonly CrawlPage[]): CrawlPage[] {
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.url) && !!seen.add(r.url));
}

/**
 * A row as the detectors read a page. What only the whole check can say (depth, inbound links, the
 * page's kind, the crawler tests) is left at its empty value: neither detector here reads it.
 */
function pageOf(r: CrawlPage, status_code: number): PageResult {
  return {
    check_id: r.check_id,
    url: r.url,
    template_key: templateKeyFor(r.url),
    kind: 'content',
    status_code,
    depth: null,
    links_in: 0,
    links_out: r.links_out ?? 0,
    pagerank_share: null,
    is_orphan: false,
    js_only: false,
    found_via: 'link',
    sitemap_lastmod: null,
    suggested_parent_url: null,
    sampled: false,
    without_js: null,
    crawlers_reached: null,
    crawlers_reading_text: null,
    content_failures: null,
    final_url: r.final_url,
    redirect: r.redirect,
    canonical_declared: r.canonical_declared,
    hreflang: r.hreflang,
    content_simhash: r.content_simhash,
    is_html: r.is_html,
    links_read: r.links_read,
    robots_search: r.robots_search,
    title: r.title,
    meta_description: r.meta_description,
  };
}

/** The fixes `batch` shows, those about the most pages first, then by title. */
export function earlyFindings(batch: EarlyBatch): EarlyFinding[] {
  const pages = firstOfEach(batch.pages.filter((r) => r.outcome === 'fetched')).flatMap((r) =>
    r.status_code === null ? [] : [pageOf(r, r.status_code)],
  );
  if (pages.length === 0) return [];
  const read = new Set(pages.map((p) => p.url));
  const input: DetectorInput = {
    // No coverage: the crawl is not over, so the detectors take nothing as proven absent.
    check: { status: 'running', coverage: null },
    page_cap: pages.length,
    homepage_url: pages[0]!.url,
    pages,
    edges: batch.link_edges,
    disallowed: firstOfEach(
      batch.pages.filter((r) => r.outcome === 'robots_disallowed' && !read.has(r.url)),
    ).map((r) => ({ url: r.url, robots_search: r.robots_search })),
    previous_coverage: null,
    client_rendered: { homepage: false, templates: [] },
  };
  return [...detectCanonicalMismatch(input), ...detectRedirectChains(input)]
    .filter((d) => d.state === 'detected')
    .map((d) => ({
      fingerprint: d.fingerprint,
      title: titleOf(d.type, subjectOfKey(d.key), d.conditions),
      section: FIX_SECTION[d.type],
      affected_pages: d.affected_urls.length,
    }))
    .sort((a, b) => b.affected_pages - a.affected_pages || byText(a.title, b.title));
}
