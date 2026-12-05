/**
 * Whether a crawl read no page, and why, in the two words a check can fail with. A page is read when
 * its row has the outcome `fetched` and a 2xx status; grading reads only 200s (assemble.ts), so a crawl
 * with none has nothing to grade. A site that answered every page 403 (ebay, staging check fe4ab547:
 * 500 pages) is `nothing_read`: it answered, so it is not `site_unreachable`, and the statuses it gave
 * are what its page reports (the batch summary's `statuses`, apps/web steps/batches.ts).
 *
 * `site_unreachable` says the site is down, so it needs that shown of the site's own address:
 * robots.txt on the homepage's origin got no answer (`network`, the worker's class for a DNS or
 * connection failure and anything else unclassified, or `timeout`), and no robots.txt read in any
 * batch got a status.
 * A batch stops at the first origin that blocks it (`preload`, worker site-rules.ts), so a dead `www`
 * host in a sitemap can end a crawl of a healthy site: that is `nothing_read`. A failed page row does
 * not say it either: the row does not store its error class.
 */
import type { CrawlBatchResult } from '@crawlmouse/types/v2';

export type NothingRead = 'site_unreachable' | 'nothing_read';

export function nothingReadReason(
  crawl: readonly CrawlBatchResult[],
  homepageUrl: string,
): NothingRead | null {
  const fetched = crawl.flatMap((b) => b.pages.filter((p) => p.outcome === 'fetched'));
  if (fetched.some((p) => isSuccess(p.status_code))) return null;
  // A page answered: the site is up, whatever its robots.txt did.
  if (fetched.length > 0) return 'nothing_read';
  const home = new URL(homepageUrl).origin;
  const homeSilent = crawl.some((b) =>
    b.findings.some(
      (f) =>
        f.kind === 'robots_unreachable' &&
        f.origin === home &&
        (f.why === 'network' || f.why === 'timeout'),
    ),
  );
  // Any origin's answer, the homepage's own in a later batch included, shows something is up.
  const answered = crawl.some((b) => b.robots.some((r) => r.status !== null));
  return homeSilent && !answered ? 'site_unreachable' : 'nothing_read';
}

/** A 2xx status. A fetched row always has one (assemble.ts throws on a fetched row without). */
const isSuccess = (status: number | null): boolean =>
  status !== null && status >= 200 && status < 300;
