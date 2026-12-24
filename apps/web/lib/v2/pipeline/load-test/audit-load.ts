/**
 * E-4 (issue #512): a set number of audits requested at the same moment, each of a local test site,
 * run to their end, with what each waited for and how long it took.
 *
 * Each audit is requested by `requestCheck` and run by `runCheck` over `checkSteps`, against one
 * crawl worker: the worker's own HTTP service on a loopback port, asked by the app's signed client.
 * What differs from production is as in live.test.ts (PGlite, evidence in memory, no step retries),
 * and the two limits audits share are set here:
 *
 * - step slots: at most `stepSlots` step bodies run at once, first come first served, standing in for
 *   checkFn's account-wide Inngest limit. A run asleep between polls holds none.
 * - worker slots: the worker's `batchConcurrency`; a batch past them is answered busy.
 *
 * Nothing leaves the machine: the sites are loopback servers (local-sites.ts refuses other hosts),
 * the worker listens on 127.0.0.1, and the steps are given an environment built here, so rendering
 * has no credentials and no production value is read through it.
 */
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { cpus, platform } from 'node:os';
import { performance } from 'node:perf_hooks';
import { capsFromEnv, clientFromEnv, inFlightFromEnv } from '@crawlmouse/engine/v2/pipeline';
import {
  PACE,
  runCheck,
  type CheckStepTools,
  type PostOutput,
} from '../../../../../../inngest/check';
import { failureReasonOf, type CheckRequested } from '../../../../../../inngest/check-events';
import {
  CHECK_CONCURRENCY_DEFAULT,
  WORKER_BATCH_SLOTS,
} from '../../../../../../inngest/concurrency';
import { systemClock } from '../../../../../../packages/worker/src/clock';
import { loadConfig } from '../../../../../../packages/worker/src/config';
import { FLOOR_GAP_MS } from '../../../../../../packages/worker/src/politeness/limiter';
import { createWorker } from '../../../../../../packages/worker/src/server';
import { applyAllMigrations, freshDb } from '../../../../__tests__/helpers/pglite-migrations';
import { createWorkerClient } from '../../../worker-client/client';
import { batchIdOf } from '../../../worker-client/types';
import { CRAWL_USER_AGENT } from '../discover';
import { requestCheck } from '../request';
import { NO_DAILY_BUDGET, checkSteps, type StepDeps } from '../steps';
import { memoryEvidenceStore } from '../test-support/memory-evidence';
import { pglitePersistDb } from '../test-support/pglite';
import { sqlPipelineStore } from '../test-support/sql-store';
import { startLocalSites } from './local-sites';
import type { AuditRecord, LoadReport } from './report';

export interface LoadOptions {
  /** Audits requested at once, each of a site of its own. */
  audits: number;
  /** Pages on each site. */
  pages: number;
  /** How long a site takes to answer a request. */
  latencyMs: number;
  stepSlots: number;
  workerSlots: number;
  /** Multiplies the pipeline's sleeps between polls and busy answers. Below 1 for a quick test only. */
  waitScale: number;
}

/** Production's two limits, and the pipeline's own waits. */
export const LOAD_DEFAULTS: LoadOptions = {
  audits: 24,
  pages: 25,
  latencyMs: 150,
  stepSlots: CHECK_CONCURRENCY_DEFAULT,
  workerSlots: WORKER_BATCH_SLOTS,
  waitScale: 1,
};

/** How often a running first batch is asked for its first page: the progress stream's POLL_MS. */
export const FIRST_RESULT_POLL_MS = 1_500;
const SAMPLE_MS = 250;

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** At most `limit` tasks at once, first come first served; `waited` hears how long each one queued. */
export function createSlots(limit: number) {
  let used = 0;
  let peak = 0;
  const waiting: (() => void)[] = [];
  return {
    peak: () => peak,
    async run<T>(task: () => Promise<T>, waited: (ms: number) => void): Promise<T> {
      if (used < limit) {
        used += 1;
        waited(0);
      } else {
        const from = performance.now();
        // The task that ends hands its slot on, so `used` stays as it is.
        await new Promise<void>((r) => waiting.push(r));
        waited(performance.now() - from);
      }
      peak = Math.max(peak, used);
      try {
        return await task();
      } finally {
        const next = waiting.shift();
        if (next) next();
        else used -= 1;
      }
    },
  };
}

const FIRST_POST = /^crawl-1-post(-\d+)?$/;
const ANY_POST = /-(re)?post(-\d+)?$/;

/** What one audit waited for, from its steps in the order they ran. `at` values are milliseconds. */
export function createWaits() {
  let stepWait = 0;
  let workerWait = 0;
  let busySince: number | null = null;
  let queueWait: number | null = null;
  return {
    /** A step queued for a slot. Queued between two busy answers, it is part of the worker's wait. */
    slot(ms: number) {
      if (busySince === null) stepWait += ms;
    },
    /** A step ended at `at`; true when the worker has just taken the audit's first crawl batch. */
    step(id: string, output: unknown, at: number): boolean {
      if (!ANY_POST.test(id)) return false;
      const { status } = output as PostOutput;
      if (status === 'busy') {
        busySince ??= at;
        return false;
      }
      if (busySince !== null) workerWait += at - busySince;
      busySince = null;
      if (status !== 'posted' || !FIRST_POST.test(id)) return false;
      queueWait ??= stepWait + workerWait;
      return true;
    },
    /** The totals when the run ended at `at`; an audit the worker never took waited until then. */
    end(at: number) {
      if (busySince !== null) workerWait += at - busySince;
      busySince = null;
      return {
        queue_wait_ms: Math.round(queueWait ?? stepWait + workerWait),
        step_slot_wait_ms: Math.round(stepWait),
        worker_slot_wait_ms: Math.round(workerWait),
      };
    },
  };
}

/** The commit under test: the build step refuses to run without one. */
const headSha = () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

export async function runAuditLoad(options: LoadOptions): Promise<LoadReport> {
  const commit = headSha();
  const db = await freshDb();
  await applyAllMigrations(db);
  const sites = await startLocalSites(options.audits, options);

  const signingSecret = randomBytes(32).toString('hex');
  const pair = generateKeyPairSync('ed25519');
  const worker = createWorker({
    config: loadConfig({
      WORKER_SIGNING_SECRET: signingSecret,
      WORKER_JWT_PUBLIC_KEY: pair.publicKey.export({ format: 'jwk' }).x,
      BATCH_CONCURRENCY: String(options.workerSlots),
    }),
    fetcher: sites.fetcher(systemClock),
    log: () => undefined,
  });
  await new Promise<void>((r) => worker.server.listen(0, '127.0.0.1', r));
  const client = createWorkerClient({
    url: `http://127.0.0.1:${(worker.server.address() as AddressInfo).port}`,
    signingSecret,
    privateKey: pair.privateKey,
  });

  const store = sqlPipelineStore(db);
  const deps: StepDeps = {
    store,
    evidence: memoryEvidenceStore(),
    persistDb: pglitePersistDb(db),
    worker: () => client,
    now: Date.now,
    nonce: () => randomBytes(24).toString('base64url'),
    env: { VERCEL_GIT_COMMIT_SHA: commit },
    render: {
      client: clientFromEnv({}),
      caps: capsFromEnv({}),
      daily: NO_DAILY_BUDGET,
      inFlight: inFlightFromEnv({}),
    },
    discover: { fetch: sites.fetch, userAgent: CRAWL_USER_AGENT, now: Date.now },
  };
  const steps = checkSteps(deps);
  const slots = createSlots(options.stepSlots);

  const runOne = async (host: string, siteId: string): Promise<AuditRecord> => {
    const requestedAt = Date.now();
    const waits = createWaits();
    let firstResultAt: number | null = null;
    let ended = false;

    const watchFirstPage = async (batchId: string) => {
      while (!ended && firstResultAt === null) {
        const live = await client.readProgress(batchId);
        if (live !== null && live.pages > 0) firstResultAt ??= Date.now();
        else await pause(FIRST_RESULT_POLL_MS);
      }
    };

    const sent: CheckRequested[] = [];
    const { checkId } = await requestCheck(
      {
        store,
        send: async (e) => void sent.push(e.data),
        now: Date.now,
        newId: randomUUID,
        env: {},
      },
      { siteId, trigger: 'first_audit' },
    );
    const event = sent[0]!;
    let watching: Promise<void> | null = null;
    const tools: CheckStepTools = {
      run: async (id, body) => {
        const output = await slots.run(body, waits.slot);
        const at = Date.now();
        if (waits.step(id, output, at)) watching = watchFirstPage(batchIdOf(checkId, 1));
        // A batch that ended between two progress reads shows its pages once it is read.
        if (id === 'crawl-1-read' && (output as { pages?: number }).pages) firstResultAt ??= at;
        return JSON.parse(JSON.stringify(output)) as typeof output;
      },
      sleep: (_id, ms) => pause(ms * options.waitScale),
      sendEvent: async () => undefined,
    };

    let error: string | null = null;
    try {
      await runCheck({ event: { data: event }, step: tools, runId: `load-${checkId}` }, steps);
    } catch (e) {
      // As checkFn's onFailure does once a step has failed for good.
      error = e instanceof Error ? e.message : String(e);
      await steps.fail(event, failureReasonOf(e));
    }
    const endedAt = Date.now();
    ended = true;
    await watching;

    // The database's word on how the check ended, not the run's.
    const check = await store.check(checkId);
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from public.page_results where check_id = $1`,
      [checkId],
    );
    return {
      host,
      status: check.status,
      failure_reason: check.failure_reason,
      error,
      pages: rows[0]!.n,
      site_requests: sites.requests(host),
      ...waits.end(endedAt),
      first_result_ms: firstResultAt === null ? null : firstResultAt - requestedAt,
      completion_ms: endedAt - requestedAt,
    };
  };

  try {
    const queued: { host: string; siteId: string }[] = [];
    for (const host of sites.hosts) {
      const siteId = randomUUID();
      await db.query(`insert into public.sites (id, host) values ($1, $2)`, [siteId, host]);
      queued.push({ host, siteId });
    }

    const running: number[] = [];
    const sampler = setInterval(() => running.push(worker.running()), SAMPLE_MS);
    const loop = performance.eventLoopUtilization();
    const startedAt = Date.now();
    let audits: AuditRecord[];
    try {
      audits = await Promise.all(queued.map((q) => runOne(q.host, q.siteId)));
    } finally {
      clearInterval(sampler);
    }
    return {
      started_at: new Date(startedAt).toISOString(),
      commit,
      machine: { cpus: cpus().length, node: process.versions.node, platform: platform() },
      settings: {
        audits: options.audits,
        pages: options.pages,
        latency_ms: options.latencyMs,
        step_slots: options.stepSlots,
        worker_slots: options.workerSlots,
        wait_scale: options.waitScale,
        busy_wait_ms: PACE.busyWaitS * 1000 * options.waitScale,
      },
      wall_ms: Date.now() - startedAt,
      peak_steps: slots.peak(),
      peak_batches: Math.max(0, ...running),
      mean_batches: running.reduce((a, b) => a + b, 0) / Math.max(1, running.length),
      loop_utilization: performance.eventLoopUtilization(loop).utilization,
      site_gap_ms: FLOOR_GAP_MS,
      audits,
    };
  } finally {
    await worker.idle();
    worker.server.closeAllConnections();
    await new Promise<void>((r) => worker.server.close(() => r()));
    await sites.close();
    await db.close();
  }
}
