/**
 * The first results of a running audit (S-643), read from a stored crawl batch: robots.txt as the
 * build reads it (`robotsText`), asked for the homepage as each AI crawler, and the homepage's row.
 */
import {
  canonicalizeUrl,
  CRAWLER_REGISTRY_V2,
  isAllowedByRobots,
  parseRobotsTxt,
  robotsText,
} from '@crawlmouse/engine/v2/pipeline';
import type { CrawlBatchResult } from '@crawlmouse/types/v2';
import { AI_CRAWLERS, type FirstResults } from '../first-results';

/** Null when the batch holds no robots.txt reading of the homepage's origin that can be used. */
export function firstResultsOf(
  batch: CrawlBatchResult,
  homepage: string,
  startedAtMs: number | null,
): FirstResults | null {
  const text = robotsText([batch], homepage);
  if (text === null) return null;
  const { origin } = new URL(homepage);
  const reading = batch.robots.find((r) => r.origin === origin)!;
  const page = batch.pages.find(
    (p) =>
      p.outcome === 'fetched' &&
      p.response === 'served' &&
      p.word_count !== null &&
      canonicalizeUrl(p.url) === canonicalizeUrl(homepage),
  );
  const rules = parseRobotsTxt(text);
  const readAt = Math.max(
    Date.parse(reading.fetched_at),
    page ? Date.parse(page.fetched_at) : -Infinity,
  );
  // A reading from before the start is an earlier run's, or the worker's cache: no time is claimed.
  const readBy = startedAtMs === null ? -1 : Math.round(readAt - startedAtMs);
  return {
    type: 'first_results',
    crawlers: AI_CRAWLERS.map((ua) => {
      const token = CRAWLER_REGISTRY_V2.find((c) => c.token === ua)?.robots_token ?? ua;
      return { ua, blocked: !isAllowedByRobots(rules, token, '/') };
    }),
    robots_found: reading.state === 'rules',
    homepage_words: page?.word_count ?? null,
    read_by_ms: readBy < 0 ? null : readBy,
  };
}
