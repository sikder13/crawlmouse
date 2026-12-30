/**
 * The first results of a running audit (S-643), as the stream sends them and the screen words them:
 * what robots.txt says to each AI crawler, and the words in the homepage's HTML. Client-safe: the
 * server builds the value in pipeline/first-results.ts.
 */
import { z } from 'zod';
import type { CrawlState } from './progress';
import { count } from './words';

/** What each AI crawler is for, in the order the card lists them. */
export const AI_CRAWLER_USES = {
  'OAI-SearchBot': 'ChatGPT search',
  'ChatGPT-User': 'ChatGPT, when a person asks',
  PerplexityBot: 'Perplexity answers',
  'Claude-SearchBot': 'Claude search',
  GPTBot: 'AI training',
  ClaudeBot: 'AI training',
} as const;
export type AiCrawler = keyof typeof AI_CRAWLER_USES;
export const AI_CRAWLERS = Object.keys(AI_CRAWLER_USES) as AiCrawler[];

/** The stream's message. It is not a `ProgressEvent`: it carries no id and moves no cursor. */
export const FirstResultsSchema = z.object({
  type: z.literal('first_results'),
  crawlers: z.array(
    z.object({ ua: z.enum(AI_CRAWLERS as [AiCrawler, ...AiCrawler[]]), blocked: z.boolean() }),
  ),
  /** Whether the site has a robots.txt; without one every crawler is allowed. */
  robots_found: z.boolean(),
  /** Words in the homepage's HTML before any JavaScript runs; null when the page was not read. */
  homepage_words: z.int().min(0).nullable(),
  /** From the audit's start to the later of the two reads; null when that is not known. */
  read_by_ms: z.int().min(0).nullable(),
});
export type FirstResults = z.infer<typeof FirstResultsSchema>;

export const firstResultsHeading = (r: FirstResults): string =>
  `First results: ${r.crawlers.filter((c) => c.blocked).length} of ${r.crawlers.length} AI crawlers are blocked by your robots.txt.`;

/**
 * The board compares these words with the rendered page's ("1,340 of 1,410 words"). A running audit
 * has rendered nothing yet, so the sentence gives the count it has and says when the rest is measured.
 */
export const homepageWords = (r: FirstResults): string =>
  r.homepage_words === null
    ? 'The text of your homepage could not be read.'
    : `${count(r.homepage_words)} ${r.homepage_words === 1 ? 'word is' : 'words are'} in the HTML a crawler reads. The full audit measures how much more needs JavaScript.`;

const FIRST_MS = 20_000;

/** What the card rests on, from what was read, when it was read, and the step the audit is on. */
export function basisWords(r: FirstResults, state: CrawlState): string {
  const reads = r.homepage_words === null ? 'robots.txt' : 'robots.txt and your homepage';
  const when =
    r.read_by_ms !== null && r.read_by_ms <= FIRST_MS
      ? 'read in the first 20 seconds'
      : 'read at the start of the audit';
  const none = r.robots_found ? '' : ' The site has no robots.txt, so no crawler is blocked by it.';
  const now = readingPages(state) ? 'still reading pages' : 'still running';
  return `${reads}, ${when}.${none} The full audit is ${now}.`;
}

const readingPages = (state: CrawlState): boolean =>
  state.steps.some((s) => (s.phase === 'homepage' || s.phase === 'crawl') && s.state === 'now');

/** An audit with at least this long left is long. */
export const LONG_MINUTES = 3;
/** A site with at least this many pages found is large. */
export const LARGE_SITE_PAGES = 300;
/** Pages read before the read rate is used for an estimate. */
export const RATE_PAGES = 20;

export interface AuditLength {
  /** Whether the audit is long: by its estimate, or by the pages found while it has none. */
  long: boolean;
  large: boolean;
  /** Minutes until the pages found are read, at the rate so far; null when it cannot be computed. */
  minutes: number | null;
}

/**
 * How long a running audit is. `pagesTotal` is the pages found that the audit will read, within its
 * page limit (the stored crawl job's total); without it there is no estimate, since the pages the links
 * lead to may be past the limit.
 */
export function auditLength(
  state: CrawlState,
  pagesTotal: number | null,
  elapsedMs: number,
): AuditLength {
  const linked = new Set([...state.nodes.map((n) => n.url), ...Object.keys(state.first_links)]);
  const large = Math.max(pagesTotal ?? 0, linked.size) >= LARGE_SITE_PAGES;
  if (!readingPages(state)) return { long: false, large, minutes: null };
  const read = state.pages_crawled;
  const minutes =
    pagesTotal !== null && read >= RATE_PAGES && elapsedMs > 0 && pagesTotal > read
      ? Math.max(1, Math.round(((pagesTotal - read) * elapsedMs) / read / 60_000))
      : null;
  return { long: minutes === null ? large : minutes >= LONG_MINUTES, large, minutes };
}

export function lengthWords({ large, minutes }: AuditLength): string {
  const site = large ? 'This is a large site.' : 'This is a long audit.';
  return minutes === null
    ? `${site} The full result will take a while.`
    : `${site} The full result will take about ${count(minutes)} more ${minutes === 1 ? 'minute' : 'minutes'}.`;
}
