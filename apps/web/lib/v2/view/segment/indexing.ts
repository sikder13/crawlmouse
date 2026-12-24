/**
 * Indexing help on the Site structure page (issue #532): what the audit read that can keep a page out
 * of search, and the next step for each. It reads the check's own record alone: robots.txt's verdicts
 * for the search engines, which pages the sitemap lists, each page's status, redirects and canonical,
 * and the noindex facts the build keeps (`coverage.indexing`). No row says whether a search engine has
 * indexed a page: the audit has no search engine's data, and `INDEXING_SUB` says so on the screen.
 *
 * Each row passes, asks for something, or says what was not read. A page our crawler was refused
 * (403, 429, 5xx) is not counted as broken: a search engine may be served it. The counts are over the
 * page rows this record holds.
 */
import type { Check, PageResult } from '@crawlmouse/types/v2';
import type { PillState } from '../../../../components/v2/pill-states';
import { listOf } from '../../format';
import { count, plural } from '../../words';
import { isMissing, isOtherError, redirected } from './broken';
import { linkSpelling, shortList } from './links-facts';

export const INDEXING_HEADING = 'What could keep your pages out of search';
export const INDEXING_SUB =
  'Read from robots.txt, the sitemap and the pages this audit crawled. It does not show whether a search engine has indexed a page.';
export const NOTHING_TO_DO = 'Nothing to do.';

/** The most addresses a row names; it says how many more there are. */
const EXAMPLES = 3;

export type IndexingCheckKey = 'sitemap' | 'robots' | 'noindex' | 'answers' | 'canonical';

export interface IndexingRow {
  key: IndexingCheckKey;
  name: string;
  status: { state: Extract<PillState, 'ok' | 'warn' | 'bad' | 'unverified'>; label: string };
  /** What the audit read, with its counts. */
  found: string;
  /** "/a, /b, /c and 4 more"; null when the row names no page. */
  pages: string | null;
  next: string;
}

export interface IndexingView {
  heading: string;
  sub: string;
  rows: IndexingRow[];
}

const PASS = { state: 'ok', label: 'Passes' } as const;
const FIX = { state: 'bad', label: 'Fix this' } as const;
const REVIEW = { state: 'warn', label: 'Check this' } as const;
const NOT_READ = { state: 'unverified', label: 'Not measured' } as const;

const RERUN = 'Run a new audit to measure it.';

const pagesWord = (n: number) => `${count(n)} ${plural(n, 'page', 'pages')}`;
const sitemapPages = (n: number) => `${count(n)} sitemap ${plural(n, 'page', 'pages')}`;

function pathOf(url: string): string {
  const u = new URL(url);
  return `${u.pathname}${u.search}`;
}

/** The first EXAMPLES of `urls` as paths, and how many of `total` are not named. */
function named(urls: readonly string[], total: number = urls.length): string | null {
  const { shown } = shortList(urls, EXAMPLES);
  if (shown.length === 0) return null;
  const paths = shown.map(pathOf).join(', ');
  return total > shown.length ? `${paths} and ${count(total - shown.length)} more` : paths;
}

/** Where the page's request ended, when that is another page than the one asked for. */
const movedAway = (p: PageResult): boolean =>
  (p.status_code >= 300 && p.status_code < 400) ||
  (redirected(p) && p.final_url !== null && linkSpelling(p.final_url) !== linkSpelling(p.url));

const inSitemap = (p: PageResult): boolean => p.found_via === 'sitemap';
const served = (p: PageResult): boolean => p.status_code === 200 && p.is_html && !movedAway(p);

function sitemapRow(check: Check, pages: readonly PageResult[]): IndexingRow {
  const row = { key: 'sitemap', name: 'A sitemap lists your pages', pages: null } as const;
  const listed = check.coverage?.indexing?.sitemap_urls;
  const crawled = pages.filter(inSitemap).length;
  if (listed === undefined && crawled === 0) {
    return {
      ...row,
      status: NOT_READ,
      found: 'This audit did not record what the sitemap lists.',
      next: RERUN,
    };
  }
  if (listed === 0) {
    return {
      ...row,
      status: REVIEW,
      found: 'The audit read no address on this host from a sitemap.',
      next: 'Publish a sitemap at /sitemap.xml that lists the pages you want found, and name it in robots.txt with a Sitemap line.',
    };
  }
  return {
    ...row,
    status: PASS,
    // A check stored before `coverage.indexing` knows only the sitemap pages it holds a row for.
    found:
      listed === undefined
        ? `The audit read ${pagesWord(crawled)} that the sitemap lists.`
        : `The sitemap gave this audit ${count(listed)} ${plural(listed, 'address', 'addresses')}.`,
    next: NOTHING_TO_DO,
  };
}

/**
 * robots.txt and the search engines: a page the audit read that robots.txt keeps an engine from, when
 * it is a content page or the sitemap lists it, and the sitemap URLs our crawler was kept from too.
 */
function robotsRow(check: Check, pages: readonly PageResult[]): IndexingRow {
  const row = { key: 'robots', name: 'robots.txt lets search engines in' } as const;
  const asked = pages.filter((p) => served(p) && (p.kind === 'content' || inSitemap(p)));
  const allowed = asked.filter(
    (p) => p.robots_search.length > 0 && p.robots_search.every((r) => r.verdict === 'allowed'),
  );
  const engines = new Set<string>();
  const blocked = asked.filter((p) => {
    const by = p.robots_search.filter((r) => r.verdict === 'disallowed_by_robots');
    by.forEach((r) => engines.add(r.ua));
    return by.length > 0;
  });
  const unread = check.coverage?.indexing?.sitemap_disallowed ?? { count: 0, urls: [] };
  if (blocked.length + unread.count > 0) {
    const parts = [
      ...(blocked.length
        ? [`robots.txt keeps ${listOf([...engines].sort())} from ${pagesWord(blocked.length)}.`]
        : []),
      ...(unread.count
        ? [
            `The sitemap lists ${pagesWord(unread.count)} that robots.txt keeps a search engine from.`,
          ]
        : []),
    ];
    return {
      ...row,
      status: FIX,
      found: parts.join(' '),
      pages: named([...blocked.map((p) => p.url), ...unread.urls], blocked.length + unread.count),
      next: 'Remove the Disallow rule that covers a page you want found. If the block is deliberate, take the page out of the sitemap.',
    };
  }
  if (allowed.length === 0) {
    return {
      ...row,
      status: NOT_READ,
      found: 'This audit has no full robots.txt reading for the search engines on a page it read.',
      pages: null,
      next: 'Check that /robots.txt opens in a browser, then run a new audit.',
    };
  }
  const tested = new Set(allowed.flatMap((p) => p.robots_search.map((r) => r.ua)));
  return {
    ...row,
    status: PASS,
    found: `robots.txt allows ${listOf([...tested].sort())} on ${pagesWord(allowed.length)}.`,
    pages: null,
    next: NOTHING_TO_DO,
  };
}

function noindexRow(check: Check): IndexingRow {
  const row = { key: 'noindex', name: 'Pages you list allow indexing' } as const;
  const facts = check.coverage?.indexing;
  if (!facts || facts.noindex_read === 0) {
    return {
      ...row,
      status: NOT_READ,
      found: facts
        ? 'The audit could not read the homepage or a sitemap page in full.'
        : 'This audit did not record noindex.',
      pages: null,
      next: RERUN,
    };
  }
  const { count: n, urls } = facts.noindex_listed;
  const read = pagesWord(facts.noindex_read);
  if (n === 0) {
    return {
      ...row,
      status: PASS,
      found: `No noindex on the ${read} read from the homepage and the sitemap.`,
      pages: null,
      next: NOTHING_TO_DO,
    };
  }
  return {
    ...row,
    status: FIX,
    found: `${count(n)} of ${read} read from the homepage and the sitemap ${plural(n, 'says', 'say')} noindex, which asks search engines to leave ${plural(n, 'it', 'them')} out.`,
    pages: named(urls, n),
    next: 'Remove noindex from the robots meta tag or the X-Robots-Tag header. If it is deliberate, take the page out of the sitemap.',
  };
}

function answersRow(pages: readonly PageResult[]): IndexingRow {
  const row = { key: 'answers', name: 'Sitemap addresses open a page' } as const;
  const judged = pages.filter((p) => inSitemap(p) && (!isOtherError(p) || movedAway(p)));
  if (judged.length === 0) {
    return {
      ...row,
      status: NOT_READ,
      found: 'The audit read no sitemap page.',
      pages: null,
      next: 'Publish a sitemap, or check that its pages open, then run a new audit.',
    };
  }
  const missing = judged.filter(isMissing);
  const moved = judged.filter((p) => !isMissing(p) && movedAway(p));
  const wrong = [...missing, ...moved];
  if (wrong.length === 0) {
    return {
      ...row,
      status: PASS,
      found: `${sitemapPages(judged.length)} read, none missing or redirected.`,
      pages: null,
      next: NOTHING_TO_DO,
    };
  }
  const parts = [
    ...(missing.length
      ? [`${count(missing.length)} ${plural(missing.length, 'is', 'are')} missing (404 or 410)`]
      : []),
    ...(moved.length
      ? [`${count(moved.length)} ${plural(moved.length, 'redirects', 'redirect')}`]
      : []),
  ];
  return {
    ...row,
    status: missing.length ? FIX : REVIEW,
    found: `Of ${sitemapPages(judged.length)} read, ${parts.join(' and ')}.`,
    pages: named(wrong.map((p) => p.url)),
    next: 'List only addresses that open a page: remove the missing ones, and replace a redirected one with the address it ends at.',
  };
}

function canonicalRow(pages: readonly PageResult[]): IndexingRow {
  const row = { key: 'canonical', name: 'Sitemap pages are their own canonical' } as const;
  // Read, and either no canonical or one that resolves to an address.
  const judged = pages.filter(
    (p) =>
      inSitemap(p) &&
      served(p) &&
      p.canonical_declared !== null &&
      (p.canonical_declared.href === null || p.canonical_declared.url !== null),
  );
  if (judged.length === 0) {
    return {
      ...row,
      status: NOT_READ,
      found: 'The audit read no canonical on a sitemap page.',
      pages: null,
      next: 'Publish a sitemap, or check that its pages open, then run a new audit.',
    };
  }
  const elsewhere = judged.filter((p) => {
    const to = p.canonical_declared!.url;
    return to !== null && linkSpelling(to) !== linkSpelling(p.url);
  });
  if (elsewhere.length === 0) {
    return {
      ...row,
      status: PASS,
      found: `${sitemapPages(judged.length)} read, none naming another address as canonical.`,
      pages: null,
      next: NOTHING_TO_DO,
    };
  }
  const n = elsewhere.length;
  return {
    ...row,
    status: REVIEW,
    found: `${count(n)} of ${sitemapPages(judged.length)} read ${plural(n, 'names', 'name')} another address as canonical, which asks search engines to index that one instead.`,
    pages: named(elsewhere.map((p) => p.url)),
    next: 'List the canonical address in the sitemap. If the page should be found itself, point its canonical at its own address.',
  };
}

/** The indexing rows of `check`, whose page rows are `pages`. */
export function indexingView(check: Check, pages: readonly PageResult[]): IndexingView {
  return {
    heading: INDEXING_HEADING,
    sub: INDEXING_SUB,
    rows: [
      robotsRow(check, pages),
      noindexRow(check),
      sitemapRow(check, pages),
      answersRow(pages),
      canonicalRow(pages),
    ],
  };
}
