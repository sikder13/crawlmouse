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
 *
 * R1, crawler tests: one page may be in two access batches when every row the earlier batch wrote for
 * it holds no request (`notAsked`): a continuation tested it again (plan.ts `testedPages`). The
 * earlier rows are dropped and the later ones read. A page in two access batches where the earlier one
 * made a request on it throws ("was tested in two batches"), as a URL crawled twice does. An access
 * batch that loses a page that way, and holds no row left unasked, has the reasons
 * ASKED_AGAIN_RESOLVES names cleared, as a crawl batch.
 */
import {
  BatchResultSchema,
  isRefusalStop,
  readStopReason,
  type AccessBatchResult,
  type AccessTest,
  type BatchPartialReason,
  type BatchResult,
  type CrawlBatchResult,
  type CrawlPage,
  type ReadStopReason,
} from '@crawlmouse/types/v2';
import { canonicalizeUrl } from '../../url-canonical.js';

/**
 * The partial reasons that mean a batch left URLs unrequested (a crawl batch) or pages untested (an
 * access batch), which asking them again resolves. `site_refused` writes `failed` rows, which are not
 * asked again; `result_size` and the Crawl-delay that was honoured concern pages that were fetched.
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

/**
 * A row written for a page or crawler the batch did not ask for (its budget was spent, or the site was
 * stopped): not measured, with no request in it. A request that failed keeps its timing. Rows of a
 * worker release before CC-12d have no timing on any row; they keep a status where one came back.
 */
export const notAsked = (t: AccessTest): boolean =>
  t.verdict === 'not_measured' && t.raw_status === null && t.timing === null;

export interface Batches {
  crawl: CrawlBatchResult[];
  access: AccessBatchResult[];
  /**
   * R1: each page an earlier access batch asked nothing on and a later one tested again, with the
   * number of the earliest batch whose rows were dropped for it. Absent when there is none.
   */
  retested?: ReadonlyMap<string, number>;
}

/** The batch number after the check id in `batch_id` (`<check_id>:<n>`, BatchResultSchema). */
export const batchNumber = (b: Pick<BatchResult, 'batch_id'>): number =>
  Number(b.batch_id.split(':')[1]);

/**
 * The stop a batch recorded at its site, under its written name; the six-429 stop where it met both,
 * and `unknown` for a name this build does not know.
 */
export function stopRecorded(b: { findings?: BatchResult['findings'] }): ReadStopReason | null {
  const reasons = (b.findings ?? []).flatMap((f) => (f.kind === 'site_stopped' ? [f.reason] : []));
  const reason = reasons.find(isRefusalStop) ?? reasons[0];
  return reason === undefined ? null : readStopReason(reason);
}

/** Whether a batch recorded the six-429 stop (S-610): the run it is of asks the site nothing more. */
export const refusedAt = (b: { findings?: BatchResult['findings'] }): boolean =>
  isRefusalStop(stopRecorded(b));

/** The batch with the highest number: the one that ended its job. */
export const lastBatch = <T extends Pick<BatchResult, 'batch_id'>>(
  batches: readonly T[],
): T | undefined =>
  batches.reduce<T | undefined>(
    (last, b) => (last && batchNumber(last) > batchNumber(b) ? last : b),
    undefined,
  );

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
  // R1: the last access batch holding each page; rows in an earlier batch were tested again there.
  const lastTested = new Map<string, number>();
  sorted.forEach((b, i) => {
    if (b.kind === 'crawl') for (const p of b.pages) lastAt.set(p.url, i);
    else for (const t of b.access_tests) lastTested.set(t.page_url, i);
  });
  const retested = new Map<string, number>();
  const batches = sorted.map((b, i): BatchResult => {
    if (b.kind !== 'crawl') {
      const again = b.access_tests.filter((t) => lastTested.get(t.page_url)! > i);
      if (again.length === 0) return b;
      const asked = again.find((t) => !notAsked(t));
      if (asked) throw new Error(`buildCheck: ${asked.page_url} was tested in two batches`);
      for (const t of again)
        if (!retested.has(t.page_url)) retested.set(t.page_url, batchNumber(b));
      const access_tests = b.access_tests.filter((t) => lastTested.get(t.page_url) === i);
      const left = access_tests.some(notAsked);
      const reasons = (b.partial?.reasons ?? []).filter(
        (r) => left || !ASKED_AGAIN_RESOLVES.has(r),
      );
      return { ...b, access_tests, partial: reasons.length > 0 ? { reasons } : null };
    }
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
    ...(retested.size > 0 && { retested }),
  };
}
