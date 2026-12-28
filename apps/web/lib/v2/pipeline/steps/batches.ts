/**
 * The batch steps: post, poll, read and failBatch (D1; plan §10 findings 2, 3 and 12).
 *
 * post. A batch whose row exists was posted by an earlier attempt: the worker is asked for it first,
 * and if it holds it the batch counts as posted. Otherwise the batch is planned from what the check
 * has stored (nextCrawlBatch, or the access sample's stage), its max_seconds cut to the time left,
 * its row written with this attempt's nonce, and posted. `batch_exists` counts as posted; `busy` and
 * `paused` are returned for the orchestration to wait on or end with; a timeout, a network error or
 * a 5xx asks the worker whether the batch arrived, and throws (so the step retries) when it did not.
 * An attempt that returns writes the heartbeat of a running check; one that throws writes none.
 *
 * read. The result is checked against the contract and against the batch it should be, stored
 * gzipped, and its row marked done with a summary of counts and the worker release its rows name. A
 * row already done answers with that summary, without asking the worker.
 */
import type { CrawlBatchRow } from '../types';
import {
  answeredAt,
  earlierRun,
  nextCrawlBatch,
  refusedAt,
  sample,
  stopRecorded,
  testedPages,
  type Sample,
} from '@crawlmouse/engine/v2/pipeline';
import {
  BatchResultSchema,
  BatchTimingSchema,
  SitePacingSchema,
  type AccessBatchResult,
  type BatchResult,
  type ReadStopReason,
} from '@crawlmouse/types/v2';
import { z } from 'zod';
import type { BatchAt, CheckSteps, PostOutput, RunSoFar } from '../../../../../../inngest/check';
import { CheckFailure, type CheckRequested } from '../../../../../../inngest/check-events';
import {
  WorkerError,
  batchIdOf,
  type BatchPost,
  type WorkerClient,
  type WorkerErrorKind,
} from '../../../worker-client/types';
import { putJson } from '../evidence';
import { RobotsMissesSchema, robotsMissesOf } from '../robots-miss';
import { AnswersSchema, answersOf } from '../statuses';
import { ACCESS_BATCH_BUDGET, CONTINUATION_MIN_GAP_MS, CRAWL_BATCH_BUDGET } from '../limits';
import type { StepDeps } from './deps';
import { phaseOf, progressOf } from './progress';
import { batchSeconds, phaseEndsAt, tailOf } from './time';
import {
  assembledSoFar,
  isCrawl,
  iso,
  loadResultsForBuild,
  loadResultsForPlanning,
  loadSeeds,
  pathOf,
  releaseOf,
} from './stored';

/** A post's summary until the batch is read: what was asked and how long it was given. */
const PlannedSchema = z.object({ urls: z.int().min(1), max_seconds: z.int().min(1) });

/** A read batch's summary, as `read` writes it on the row. */
const ReadSummarySchema = z.strictObject({
  pages: z.int().min(0),
  links: z.int().min(0),
  access_tests: z.int().min(0),
  /** The pages an access batch tested (R2); absent from a row read before it was kept. */
  access_pages: z.int().min(0).optional(),
  partial: z.boolean(),
  release: z.string().nullable(),
  /** The worker's request timing (F-247); absent from a worker that does not send it yet. */
  timing: BatchTimingSchema.optional(),
  /** The pace each site was asked at (E-3); absent from a worker that does not send it yet. */
  pacing: z.array(SitePacingSchema).optional(),
  /**
   * What stopped the batch at its site (`stoppedBy`); absent from a row read before it was kept. Any
   * name is read, so a row another release wrote keeps its counts (S-610).
   */
  stopped_by: z.string().nullable().optional(),
  /** The robots.txt the batch could not use (robots-miss.ts); absent from a row read before it was kept. */
  robots_unreachable: RobotsMissesSchema.optional(),
  /**
   * A crawl batch's fetched pages by what they answered: status, challenge, the host a redirect away
   * led to (statuses.ts); absent from a row read before it was kept.
   */
  answers: AnswersSchema.optional(),
});

/** The worker did not answer; asking it again may. */
const TRANSIENT: ReadonlySet<WorkerErrorKind> = new Set(['timeout', 'network', 'server']);

type Planned =
  | { kind: 'crawl'; urls: string[] }
  | { kind: 'access'; pages: { url: string; template_key: string }[] }
  | { none: Extract<PostOutput, { status: 'none' }>['why'] };

/**
 * An access stage's pages from the sample, each asked where the crawl found it answering (F-252,
 * engine `answeredAt`): the worker keys its rows on the canonical spelling, as the sample names them.
 *
 * R1: a page in `tested`, which the check already holds a crawler test of, is left out, so a
 * continuation does not test again what an earlier run tested. It is engine `testedPages`: the
 * build's own reading of a tested page (build.ts, `sampleDone`), a row for a crawler on it, less a
 * page an earlier run's batch asked nothing on. A first run's stage 1 is planned before any test is
 * stored, and its stage 2 holds no stage-1 page, so a first run plans what it planned before.
 */
export function stagePages(
  s: Sample,
  stage: 1 | 2,
  rows: ReadonlyMap<string, Parameters<typeof answeredAt>[0]>,
  tested: ReadonlySet<string> = new Set(),
): Planned {
  if (stage === 2 && s.stage2_needed !== true) return { none: 'not_needed' };
  const picked = (stage === 1 ? s.stage1 : s.stage2).filter((p) => !tested.has(p.url));
  if (picked.length === 0) return { none: 'done' };
  return {
    kind: 'access',
    pages: picked.map((p) => {
      const row = rows.get(p.url);
      return { url: row ? answeredAt(row) : p.url, template_key: p.template_key };
    }),
  };
}

/** What a batch result adds to the run. */
export function countsOf(result: BatchResult) {
  return {
    pages: isCrawl(result) ? result.pages.filter((p) => p.outcome === 'fetched').length : 0,
    links: isCrawl(result) ? result.link_edges.length : 0,
    access_tests: isCrawl(result) ? 0 : result.access_tests.length,
    access_pages: isCrawl(result) ? 0 : new Set(result.access_tests.map((t) => t.page_url)).size,
    partial: result.partial !== null,
    stopped_by: stoppedBy(result),
    robots_unreachable: robotsMissesOf(result),
    answers: isCrawl(result) ? answersOf(result.pages) : [],
  };
}

/**
 * What stopped the batch at its site, from the worker's finding: a run of 429s (our own back-off,
 * at the site's request) or of challenged pages; null when no stop was met. Kept so a check that read
 * nothing can say which it was, rather than blame robots.txt or a firewall (Q1's break R3b). The run
 * of 429s is kept under its written name, whichever name the worker sent, and a name this build does
 * not know as `unknown` (S-610).
 */
export const stoppedBy = (result: BatchResult): ReadStopReason | null => stopRecorded(result);

/**
 * The crawler tests' pages, done of total (owner rule R2), from the check's batch rows: an access batch
 * read counts the pages it tested, one posted and not yet read the pages it was planned to test.
 * A row read before `access_pages` was kept counts none.
 */
export function accessCounts(rows: readonly CrawlBatchRow[]): {
  done: number;
  total: number;
  from: number | null;
} {
  let done = 0;
  let waiting = 0;
  let from: number | null = null;
  for (const r of rows) {
    if (r.kind !== 'access') continue;
    const posted = Date.parse(r.posted_at);
    if (Number.isFinite(posted) && (from === null || posted < from)) from = posted;
    if (r.status === 'done') done += ReadSummarySchema.safeParse(r.summary).data?.access_pages ?? 0;
    else if (r.status === 'posted') waiting += PlannedSchema.safeParse(r.summary).data?.urls ?? 0;
  }
  return { done, total: done + waiting, from };
}

/**
 * The worker release the check's read batches name, from their rows' read summaries: the first in
 * batch order that names one; null when none does (R1: the release a continuation is held to).
 */
export function releaseOfRows(rows: readonly CrawlBatchRow[]): string | null {
  for (const r of [...rows].sort((x, y) => x.batch - y.batch)) {
    if (r.status !== 'done') continue;
    const release = ReadSummarySchema.safeParse(r.summary).data?.release ?? null;
    if (release !== null) return release;
  }
  return null;
}

export function batchSteps(
  deps: StepDeps,
): Pick<CheckSteps, 'post' | 'poll' | 'read' | 'failBatch'> {
  /** The worker client; a missing or unbuildable one fails the check, non-retriably. */
  const workerOf = (): WorkerClient => {
    let worker: WorkerClient | null;
    try {
      worker = deps.worker();
    } catch (e) {
      // The client's construction errors name the variable, never its value.
      throw new CheckFailure('worker_unavailable', { cause: e });
    }
    if (worker === null) throw new CheckFailure('worker_unavailable');
    return worker;
  };
  const found = (s: string) => s === 'running' || s === 'done' || s === 'failed';

  async function plan(event: CheckRequested, at: BatchAt): Promise<Planned> {
    // QA's gate on #182, F2: a crawl post reads no edge, and an access post reads the build's
    // bounded view (the same pages and sample), so neither holds every edge of a 2,000-page check.
    if (at.kind === 'crawl') {
      const [seeds, results] = await Promise.all([
        loadSeeds(deps, event),
        loadResultsForPlanning(deps, event),
      ]);
      // R1: a continuation asks again what an earlier run's batch did not request (its
      // `not_requested` rows), from the batch it starts at; a run never asks again its own.
      const urls = nextCrawlBatch(seeds, results, event.pageCap, event.continuation?.firstBatch);
      return urls === null ? { none: 'done' } : { kind: 'crawl', urls };
    }
    const [seeds, results] = await Promise.all([
      loadSeeds(deps, event),
      loadResultsForBuild(deps, event),
    ]);
    // S-610: six 429s in a row ended the run, in its crawl or in an earlier access batch. The worker
    // still holds the site stopped, so another batch would only record the same stop.
    const from = event.continuation?.firstBatch;
    if (results.some((b) => refusedAt(b) && !earlierRun(b, from))) return { none: 'done' };
    const { assembled } = await assembledSoFar(deps, event, seeds, results);
    // R1: a continuation tests again a page an earlier run's cut access batch asked nothing on
    // (engine `testedPages`, from the batch it starts at); a run does not test again its own.
    const tested = testedPages(
      results.filter((b): b is AccessBatchResult => b.kind === 'access'),
      event.continuation?.firstBatch,
    );
    return stagePages(sample(assembled), at.stage ?? 1, assembled.rows, tested);
  }

  /** True when the worker took the batch; otherwise the output the orchestration acts on. */
  async function send(
    worker: WorkerClient,
    body: BatchPost,
    id: string,
  ): Promise<{ signals: boolean } | Extract<PostOutput, { status: 'busy' | 'paused' }>> {
    try {
      const { signals } = await worker.postBatch(body);
      return { signals };
    } catch (e) {
      if (!(e instanceof WorkerError)) throw e;
      if (e.kind === 'batch_exists') return { signals: false };
      if (e.kind === 'busy') return { status: 'busy', at: deps.now() };
      if (e.kind === 'paused') return { status: 'paused' };
      if (TRANSIENT.has(e.kind)) {
        if (found((await worker.pollBatch(id)).status)) return { signals: false };
        throw e;
      }
      if (e.kind === 'unauthorized' || e.kind === 'forbidden') {
        throw new CheckFailure('worker_unavailable', { cause: e });
      }
      if (e.kind === 'invalid' || e.kind === 'too_large') {
        throw new CheckFailure('internal', { cause: e });
      }
      // nonce_replayed: the step's retry draws a fresh nonce.
      throw e;
    }
  }

  const progress = async (event: CheckRequested, at: BatchAt, so: RunSoFar, now: number) =>
    deps.store.progress(
      event.checkId,
      progressOf(
        phaseOf(at, event.retry?.firstBatch),
        so,
        now - so.startedAt,
        // R2: the crawler tests' pages, while they run; the crawl's count is the run's own.
        at.kind === 'access'
          ? { crawler_tests: accessCounts(await deps.store.batches(event.checkId)) }
          : {},
      ),
      iso(now),
    );

  /** One post attempt: the batch the worker holds already, or one planned and posted now. */
  async function attempt(event: CheckRequested, at: BatchAt, so: RunSoFar): Promise<PostOutput> {
    const worker = workerOf();
    const id = batchIdOf(event.checkId, at.batch);
    const row = await deps.store.batch(event.checkId, at.batch);
    if (row?.status === 'posted' && found((await worker.pollBatch(id)).status)) {
      const planned = PlannedSchema.parse(row.summary);
      return {
        status: 'posted',
        urls: planned.urls,
        at: Date.parse(row.posted_at),
        max_seconds: planned.max_seconds,
      };
    }

    const planned = await plan(event, at);
    if ('none' in planned) return { status: 'none', why: planned.none };
    const now = deps.now();
    const budget = at.kind === 'crawl' ? CRAWL_BATCH_BUDGET : ACCESS_BATCH_BUDGET;
    const seconds = batchSeconds(
      phaseEndsAt(at, so, now),
      now,
      budget.max_seconds,
      tailOf(at.kind),
      so.pageCap,
    );
    if (seconds === null) return { status: 'none', why: 'no_time' };

    const nonce = deps.nonce();
    const urls = planned.kind === 'crawl' ? planned.urls.length : planned.pages.length;
    await deps.store.upsertBatch({
      check_id: event.checkId,
      batch: at.batch,
      kind: at.kind,
      nonce,
      posted_at: iso(now),
      summary: { urls, max_seconds: seconds },
    });
    const common = {
      check_id: event.checkId,
      site_id: event.siteId,
      site_host: new URL(event.homepageUrl).hostname,
      batch: at.batch,
      nonce,
      budget: { ...budget, max_seconds: seconds },
      // R1, owner choice (a): a continuation asks the site more gently; a first run, and F-260's
      // retry, send no pace and run as before.
      ...(event.continuation !== undefined && { pace: { min_gap_ms: CONTINUATION_MIN_GAP_MS } }),
    };
    const body: BatchPost =
      planned.kind === 'crawl'
        ? { ...common, kind: 'crawl', urls: planned.urls }
        : { ...common, kind: 'access', pages: planned.pages };
    const sent = await send(worker, body, id);
    if ('status' in sent) return sent;
    return {
      status: 'posted',
      urls,
      at: now,
      max_seconds: seconds,
      ...(sent.signals && { signals: true as const }),
    };
  }

  return {
    async post(event, at, so) {
      const out = await attempt(event, at, so);
      // An attempt that returns writes the heartbeat (one that throws writes none): a worker
      // answering busy for minutes keeps a check waiting between posts, and the reaper reads a check
      // without one as stalled (correctness 10). A busy answer writes since when the check has been
      // waiting (the progress screen's "In line"); any other answer ends the wait.
      const waitingSince = out.status === 'busy' ? (so.waitingSince ?? out.at) : null;
      await progress(event, at, { ...so, waitingSince }, deps.now());
      return out;
    },

    async poll(event, at, so) {
      const worker = workerOf();
      let status: Awaited<ReturnType<CheckSteps['poll']>>['status'];
      try {
        status = (await worker.pollBatch(batchIdOf(event.checkId, at.batch))).status;
      } catch (e) {
        if (!(e instanceof WorkerError && TRANSIENT.has(e.kind))) throw e;
        status = 'unreachable';
      }
      const now = deps.now();
      await progress(event, at, so, now);
      return { status, at: now };
    },

    async read(event, at, so) {
      // A read retried after it stored the result and marked the row done: the worker may no longer
      // hold the batch (restarted on the same release), so the row's summary is the answer.
      const row = await deps.store.batch(event.checkId, at.batch);
      if (row?.status === 'done' && row.result_path !== null) {
        // The same fields a first read returns: the timing stays on the row, for reading back.
        const { pages, links, access_tests, partial, release } = ReadSummarySchema.parse(
          row.summary,
        );
        return { status: 'read', pages, links, access_tests, partial, release };
      }
      const worker = workerOf();
      const id = batchIdOf(event.checkId, at.batch);
      const got = await worker.pollBatch(id);
      if (got.status === 'not_found') return { status: 'not_found' };
      // Read on a signal that came early: nothing is lost, and the run goes back to polling it.
      if (got.status === 'running') return { status: 'running' };
      if (got.status === 'failed') return { status: 'failed' };
      const parsed = BatchResultSchema.safeParse(got.result);
      if (!parsed.success) throw new CheckFailure('internal', { cause: parsed.error });
      const result = parsed.data;
      if (
        result.kind !== at.kind ||
        result.batch_id !== id ||
        result.check_id !== event.checkId ||
        result.site_id !== event.siteId
      ) {
        throw new CheckFailure('internal');
      }

      const path = pathOf(event, `batch-${at.batch}`);
      await putJson(deps.evidence, path, result);
      const counts = countsOf(result);
      const release = releaseOf(result);
      const now = deps.now();
      await deps.store.endBatch(event.checkId, at.batch, {
        status: 'done',
        finished_at: iso(now),
        summary: {
          ...counts,
          release,
          ...(result.timing && { timing: result.timing }),
          ...(result.pacing && { pacing: result.pacing }),
        },
        result_path: path,
      });
      await progress(
        event,
        at,
        {
          ...so,
          pagesCrawled: so.pagesCrawled + counts.pages,
          linksFound: so.linksFound + counts.links,
        },
        now,
      );
      // The row keeps the crawler tests' pages (R2); the step answers as a re-read from the row does.
      return {
        status: 'read',
        pages: counts.pages,
        links: counts.links,
        access_tests: counts.access_tests,
        partial: counts.partial,
        release,
      };
    },

    async failBatch(event, at) {
      await deps.store.endBatch(event.checkId, at.batch, {
        status: 'failed',
        finished_at: iso(deps.now()),
      });
      return {};
    },
  };
}
