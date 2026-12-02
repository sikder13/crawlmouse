/**
 * A running check's `progress` (the contract's ProgressSchema; the `checks_progress` constraint ties
 * it to `status = 'running'`): the crawl screen's steps and counts. Parsed before it is written.
 */
import { CheckPhaseSchema, ProgressSchema, type Check } from '@crawlmouse/types/v2';
import type { BatchAt, RunSoFar } from '../../../../../../inngest/check';
import { fetchEndsAt, phaseEndsAt, renderEndsAt } from './time';

export type Progress = NonNullable<Check['progress']>;
export type Phase = Progress['steps'][number]['phase'];

const PHASES = CheckPhaseSchema.options;

/**
 * The screen step a batch belongs to: the first crawl batch fetches the homepage. That is batch 1, or
 * `firstBatch` on a check's retry run (F-260), which numbers its batches past the first run's.
 */
export const phaseOf = (at: BatchAt, firstBatch = 1): Phase =>
  at.kind === 'access' ? 'crawler_tests' : at.batch === firstBatch ? 'homepage' : 'crawl';

/**
 * `so.waitingSince` is written as `waiting_since`: the post step passes its own when the worker has
 * just answered busy, and null once a batch is taken. `so.discovered` is what discovery found.
 */
/** What progress reads of the run: its counts, and its time plan where a job is running. */
export type ProgressSoFar = Pick<
  RunSoFar,
  'pagesCrawled' | 'linksFound' | 'discovered' | 'waitingSince'
> &
  Partial<Pick<RunSoFar, 'startedAt' | 'pageCap' | 'crawlFrom' | 'busyMs' | 'busyBeforeCrawlMs'>>;

export function progressOf(
  phase: Phase,
  so: ProgressSoFar,
  elapsedMs: number,
  counts: JobCounts = {},
): Progress {
  const now = PHASES.indexOf(phase);
  return ProgressSchema.parse({
    steps: PHASES.map((p, i) => ({
      phase: p,
      state: i < now ? 'done' : i === now ? 'now' : 'next',
    })),
    pages_crawled: so.pagesCrawled,
    pages_estimated: null,
    links_found: so.linksFound,
    elapsed_ms: Math.max(0, Math.round(elapsedMs)),
    // The URLs fetched are in the stored batch results, not in step outputs.
    recent_fetches: [],
    waiting_since: so.waitingSince === null ? null : new Date(so.waitingSince).toISOString(),
    sitemap_urls: so.discovered?.sitemap_urls ?? null,
    robots_txt: so.discovered?.robots_txt ?? null,
    jobs: jobsOf(phase, so, (so.startedAt ?? 0) + Math.max(0, elapsedMs), counts),
  });
}

/** What a step knows of a job's size that the run does not carry: done of total. */
export interface JobCounts {
  /** `from`: when the first batch of crawler tests was posted (epoch ms), the start of their rate. */
  crawler_tests?: { done: number; total: number | null; from?: number | null };
  render?: { done: number; total: number | null };
}
type Job = NonNullable<Progress['jobs']>['crawl'];

/** A job's state by the phase the check is in: before its own phases, in them, or past them. */
function stateOf(phase: Phase, own: readonly Phase[]): Job['state'] {
  const at = PHASES.indexOf(phase);
  if (own.includes(phase)) return 'now';
  return at < PHASES.indexOf(own[0]!) ? 'next' : 'done';
}

/** The share of a job done before its rate is trusted for an expected finish (e1 note 030). */
export const RATE_BASIS = 0.1;

/**
 * A running job's finish: `latest_at`, its time plan's end, by which the run stops it; and `eta_at`,
 * the earlier of that and, once its size is known and it has done RATE_BASIS of it, what its rate
 * since `from` gives. Neither is before `now`. Before the rate has that basis the two are equal, so
 * the page says "at the latest" rather than an estimate that moves with each batch (Q1's 18:56,
 * 18:21, 18:28).
 */
function finishOf(
  end: number,
  done: number,
  total: number | null,
  from: number | null,
  now: number,
): { eta_at: string; latest_at: string } {
  const basis = total !== null && done > 0 && done >= Math.ceil(total * RATE_BASIS);
  const byRate =
    total !== null && from !== null && basis && now > from
      ? now + ((total - done) * (now - from)) / done
      : Number.POSITIVE_INFINITY;
  const latest = Math.max(now, end);
  return {
    eta_at: new Date(Math.max(now, Math.min(latest, byRate))).toISOString(),
    latest_at: new Date(latest).toISOString(),
  };
}
const NOT_RUNNING = { eta_at: null, latest_at: null } as const;

/**
 * Each job of the check as it stands at `now` (owner rule R2). The crawl counts pages, of the sitemap's
 * count (at least what it has read, at most the page cap) once discovery found one; the crawler tests
 * and the render count what their steps pass. A job has an expected finish only while it runs.
 */
export function jobsOf(
  phase: Phase,
  so: ProgressSoFar,
  now: number,
  counts: JobCounts = {},
): NonNullable<Progress['jobs']> {
  /** The run's time plan: needed only by a running job, whose expected finish it bounds. */
  const plan = (): RunSoFar => {
    const { startedAt, pageCap, crawlFrom, busyMs, busyBeforeCrawlMs } = so;
    if (startedAt === undefined || pageCap === undefined)
      throw new Error(`jobsOf: a job runs at ${phase} without the run's time plan`);
    return {
      ...so,
      startedAt,
      pageCap,
      crawlFrom: crawlFrom ?? null,
      busyMs: busyMs ?? 0,
      busyBeforeCrawlMs: busyBeforeCrawlMs ?? 0,
      release: null,
    };
  };
  const sitemap = so.discovered?.sitemap_urls ?? 0;
  const cap = so.pageCap ?? Number.POSITIVE_INFINITY;
  const crawlTotal = sitemap > 0 ? Math.min(cap, Math.max(sitemap, so.pagesCrawled)) : null;
  const crawlState = stateOf(phase, ['homepage', 'crawl']);
  const tests = counts.crawler_tests ?? { done: 0, total: null };
  const testsState = stateOf(phase, ['crawler_tests']);
  const render = counts.render ?? { done: 0, total: null };
  const renderState = stateOf(phase, ['without_js']);
  return {
    crawl: {
      state: crawlState,
      done: so.pagesCrawled,
      total: crawlTotal,
      ...(crawlState === 'now'
        ? finishOf(
            phaseEndsAt({ kind: 'crawl' }, plan(), now),
            so.pagesCrawled,
            crawlTotal,
            so.crawlFrom ?? null,
            now,
          )
        : NOT_RUNNING),
    },
    crawler_tests: {
      state: testsState,
      done: tests.done,
      total: tests.total,
      // R2: the tests' own rate, since their first batch was posted, as the crawl's (e1 note 030).
      ...(testsState === 'now'
        ? finishOf(fetchEndsAt(plan()), tests.done, tests.total, tests.from ?? null, now)
        : NOT_RUNNING),
    },
    render: {
      state: renderState,
      ...render,
      ...(renderState === 'now'
        ? finishOf(renderEndsAt(now, plan()), 0, null, null, now)
        : NOT_RUNNING),
    },
  };
}
