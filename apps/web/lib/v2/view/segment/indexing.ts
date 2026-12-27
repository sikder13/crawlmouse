/**
 * Indexing help on the Site structure page (issue #532): what the audit read that can keep a page out
 * of search, and the next step for each. It reads the check's own record alone: robots.txt's verdicts
 * for the search engines, which pages the sitemap lists, each page's status, redirects and canonical,
 * and the noindex facts the build keeps (`coverage.indexing`). No row says whether a search engine has
 * indexed a page: the audit has no search engine's data, and `INDEXING_SUB` says so on the screen.
 *
 * Each row passes, asks for something, or says what was not read. A page our crawler was refused
 * (403, 429, 5xx) is not counted as broken: a search engine may be served it. A count is said with
 * what it is out of. The counts are over the page rows this record holds: a stored check holds one
 * for each page crawled.
 */
import type { Check, PageResult } from '@crawlmouse/types/v2';
import { listOf } from '../../format';
import { count, plural } from '../../words';
import type { PillState } from '../result';
import { isMissing, isOtherError, redirected } from './broken';
import { linkSpelling, LIST_MAX, shortList } from './links-facts';

export const INDEXING_HEADING = 'What could keep your pages out of search';
/** The heading when each check passes. */
export const INDEXING_CLEAR = 'Nothing found that could keep your pages out of search';
export const INDEXING_SUB =
  'Read from robots.txt, the sitemap and the pages this audit crawled. It does not show whether a search engine has indexed a page.';
/** Said once, above the table, when each check passes. */
export const NOTHING_TO_DO = 'Nothing to do.';

/**
 * The share of the crawled pages the sitemap must list for its check to pass: more than this. Under
 * 1, since a site has pages it does not want found (a cart, tag pages), which a sitemap leaves out.
 */
export const SITEMAP_SHARE = 0.8;

/** The most addresses a row names; it says how many more there are. */
const EXAMPLES = 3;
/** The most pages left out of the sitemap that the row lists; it says when there are more. */
const LEFT_OUT_MAX = 100;

export type IndexingCheckKey = 'sitemap' | 'robots' | 'noindex' | 'answers' | 'canonical';

/** A crawled page the row links to: its path is the link's text. */
export interface PageLink {
  path: string;
  href: string;
}

/** The crawled pages the sitemap leaves out. */
export interface LeftOutPages {
  shown: PageLink[];
  /** Behind the disclosure. */
  rest: PageLink[];
  /** "and 142 more", the disclosure's words; null when `shown` is all of them. */
  more: string | null;
  /** "The first 100 of 4,990 are listed."; null when all are. */
  unlisted: string | null;
}

export interface IndexingRow {
  key: IndexingCheckKey;
  name: string;
  status: { state: Extract<PillState, 'ok' | 'warn' | 'bad' | 'unverified'>; label: string };
  /** What the audit read: each count with what it is out of. */
  found: string;
  /** "/a, /b, /c and 4 more"; null when the row names no page. */
  pages: string | null;
  /** The sitemap row's pages when it asks for something; null on any other. */
  leftOut: LeftOutPages | null;
  /** Null on a row that passes. */
  next: string | null;
}

export interface IndexingView {
  heading: string;
  sub: string;
  /** NOTHING_TO_DO when each check passes; else null. */
  summary: string | null;
  rows: IndexingRow[];
}

const PASS = { state: 'ok', label: 'Passes' } as const;
const FIX = { state: 'bad', label: 'Fix this' } as const;
const REVIEW = { state: 'warn', label: 'Check this' } as const;
/** The sitemap row at or under SITEMAP_SHARE: a site may leave pages out on purpose. */
const WORTH_CHECKING = { state: 'warn', label: 'worth checking' } as const;
const NOT_READ = { state: 'unverified', label: 'Not measured' } as const;

const PUBLISH =
  'Publish a sitemap at /sitemap.xml that lists the pages you want found, and name it in robots.txt with a Sitemap line.';

const pagesWord = (n: number) => plural(n, 'page', 'pages');
const sitemapPages = (n: number) => `${count(n)} sitemap ${pagesWord(n)} read`;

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

/** `left` as the row lists it: the content pages that open first, as those belong in a sitemap. */
function leftOutPages(left: readonly PageResult[]): LeftOutPages {
  const belongs = (p: PageResult) => served(p) && p.kind === 'content';
  const links = [...left.filter(belongs), ...left.filter((p) => !belongs(p))].map((p) => ({
    path: pathOf(p.url),
    href: p.url,
  }));
  const listed = shortList(links, LEFT_OUT_MAX).shown;
  const { shown, rest } = shortList(listed, LIST_MAX);
  return {
    shown,
    rest,
    more: rest.length ? `and ${count(links.length - shown.length)} more` : null,
    unlisted:
      links.length > listed.length
        ? `The first ${count(listed.length)} of ${count(links.length)} are listed.`
        : null,
  };
}

/** The crawled pages against the sitemap: how many of them it lists, and those it leaves out. */
function sitemapRow(check: Check, pages: readonly PageResult[]): IndexingRow {
  const row = {
    key: 'sitemap',
    name: 'A sitemap lists your pages',
    pages: null,
    leftOut: null,
  } as const;
  if (pages.length === 0) {
    return {
      ...row,
      status: NOT_READ,
      found: 'This audit holds no crawled page to compare with the sitemap.',
      next: 'Check that the site opens in a browser, then run a new audit.',
    };
  }
  const left = pages.filter((p) => !inSitemap(p));
  const n = pages.length - left.length;
  const said = `${count(n)} of ${count(pages.length)} crawled ${plural(pages.length, 'page is', 'pages are')} in the sitemap.`;
  if (n / pages.length > SITEMAP_SHARE) return { ...row, status: PASS, found: said, next: null };
  const none = check.coverage?.indexing?.sitemap_urls === 0;
  return {
    ...row,
    status: WORTH_CHECKING,
    found: [
      said,
      ...(none ? ['The audit read no address on this host from a sitemap.'] : []),
      `This check passes above ${Math.round(SITEMAP_SHARE * 100)}%.`,
    ].join(' '),
    leftOut: leftOutPages(left),
    next:
      n === 0
        ? PUBLISH
        : 'Add the pages you want found to the sitemap. A page you do not want found can stay out.',
  };
}

/**
 * robots.txt and the search engines: a page the audit read that robots.txt keeps an engine from, when
 * it is a content page or the sitemap lists it, and the sitemap URLs our crawler was kept from too.
 */
function robotsRow(check: Check, pages: readonly PageResult[]): IndexingRow {
  const row = { key: 'robots', name: 'robots.txt lets search engines in', leftOut: null } as const;
  const asked = pages.filter((p) => served(p) && (p.kind === 'content' || inSitemap(p)));
  const ofAsked = `${count(asked.length)} ${pagesWord(asked.length)} read`;
  const allowed = asked.filter(
    (p) => p.robots_search.length > 0 && p.robots_search.every((r) => r.verdict === 'allowed'),
  );
  const engines = new Set<string>();
  const blocked = asked.filter((p) => {
    const by = p.robots_search.filter((r) => r.verdict === 'disallowed_by_robots');
    by.forEach((r) => engines.add(r.ua));
    return by.length > 0;
  });
  const facts = check.coverage?.indexing;
  const unread = facts?.sitemap_disallowed ?? { count: 0, urls: [] };
  if (blocked.length + unread.count > 0) {
    const listed = facts?.sitemap_urls ?? 0;
    const parts = [
      ...(blocked.length
        ? [
            `robots.txt keeps ${listOf([...engines].sort())} from ${count(blocked.length)} of ${ofAsked}.`,
          ]
        : []),
      ...(unread.count
        ? [
            `Of ${count(listed)} sitemap ${plural(listed, 'address', 'addresses')}, robots.txt keeps ${count(unread.count)} from a search engine and from this audit.`,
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
  const unknown = asked.length - allowed.length;
  return {
    ...row,
    status: PASS,
    found: `robots.txt allows ${listOf([...tested].sort())} on ${count(allowed.length)} of ${ofAsked}.${
      unknown ? ` Its answer for the other ${count(unknown)} was not read in full.` : ''
    }`,
    pages: null,
    next: null,
  };
}

function noindexRow(check: Check): IndexingRow {
  const row = { key: 'noindex', name: 'Pages you list allow indexing', leftOut: null } as const;
  const facts = check.coverage?.indexing;
  // Neither step promises that another audit will measure it.
  if (!facts) {
    return {
      ...row,
      status: NOT_READ,
      found: 'This audit did not record noindex.',
      pages: null,
      next: 'On the pages you want found, look for noindex in the robots meta tag and in the X-Robots-Tag header.',
    };
  }
  if (facts.noindex_read === 0) {
    return {
      ...row,
      status: NOT_READ,
      found: 'The audit could not read the homepage or a sitemap page in full.',
      pages: null,
      next: 'Check that the homepage and the sitemap pages open in a browser.',
    };
  }
  const { count: n, urls } = facts.noindex_listed;
  const of = `${count(n)} of ${count(facts.noindex_read)} homepage and sitemap ${pagesWord(facts.noindex_read)} read ${plural(n, 'says', 'say')} noindex`;
  if (n === 0) return { ...row, status: PASS, found: `${of}.`, pages: null, next: null };
  return {
    ...row,
    status: FIX,
    found: `${of}, which asks search engines to leave ${plural(n, 'it', 'them')} out.`,
    pages: named(urls, n),
    next: 'Remove noindex from the robots meta tag or the X-Robots-Tag header. If it is deliberate, take the page out of the sitemap.',
  };
}

function answersRow(pages: readonly PageResult[]): IndexingRow {
  const row = { key: 'answers', name: 'Sitemap addresses open a page', leftOut: null } as const;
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
      found: `0 of ${sitemapPages(judged.length)} are missing or redirected.`,
      pages: null,
      next: null,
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
    found: `Of ${sitemapPages(judged.length)}, ${parts.join(' and ')}.`,
    pages: named(wrong.map((p) => p.url)),
    next: 'List only addresses that open a page: remove the missing ones, and replace a redirected one with the address it ends at.',
  };
}

function canonicalRow(pages: readonly PageResult[]): IndexingRow {
  const row = {
    key: 'canonical',
    name: 'Sitemap pages are their own canonical',
    leftOut: null,
  } as const;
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
  const n = elsewhere.length;
  const of = `${count(n)} of ${sitemapPages(judged.length)} ${plural(n, 'names', 'name')} another address as canonical`;
  if (n === 0) return { ...row, status: PASS, found: `${of}.`, pages: null, next: null };
  return {
    ...row,
    status: REVIEW,
    found: `${of}, which asks search engines to index that one instead.`,
    pages: named(elsewhere.map((p) => p.url)),
    next: 'List the canonical address in the sitemap. If the page should be found itself, point its canonical at its own address.',
  };
}

/** The indexing rows of `check`, whose page rows are `pages`. */
export function indexingView(check: Check, pages: readonly PageResult[]): IndexingView {
  const rows = [
    robotsRow(check, pages),
    noindexRow(check),
    sitemapRow(check, pages),
    answersRow(pages),
    canonicalRow(pages),
  ];
  const clear = rows.every((r) => r.status.state === 'ok');
  return {
    heading: clear ? INDEXING_CLEAR : INDEXING_HEADING,
    sub: INDEXING_SUB,
    summary: clear ? NOTHING_TO_DO : null,
    rows,
  };
}
