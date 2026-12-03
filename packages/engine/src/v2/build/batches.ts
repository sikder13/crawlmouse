/**
 * The check's batch results, parsed and put in one order. A batch CC-20b retried can arrive twice:
 * the same result twice is kept once, two different results for one batch id are refused, and so is a
 * URL crawled in two batches. Batches go in batch-number order whatever order they arrive in, so the
 * output does not depend on arrival.
 *
 * R1: one URL may be in two crawl batches when the earlier row holds no request (`not_requested`): a
 * continuation asked it again (plan.ts `nextCrawlBatch`, `runFrom`). The earlier row is dropped and the
 * later one read. A batch that loses a row that way, and holds no row left unrequested and no redirect
 * it stopped (a row still answering 3xx), has the reasons ASKED_AGAIN_RESOLVES names cleared: the URLs
 * it did not request were asked. Any other reason it gave stays.
 */
import {
  BatchResultSchema,
  type AccessBatchResult,
  type BatchPartialReason,
  type BatchResult,
  type CrawlBatchResult,
  type CrawlPage,
} from '@crawlmouse/types/v2';
import { canonicalizeUrl } from '../../url-canonical.js';

/**
 * The partial reasons that mean a crawl batch left URLs unrequested, which asking them again resolves.
 * `site_refused` writes `failed` rows, which are not asked again; `result_size` and the Crawl-delay
 * that was honoured concern pages that were fetched.
 */
export const ASKED_AGAIN_RESOLVES: ReadonlySet<BatchPartialReason> = new Set([
  'budget_requests',
  'budget_bytes',
  'budget_seconds',
  'site_stopped',
  'robots_unreachable',
  'robots_too_large',
  'crawl_delay_over_limit',
]);

/** A row whose redirect the worker stopped: it still answers 3xx, and its Location was not asked. */
const stoppedRedirect = (p: CrawlPage): boolean =>
  p.status_code !== null && p.status_code >= 300 && p.status_code < 400;

export interface Batches {
  crawl: CrawlBatchResult[];
  access: AccessBatchResult[];
}

/** The batch number after the check id in `batch_id` (`<check_id>:<n>`, BatchResultSchema). */
export const batchNumber = (b: Pick<BatchResult, 'batch_id'>): number =>
  Number(b.batch_id.split(':')[1]);

export function readBatches(
  raw: readonly unknown[],
  check: { id: string; site_id: string },
  workerRelease: string,
): Batches {
  const byId = new Map<string, { batch: BatchResult; json: string }>();
  raw.forEach((r, i) => {
    const parsed = BatchResultSchema.safeParse(r);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      throw new Error(
        `buildCheck: batch ${i} is not a batch result: ${issue.path.join('.')}: ${issue.message}`,
      );
    }
    const batch = parsed.data;
    if (batch.check_id !== check.id || batch.site_id !== check.site_id) {
      throw new Error(`buildCheck: batch ${batch.batch_id} belongs to check ${batch.check_id}`);
    }
    if (!batch.batch_id.startsWith(`${check.id}:`)) {
      throw new Error(`buildCheck: batch id ${batch.batch_id} is not of check ${check.id}`);
    }
    const json = JSON.stringify(batch);
    const seen = byId.get(batch.batch_id);
    if (seen && seen.json !== json) {
      throw new Error(`buildCheck: batch ${batch.batch_id} arrived twice with different results`);
    }
    byId.set(batch.batch_id, { batch, json });
  });
  const sorted = [...byId.values()]
    .map((b) => b.batch)
    .sort((a, b) => batchNumber(a) - batchNumber(b));

  // R1: the last crawl batch holding each URL; a row in an earlier batch is asked again there.
  const lastAt = new Map<string, number>();
  sorted.forEach((b, i) => {
    if (b.kind === 'crawl') for (const p of b.pages) lastAt.set(p.url, i);
  });
  const batches = sorted.map((b, i): BatchResult => {
    if (b.kind !== 'crawl') return b;
    const again = b.pages.filter((p) => lastAt.get(p.url)! > i);
    if (again.length === 0) return b;
    const requested = again.find((p) => p.outcome !== 'not_requested');
    if (requested) throw new Error(`buildCheck: ${requested.url} was crawled in two batches`);
    const pages = b.pages.filter((p) => lastAt.get(p.url) === i);
    const left = pages.some((p) => p.outcome === 'not_requested' || stoppedRedirect(p));
    const reasons = (b.partial?.reasons ?? []).filter((r) => left || !ASKED_AGAIN_RESOLVES.has(r));
    return { ...b, pages, partial: reasons.length > 0 ? { reasons } : null };
  });

  const crawled = new Set<string>();
  for (const b of batches) {
    const releases =
      b.kind === 'crawl'
        ? b.pages.map((p) => p.worker_release)
        : b.access_tests.map((t) => t.worker_release);
    const other = releases.find((r) => r !== null && r !== workerRelease);
    if (other !== undefined) {
      throw new Error(
        `buildCheck: batch ${b.batch_id} came from worker ${other}, not ${workerRelease}; the fetching lineage names one release`,
      );
    }
    if (b.kind !== 'crawl') continue;
    for (const p of b.pages) {
      if (p.url !== canonicalizeUrl(p.url)) {
        throw new Error(
          `buildCheck: ${p.url} is not in the canonical spelling the crawl keys pages on`,
        );
      }
      if (crawled.has(p.url)) throw new Error(`buildCheck: ${p.url} was crawled in two batches`);
      crawled.add(p.url);
    }
  }
  return {
    crawl: batches.filter((b): b is CrawlBatchResult => b.kind === 'crawl'),
    access: batches.filter((b): b is AccessBatchResult => b.kind === 'access'),
  };
}
