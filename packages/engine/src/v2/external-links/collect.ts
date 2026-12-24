/**
 * A page's links to other hosts, and a check's list of them to probe (F-11).
 *
 * The worker reads each page's external links while it reads the page's HTML and stores them per
 * batch (`external_links` on the crawl result). `planExternalLinks` joins the batches: one entry per
 * URL, ordered by how many of the site's pages link to it, cut to MAX_EXTERNAL_PROBES.
 */
import type { CrawlPage, ExternalLinks } from '@crawlmouse/types/v2';
import { sameHostIgnoringWww } from '../../extract.js';
import { MAX_URL_LENGTH } from '../batch-bounds.js';

/** The most external URLs one check probes. */
export const MAX_EXTERNAL_PROBES = 500;
/** The pages named for each link; its count covers them all. */
export const EXTERNAL_SAMPLE_PAGES = 3;

/**
 * An href's target when it is an http(s) URL on another host, resolved against the page and without
 * its fragment, which is never sent; null for anything else. "Another host" is the engine's rule for
 * its own links reversed (sameHostIgnoringWww), so a subdomain other than `www` is another host. A
 * URL carrying a user name or password is not kept: the SSRF guard refuses to request one.
 */
export function externalTarget(href: string, page: URL): string | null {
  let u: URL;
  try {
    u = new URL(href.trim(), page);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (sameHostIgnoringWww(u, page) || u.username !== '' || u.password !== '') return null;
  u.hash = '';
  // Clearing an empty fragment can leave its `#` in the serialised URL.
  const url = u.href.replace(/#$/, '');
  return url.length <= MAX_URL_LENGTH ? url : null;
}

export interface ExternalLink {
  url: string;
  /** Distinct pages of the site that link to it, by the URL each answered at. */
  source_pages: number;
  /** The first EXTERNAL_SAMPLE_PAGES of them, in crawl order. */
  sample_pages: string[];
}

export interface ExternalLinkPlan {
  /** The links to probe, most linked first; ties in the order the crawl met them. */
  links: ExternalLink[];
  /** Distinct external URLs the check's batches hold, probed or not. */
  found: number;
  /** Links on pages the worker had no room to store: neither in `found` nor in any count. */
  not_kept: number;
}

/** What the plan reads of a crawl batch result. */
export interface ExternalLinkBatch {
  pages: readonly Pick<CrawlPage, 'url' | 'final_url'>[];
  external_links?: ExternalLinks;
}

/**
 * The check's external links to probe, or null when no crawl batch recorded any reading of them (a
 * worker release before this check), which is not the same as finding none.
 */
export function planExternalLinks(
  batches: Iterable<ExternalLinkBatch>,
  cap: number = MAX_EXTERNAL_PROBES,
): ExternalLinkPlan | null {
  const sources = new Map<string, Set<string>>();
  let recorded = false;
  let notKept = 0;
  for (const b of batches) {
    if (b.external_links === undefined) continue;
    recorded = true;
    notKept += b.external_links.not_kept;
    for (const { url, pages } of b.external_links.links) {
      const from = sources.get(url) ?? new Set<string>();
      for (const i of pages) {
        const page = b.pages[i];
        if (page) from.add(page.final_url ?? page.url);
      }
      if (from.size > 0) sources.set(url, from);
    }
  }
  if (!recorded) return null;
  // Array.prototype.sort is stable, so equal counts keep the crawl's order.
  const links = [...sources]
    .sort(([, a], [, b]) => b.size - a.size)
    .slice(0, cap)
    .map(([url, from]) => ({
      url,
      source_pages: from.size,
      sample_pages: [...from].slice(0, EXTERNAL_SAMPLE_PAGES),
    }));
  return { links, found: sources.size, not_kept: notKept };
}
