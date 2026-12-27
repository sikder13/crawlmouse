import { describe, expect, it } from 'vitest';
import type { CrawlBatchRow } from '../types';
import { NonRetriableError } from 'inngest';
import { GRADE_VERSION } from '@crawlmouse/engine/v2/pipeline';
import type { BatchResult } from '@crawlmouse/types/v2';
import type { BatchAt, RunSoFar } from '../../../../../../inngest/check';
import type { CheckRequested } from '../../../../../../inngest/check-events';
import {
  CHECK,
  HOST,
  PAGE_CAP,
  SITE_ID,
  readRecorded,
  recordedInput,
  seedsOf,
} from '../../../../../../packages/engine/fixtures/v2/build/recorded';
import { WorkerError } from '../../../worker-client/types';
import { putJson } from '../evidence';
import {
  ACCESS_BATCH_BUDGET,
  ACCESS_SLICE_S,
  CONTINUATION_MIN_GAP_MS,
  CRAWL_CEILING_S,
  FIRST_ACCEPT_BY_S,
  MAX_PAGE_CAP,
  MIN_BATCH_S,
} from '../limits';
import { CRAWLER_REGISTRY_V2 } from '@crawlmouse/engine/v2/pipeline';
import { STAGE1_MAX_PAGES } from '../../../../../../packages/engine/src/v2/build/plan';
import { batchSeconds, phaseEndsAt, tailOf } from './time';
import { fakeWorker, memoryStore, queuedCheck } from '../test-support/fakes';
import { crawlRow as unrequestedRow } from '../../../../../../packages/engine/fixtures/v2/build/rows';
import { memoryEvidenceStore } from '../test-support/memory-evidence';
import { accessCounts, batchSteps, countsOf, stagePages, stoppedBy } from './batches';
import type { StepDeps } from './deps';

const T0 = Date.parse('2026-11-05T02:30:00Z');
const EVENT: CheckRequested = {
  checkId: CHECK,
  siteId: SITE_ID,
  accountId: null,
  host: 'built-site.test',
  homepageUrl: HOST,
  trigger: 'first_audit',
  pageCap: PAGE_CAP,
};
const SO: RunSoFar = {
  startedAt: T0,
  pageCap: PAGE_CAP,
  crawlFrom: T0,
  pagesCrawled: 0,
  linksFound: 0,
  release: null,
  busyMs: 0,
  busyBeforeCrawlMs: 0,
  waitingSince: null,
  discovered: null,
};
const CRAWL_1: BatchAt = { kind: 'crawl', batch: 1, stage: null };

/** A crawl row for a URL a batch did not request. */
const unrequested = (url: string) => unrequestedRow({ url, outcome: 'not_requested' });

const renumbered = (b: BatchResult, n: number): BatchResult => ({
  ...b,
  batch_id: `${CHECK}:${n}`,
});

async function setup(results = new Map<number, unknown>()) {
  const clock = { now: T0 };
  const iso = () => new Date(clock.now).toISOString();
  const { worker, posted, refuse, lost, held } = fakeWorker(results);
  const { store, batches, rows } = memoryStore(
    recordedInput().site,
    [queuedCheck(CHECK, SITE_ID, '2026-11-05T02:29:58.000Z', GRADE_VERSION)],
    iso,
  );
  await store.claim(CHECK, 'run-1', null);
  const evidence = memoryEvidenceStore();
  await putJson(evidence, `anon/${SITE_ID}/${CHECK}/seeds.json.gz`, seedsOf(HOST));
  let nonces = 0;
  const deps = {
    store,
    evidence,
    worker: () => worker,
    now: () => clock.now,
    nonce: () => `nonce-${String(++nonces).padStart(16, '0')}`,
    env: {},
  } as unknown as StepDeps;
  return {
    steps: batchSteps(deps),
    deps,
    worker,
    clock,
    posted,
    refuse,
    lost,
    held,
    batches,
    rows,
    evidence,
  };
}

describe('post (finding 2)', () => {
  it('posts the planned URLs with a fresh nonce, after writing its row', async () => {
    const s = await setup();
    const out = await s.steps.post(EVENT, CRAWL_1, SO);
    expect(out).toEqual({ status: 'posted', urls: 50, at: T0, max_seconds: 240 });
    expect(s.posted).toHaveLength(1);
    expect(s.posted[0]).toMatchObject({
      kind: 'crawl',
      check_id: CHECK,
      site_id: SITE_ID,
      site_host: 'built-site.test',
      batch: 1,
      nonce: 'nonce-0000000000000001',
      budget: { max_requests: 400, max_bytes: 128 * 1024 * 1024, max_seconds: 240 },
    });
    expect(s.batches.get(`${CHECK}:1`)).toMatchObject({
      status: 'posted',
      nonce: 'nonce-0000000000000001',
      summary: { urls: 50, max_seconds: 240 },
    });
  });

  it('a retried post finds the batch the worker holds and posts nothing', async () => {
    const s = await setup();
    await s.steps.post(EVENT, CRAWL_1, SO);
    s.clock.now += 30_000;
    const again = await s.steps.post(EVENT, CRAWL_1, SO);
    expect(again).toEqual({ status: 'posted', urls: 50, at: T0, max_seconds: 240 });
    expect(s.posted).toHaveLength(1);
    expect(s.batches.get(`${CHECK}:1`)!.nonce).toBe('nonce-0000000000000001');
  });

  it('a re-post after a loss sends the same URLs with a fresh nonce', async () => {
    const s = await setup();
    await s.steps.post(EVENT, CRAWL_1, SO);
    s.lost.add(1);
    s.held.clear();
    await s.steps.post(EVENT, CRAWL_1, SO);
    expect(s.posted).toHaveLength(2);
    expect(s.posted[1]!.nonce).toBe('nonce-0000000000000002');
    expect(s.posted[1]).toMatchObject({
      urls: (s.posted[0] as unknown as { urls: string[] }).urls,
    });
    expect(s.batches.get(`${CHECK}:1`)!.nonce).toBe('nonce-0000000000000002');
  });

  it('refuses to post a batch that is done, leaving its row and its stored result as they were (correctness 3)', async () => {
    const recorded = readRecorded('batches');
    const s = await setup(new Map([[1, renumbered(recorded[0]!, 1)]]));
    await s.steps.post(EVENT, CRAWL_1, SO);
    await s.steps.read(EVENT, CRAWL_1, SO);
    const done = structuredClone(s.batches.get(`${CHECK}:1`)!);
    expect(done).toMatchObject({
      status: 'done',
      nonce: 'nonce-0000000000000001',
      result_path: `anon/${SITE_ID}/${CHECK}/batch-1.json.gz`,
    });
    // A post of the same batch after it was read: the crawl has URLs left, so one is planned.
    s.clock.now += 30_000;
    await expect(s.steps.post(EVENT, CRAWL_1, SO)).rejects.toThrow(
      `pipeline store: batch 1 of check ${CHECK} is done; it is not posted again`,
    );
    expect(s.batches.get(`${CHECK}:1`)).toEqual(done);
    expect(s.posted).toHaveLength(1);
  });

  it('writes the heartbeat on an attempt that returns, and none on one that throws', async () => {
    const s = await setup();
    const heartbeat = () => s.rows.get(CHECK)!.heartbeat_at;
    // The claim wrote it at T0. The worker does not answer and does not hold the batch: a retry.
    s.refuse.push('network');
    s.clock.now += 30_000;
    await expect(s.steps.post(EVENT, CRAWL_1, SO)).rejects.toMatchObject({ kind: 'network' });
    expect(heartbeat()).toBe(new Date(T0).toISOString());
    s.clock.now += 30_000;
    expect(await s.steps.post(EVENT, CRAWL_1, SO)).toMatchObject({ status: 'posted' });
    expect(heartbeat()).toBe(new Date(T0 + 60_000).toISOString());
  });

  it('writes the heartbeat on each attempt that returns, busy included, so a busy worker does not look like a stall (correctness 10)', async () => {
    const s = await setup();
    const heartbeat = () => s.rows.get(CHECK)!.heartbeat_at;
    s.refuse.push('busy');
    s.clock.now += 30_000;
    expect(await s.steps.post(EVENT, CRAWL_1, SO)).toEqual({ status: 'busy', at: T0 + 30_000 });
    expect(heartbeat()).toBe(new Date(T0 + 30_000).toISOString());
    s.clock.now += 30_000;
    expect(await s.steps.post(EVENT, CRAWL_1, SO)).toMatchObject({ status: 'posted' });
    expect(heartbeat()).toBe(new Date(T0 + 60_000).toISOString());
  });

  it('writes since when the check has waited on a busy answer, keeps it across busy answers, and clears it once a batch is taken (CC-42A decision 4)', async () => {
    const s = await setup(new Map([[1, renumbered(readRecorded('batches')[0]!, 1)]]));
    const found = { sitemap_urls: 12, robots_txt: 'found' as const };
    s.refuse.push('busy', 'busy');
    const first = await s.steps.post(EVENT, CRAWL_1, { ...SO, discovered: found });
    expect(first).toEqual({ status: 'busy', at: T0 });
    expect(s.rows.get(CHECK)!.progress).toMatchObject({
      waiting_since: new Date(T0).toISOString(),
      sitemap_urls: 12,
      robots_txt: 'found',
    });
    // The orchestration hands the wait's start back on the next post; a second busy keeps it.
    s.clock.now = T0 + 30_000;
    await s.steps.post(EVENT, CRAWL_1, { ...SO, discovered: found, waitingSince: T0 });
    expect(s.rows.get(CHECK)!.progress?.waiting_since).toBe(new Date(T0).toISOString());
    s.clock.now = T0 + 60_000;
    const taken = await s.steps.post(EVENT, CRAWL_1, {
      ...SO,
      discovered: found,
      waitingSince: T0,
    });
    expect(taken.status).toBe('posted');
    expect(s.rows.get(CHECK)!.progress).toMatchObject({ waiting_since: null, sitemap_urls: 12 });
  });

  it('answers busy and paused as outputs, and counts batch_exists as posted', async () => {
    const s = await setup();
    s.refuse.push('busy', 'paused', 'batch_exists');
    expect(await s.steps.post(EVENT, CRAWL_1, SO)).toEqual({ status: 'busy', at: T0 });
    expect(await s.steps.post(EVENT, CRAWL_1, SO)).toEqual({ status: 'paused' });
    expect(await s.steps.post(EVENT, CRAWL_1, SO)).toMatchObject({ status: 'posted' });
  });

  it('after a timeout, asks the worker: posted when it holds the batch, a retry when not', async () => {
    const s = await setup();
    const real = s.worker.postBatch;
    s.worker.postBatch = async (b) => {
      await real(b);
      throw new WorkerError('timeout', null, null);
    };
    expect(await s.steps.post(EVENT, CRAWL_1, SO)).toMatchObject({ status: 'posted' });
    s.refuse.push('network');
    s.worker.postBatch = real;
    await expect(
      s.steps.post(EVENT, { kind: 'crawl', batch: 2, stage: null }, SO),
    ).rejects.toMatchObject({ name: 'WorkerError', kind: 'network' });
  });

  describe('the done signal (PR 5a)', () => {
    const says = (s: Awaited<ReturnType<typeof setup>>, signals: boolean) => {
      const real = s.worker.postBatch;
      s.worker.postBatch = async (b) => ({ ...(await real(b)), signals });
    };

    it('passes on that the worker will signal this batch', async () => {
      const s = await setup();
      says(s, true);
      expect(await s.steps.post(EVENT, CRAWL_1, SO)).toMatchObject({
        status: 'posted',
        signals: true,
      });
    });

    it('claims nothing when the worker did not say so', async () => {
      const s = await setup();
      expect(await s.steps.post(EVENT, CRAWL_1, SO)).not.toHaveProperty('signals');
    });

    it('claims nothing on a retry whose first post the worker took: it may have ended', async () => {
      const s = await setup();
      const real = s.worker.postBatch;
      s.worker.postBatch = async (b) => {
        await real(b);
        throw new WorkerError('timeout', null, null);
      };
      expect(await s.steps.post(EVENT, CRAWL_1, SO)).not.toHaveProperty('signals');
    });

    it('claims nothing on a batch the worker already holds', async () => {
      const s = await setup();
      s.worker.postBatch = async () => {
        throw new WorkerError('batch_exists', 409, 'batch_exists');
      };
      expect(await s.steps.post(EVENT, CRAWL_1, SO)).not.toHaveProperty('signals');
    });

    it.each(['running', 'failed'] as const)(
      'a read that finds the batch %s says so',
      async (status) => {
        const s = await setup();
        await s.steps.post(EVENT, CRAWL_1, SO);
        s.worker.pollBatch = async () =>
          status === 'running'
            ? { status, progress: { urls_done: 1, urls_total: 2, requests: 1 } }
            : { status };
        expect(await s.steps.read(EVENT, CRAWL_1, SO)).toEqual({ status });
      },
    );
  });

  it('fails the check on a refusal that a retry cannot change', async () => {
    const s = await setup();
    s.refuse.push('unauthorized', 'invalid');
    await expect(s.steps.post(EVENT, CRAWL_1, SO)).rejects.toThrow(
      'check failed: worker_unavailable',
    );
    await expect(s.steps.post(EVENT, CRAWL_1, SO)).rejects.toThrow('check failed: internal');
  });

  it('without worker credentials, fails the check worker_unavailable', async () => {
    const s = await setup();
    const steps = batchSteps({ ...s.deps, worker: () => null });
    await expect(steps.post(EVENT, CRAWL_1, SO)).rejects.toThrow(
      'check failed: worker_unavailable',
    );
  });

  it('fails the check worker_unavailable, non-retriably, when the client cannot be built (correctness 1)', async () => {
    const s = await setup();
    const steps = batchSteps({
      ...s.deps,
      worker: () => {
        throw new Error('WORKER_JWT_PRIVATE_KEY_PKCS8_B64 is not a base64 PKCS8 DER private key');
      },
    });
    for (const call of [
      () => steps.post(EVENT, CRAWL_1, SO),
      () => steps.poll(EVENT, CRAWL_1, SO),
      () => steps.read(EVENT, CRAWL_1, SO),
    ]) {
      const failure = await call().then(
        () => null,
        (e: unknown) => e,
      );
      expect(failure).toBeInstanceOf(NonRetriableError);
      expect(failure).toMatchObject({ message: 'check failed: worker_unavailable' });
    }
    // failBatch needs no worker, so it still ends a batch.
    await s.steps.post(EVENT, CRAWL_1, SO);
    await steps.failBatch(EVENT, CRAWL_1);
    expect(s.batches.get(`${CHECK}:1`)!.status).toBe('failed');
  });

  it('cuts max_seconds to what the crawl ceiling leaves, and posts nothing under the minimum', async () => {
    // F-247: a crawl batch may run to the ceiling; its poll grace and poll fall in the access slice.
    const s = await setup();
    s.clock.now = T0 + (CRAWL_CEILING_S - 200) * 1000;
    expect(await s.steps.post(EVENT, CRAWL_1, SO)).toMatchObject({ max_seconds: 200 });
    s.clock.now = T0 + (CRAWL_CEILING_S - MIN_BATCH_S) * 1000;
    expect(await s.steps.post(EVENT, { kind: 'crawl', batch: 2, stage: null }, SO)).toMatchObject({
      max_seconds: MIN_BATCH_S,
    });
    s.clock.now = T0 + (CRAWL_CEILING_S - MIN_BATCH_S + 1) * 1000;
    expect(await s.steps.post(EVENT, { kind: 'crawl', batch: 3, stage: null }, SO)).toEqual({
      status: 'none',
      why: 'no_time',
    });
  });

  it('plans nothing more once the crawl has asked for every URL', async () => {
    const recorded = readRecorded('batches');
    const s = await setup(
      new Map([
        [1, renumbered(recorded[0]!, 1)],
        [2, renumbered(recorded[1]!, 2)],
      ]),
    );
    for (const n of [1, 2]) {
      const at: BatchAt = { kind: 'crawl', batch: n, stage: null };
      await s.steps.post(EVENT, at, SO);
      expect(await s.steps.read(EVENT, at, SO)).toMatchObject({ status: 'read' });
    }
    expect(await s.steps.post(EVENT, { kind: 'crawl', batch: 3, stage: null }, SO)).toEqual({
      status: 'none',
      why: 'done',
    });
  });
});

// R1 step 5: a continuation's run plans its crawl from every batch the check stored, the earlier
// runs' included. Batch 1 is read by the first run; the continuation numbers its batches from 3.
describe('post: a continuation continues the crawl the earlier runs stored (R1)', () => {
  const recorded = readRecorded('batches');
  const CONTINUED: CheckRequested = { ...EVENT, continuation: { n: 1, firstBatch: 3 } };
  const CRAWL_3: BatchAt = { kind: 'crawl', batch: 3, stage: null };
  const urlsOf = (b: BatchResult) => (b.kind === 'crawl' ? b.pages.map((p) => p.url).sort() : []);

  /** The first run's batch 1 posted and read, as the continuation's run finds it. */
  async function afterFirstRun() {
    const s = await setup(new Map([[1, renumbered(recorded[0]!, 1)]]));
    await s.steps.post(EVENT, CRAWL_1, SO);
    expect(await s.steps.read(EVENT, CRAWL_1, SO)).toMatchObject({ status: 'read', pages: 50 });
    return s;
  }

  it('asks for the URLs after the earlier runs’ batches, and none of theirs again', async () => {
    const s = await afterFirstRun();
    expect(await s.steps.post(CONTINUED, CRAWL_3, SO)).toMatchObject({ status: 'posted' });
    const asked = (s.posted[1] as unknown as { urls: string[] }).urls;
    for (const url of urlsOf(recorded[0]!)) expect(asked).not.toContain(url);
    // Independent truth: the recorded crawl's second batch is what came after its first.
    expect([...asked].sort()).toEqual(urlsOf(recorded[1]!));
  });

  it('keeps the page cap across runs: the earlier runs’ pages count against it', async () => {
    const s = await afterFirstRun();
    expect(
      await s.steps.post({ ...CONTINUED, pageCap: 54 }, CRAWL_3, { ...SO, pageCap: 54 }),
    ).toMatchObject({ status: 'posted', urls: 4 });
    const full = await afterFirstRun();
    expect(
      await full.steps.post({ ...CONTINUED, pageCap: 50 }, CRAWL_3, { ...SO, pageCap: 50 }),
    ).toEqual({ status: 'none', why: 'done' });
    expect(full.posted).toHaveLength(1);
  });

  // R1 step 5b: a batch cut short writes a `not_requested` row for each URL it did not request. A
  // continuation asks those again; the run that wrote them does not.
  it('asks again the URLs an earlier run’s cut batch did not request, and the run that cut it does not', async () => {
    const CUT_URLS = 5;
    const b1 = structuredClone(recorded[0]!);
    if (b1.kind !== 'crawl') throw new Error('the recorded first batch is a crawl');
    const cut = new Set(b1.pages.slice(-CUT_URLS).map((p) => p.url));
    b1.pages = b1.pages.map((p) =>
      cut.has(p.url) ? { ...unrequested(p.url), check_id: p.check_id } : p,
    );
    b1.link_edges = b1.link_edges.filter((e) => !cut.has(e.from_url));
    b1.partial = { reasons: ['budget_seconds'] };
    const s = await setup(new Map([[1, renumbered(b1, 1)]]));
    await s.steps.post(EVENT, CRAWL_1, SO);
    expect(await s.steps.read(EVENT, CRAWL_1, SO)).toMatchObject({ status: 'read', partial: true });

    // The same run's next batch asks none of them: they count as asked within it.
    expect(await s.steps.post(EVENT, { kind: 'crawl', batch: 2, stage: null }, SO)).toMatchObject({
      status: 'posted',
    });
    const sameRun = (s.posted[1] as unknown as { urls: string[] }).urls;
    for (const url of cut) expect(sameRun).not.toContain(url);

    // A continuation, its batches from 3, asks every one of them again.
    const s2 = await setup(new Map([[1, renumbered(b1, 1)]]));
    await s2.steps.post(EVENT, CRAWL_1, SO);
    await s2.steps.read(EVENT, CRAWL_1, SO);
    expect(await s2.steps.post(CONTINUED, CRAWL_3, SO)).toMatchObject({ status: 'posted' });
    const continued = (s2.posted[1] as unknown as { urls: string[] }).urls;
    for (const url of cut) expect(continued).toContain(url);
    // Independent truth: with them, what the recorded crawl's second batch asked for, and nothing else.
    expect([...continued].sort()).toEqual([...cut, ...urlsOf(recorded[1]!)].sort());
  });

  it('tests no page again that the earlier runs’ crawler tests covered', async () => {
    // The first run read the recorded crawl (1, 2) and the crawler tests' stage 1 (3).
    const s = await setup(new Map(recorded.map((b, i) => [i + 1, renumbered(b, i + 1)])));
    const first: BatchAt[] = [
      CRAWL_1,
      { kind: 'crawl', batch: 2, stage: null },
      { kind: 'access', batch: 3, stage: 1 },
    ];
    for (const at of first) {
      await s.steps.post(EVENT, at, SO);
      expect(await s.steps.read(EVENT, at, SO)).toMatchObject({ status: 'read' });
    }
    const tested = (b: BatchResult) =>
      b.kind === 'access' ? [...new Set(b.access_tests.map((t) => t.page_url))].sort() : [];
    const CONTINUED_5 = { ...EVENT, continuation: { n: 1, firstBatch: 5 } };
    // Stage 1's pages all hold crawler tests: nothing is planned for it.
    expect(await s.steps.post(CONTINUED_5, { kind: 'access', batch: 5, stage: 1 }, SO)).toEqual({
      status: 'none',
      why: 'done',
    });
    expect(s.posted).toHaveLength(3);
    // Stage 2's pages hold none, so they are planned: the pages the recording's stage 2 tested.
    expect(
      await s.steps.post(CONTINUED_5, { kind: 'access', batch: 5, stage: 2 }, SO),
    ).toMatchObject({ status: 'posted' });
    const asked = (s.posted[3] as unknown as { pages: { url: string }[] }).pages.map((p) => p.url);
    expect([...asked].sort()).toEqual(tested(recorded[3]!));
    for (const url of tested(recorded[2]!)) expect(asked).not.toContain(url);
  });
});

// R1, owner choice (a): a continuation asks the site more gently than the first run did. Every batch
// of a continuation carries `pace`; a first run's, and F-260's retry's, carry none, as before.
describe('post: a continuation asks more gently (R1, owner choice (a))', () => {
  const recorded = readRecorded('batches');
  const paceOf = (posted: unknown) =>
    Object.hasOwn(posted as object, 'pace') ? (posted as { pace: unknown }).pace : 'absent';

  it('a first run’s and a retry’s crawl and access posts carry no pace', async () => {
    for (const event of [EVENT, { ...EVENT, retry: { firstBatch: 1 } }]) {
      const s = await setup(new Map(recorded.map((b, i) => [i + 1, renumbered(b, i + 1)])));
      const runs: BatchAt[] = [
        CRAWL_1,
        { kind: 'crawl', batch: 2, stage: null },
        { kind: 'access', batch: 3, stage: 1 },
      ];
      for (const at of runs) {
        expect(await s.steps.post(event, at, SO)).toMatchObject({ status: 'posted' });
        await s.steps.read(event, at, SO);
      }
      expect(s.posted.map((p) => (p as { kind: string }).kind)).toEqual([
        'crawl',
        'crawl',
        'access',
      ]);
      for (const p of s.posted) expect(paceOf(p)).toBe('absent');
    }
  });

  it('each continuation’s crawl and access posts carry pace, at 850 ms between request starts', async () => {
    expect(CONTINUATION_MIN_GAP_MS).toBe(850);
    for (const n of [1, 2]) {
      // The first run read batch 1; the continuation, from batch 3, reads the recorded crawl's second.
      const s = await setup(
        new Map([
          [1, renumbered(recorded[0]!, 1)],
          [3, renumbered(recorded[1]!, 3)],
        ]),
      );
      await s.steps.post(EVENT, CRAWL_1, SO);
      await s.steps.read(EVENT, CRAWL_1, SO);
      const CONTINUED = { ...EVENT, continuation: { n, firstBatch: 3 } };
      const crawl: BatchAt = { kind: 'crawl', batch: 3, stage: null };
      expect(await s.steps.post(CONTINUED, crawl, SO)).toMatchObject({ status: 'posted' });
      expect(await s.steps.read(CONTINUED, crawl, SO)).toMatchObject({ status: 'read' });
      const access: BatchAt = { kind: 'access', batch: 4, stage: 1 };
      expect(await s.steps.post(CONTINUED, access, SO)).toMatchObject({ status: 'posted' });
      expect(s.posted.map((p) => (p as { kind: string }).kind)).toEqual([
        'crawl',
        'crawl',
        'access',
      ]);
      expect(paceOf(s.posted[0])).toBe('absent');
      expect(paceOf(s.posted[1])).toEqual({ min_gap_ms: 850 });
      expect(paceOf(s.posted[2])).toEqual({ min_gap_ms: 850 });
    }
  });

  // The gap is chosen so that stage 1's crawler tests still fit one access batch of a continuation
  // whose crawl ran to its end: the access slice, less the access batch's own grace and poll. Each
  // page asks the control, each testable crawler and the canary; robots.txt on up to four origins.
  // Starts are measured start to start, so n requests need (n - 1) gaps.
  it('fits stage 1’s crawler tests in the access window at every page cap, and the next 50 ms would not at the largest', () => {
    const perPage = 1 + CRAWLER_REGISTRY_V2.filter((e) => e.testable).length + 1;
    const starts = STAGE1_MAX_PAGES * perPage + 4;
    const windowMs = (pageCap: number) => {
      const so: RunSoFar = {
        ...SO,
        pageCap,
        crawlFrom: SO.startedAt + FIRST_ACCEPT_BY_S * 1000,
      };
      // The crawl's last batch is read as it ends (the worker's done signal), and stage 1 is posted.
      const now = phaseEndsAt({ kind: 'crawl' }, so, so.crawlFrom!);
      const seconds = batchSeconds(
        phaseEndsAt({ kind: 'access' }, so, now),
        now,
        ACCESS_BATCH_BUDGET.max_seconds,
        tailOf('access'),
        pageCap,
      );
      expect(seconds).not.toBeNull();
      return seconds! * 1000;
    };
    for (const cap of [PAGE_CAP, MAX_PAGE_CAP]) {
      expect((starts - 1) * CONTINUATION_MIN_GAP_MS).toBeLessThanOrEqual(windowMs(cap));
    }
    expect((starts - 1) * (CONTINUATION_MIN_GAP_MS + 50)).toBeGreaterThan(windowMs(MAX_PAGE_CAP));
    // Independent truth: 25 pages of 8 requests and 4 robots.txt reads, in 300 s less 60 s and 60 s.
    expect([starts, windowMs(MAX_PAGE_CAP)]).toEqual([204, (ACCESS_SLICE_S - 120) * 1000]);
  });
});

// R1 step 7: an access batch cut short writes, for each page it did not reach, one row per crawler
// with no request in it. A continuation tests those pages again; the run that cut them does not.
describe('post: a continuation tests the pages an earlier run’s cut access batch did not test (R1)', () => {
  const recorded = readRecorded('batches');
  const stage1 = recorded[2]!;
  if (stage1.kind !== 'access') throw new Error('the recorded third batch is stage 1’s tests');
  const pagesOf = (b: BatchResult) =>
    b.kind === 'access' ? [...new Set(b.access_tests.map((t) => t.page_url))] : [];
  const CUT = new Set(pagesOf(stage1).slice(-2));
  let n = 0;
  const cutStage1: BatchResult = {
    ...stage1,
    access_tests: stage1.access_tests.flatMap((t) =>
      !CUT.has(t.page_url)
        ? [t]
        : t.identity_role !== 'crawler'
          ? []
          : [
              {
                ...t,
                id: `f1000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
                verdict: 'not_measured' as const,
                evidence_class: 'simulated' as const,
                cause: null,
                limitations: ['was not requested, because the batch ran out of time'],
                request_headers: [],
                raw_status: null,
                final_url: null,
                headers: [],
                byte_count: null,
                word_count: null,
                body_excerpt: null,
                method: null,
                http_version: null,
                witness: null,
                timing: null,
              },
            ],
    ),
    partial: { reasons: ['budget_seconds'] },
  };
  const ACCESS_4: BatchAt = { kind: 'access', batch: 4, stage: 1 };

  /** The first run read the recorded crawl (1, 2) and stage 1 cut before its last two pages (3). */
  async function afterFirstRun() {
    const s = await setup(
      new Map<number, unknown>([
        [1, renumbered(recorded[0]!, 1)],
        [2, renumbered(recorded[1]!, 2)],
        [3, renumbered(cutStage1, 3)],
      ]),
    );
    const first: BatchAt[] = [
      CRAWL_1,
      { kind: 'crawl', batch: 2, stage: null },
      { kind: 'access', batch: 3, stage: 1 },
    ];
    for (const at of first) {
      await s.steps.post(EVENT, at, SO);
      expect(await s.steps.read(EVENT, at, SO)).toMatchObject({ status: 'read' });
    }
    return s;
  }

  it('tests again exactly the pages the cut batch did not reach, and the run that cut it tests none', async () => {
    const same = await afterFirstRun();
    expect(await same.steps.post(EVENT, ACCESS_4, SO)).toEqual({ status: 'none', why: 'done' });
    expect(same.posted).toHaveLength(3);

    const s = await afterFirstRun();
    const CONTINUED_4 = { ...EVENT, continuation: { n: 1, firstBatch: 4 } };
    expect(await s.steps.post(CONTINUED_4, ACCESS_4, SO)).toMatchObject({
      status: 'posted',
      urls: CUT.size,
    });
    const asked = (s.posted[3] as unknown as { pages: { url: string }[] }).pages.map((p) => p.url);
    expect([...asked].sort()).toEqual([...CUT].sort());
  });
});

describe('stagePages', () => {
  const page = {
    url: 'https://x.test/a',
    template_key: '/',
    stage: 1 as const,
    picked_for: 'homepage' as const,
  };
  it('plans stage 2 only when stage 1 found it needed', () => {
    expect(stagePages({ stage1: [page], stage2_needed: false, stage2: [] }, 2, new Map())).toEqual({
      none: 'not_needed',
    });
    expect(stagePages({ stage1: [page], stage2_needed: null, stage2: [] }, 2, new Map())).toEqual({
      none: 'not_needed',
    });
    expect(stagePages({ stage1: [page], stage2_needed: true, stage2: [] }, 2, new Map())).toEqual({
      none: 'done',
    });
    expect(
      stagePages(
        { stage1: [page], stage2_needed: true, stage2: [{ ...page, stage: 2 }] },
        2,
        new Map(),
      ),
    ).toEqual({ kind: 'access', pages: [{ url: page.url, template_key: '/' }] });
    expect(stagePages({ stage1: [], stage2_needed: null, stage2: [] }, 1, new Map())).toEqual({
      none: 'done',
    });
  });

  // R1 step 5: a continuation does not test again a page an earlier run's crawler tests covered.
  it('leaves out a page the check already holds a crawler test of, and plans nothing when none is left', () => {
    const other = { ...page, url: 'https://x.test/b', picked_for: 'template' as const };
    const s = { stage1: [page, other], stage2_needed: null, stage2: [] };
    expect(stagePages(s, 1, new Map(), new Set([page.url]))).toEqual({
      kind: 'access',
      pages: [{ url: other.url, template_key: '/' }],
    });
    expect(stagePages(s, 1, new Map(), new Set([page.url, other.url]))).toEqual({ none: 'done' });
  });
});

describe('stagePages: the address an access test asks (F-252)', () => {
  it('asks a page where the crawl found it answering, not at its canonical spelling', () => {
    const page = {
      url: 'https://x.test/about',
      template_key: '/',
      stage: 1 as const,
      picked_for: 'homepage' as const,
    };
    const rows = new Map([
      [page.url, { url: page.url, final_url: 'https://x.test/about/', status_code: 200 }],
    ]);
    expect(stagePages({ stage1: [page], stage2_needed: null, stage2: [] }, 1, rows)).toEqual({
      kind: 'access',
      pages: [{ url: 'https://x.test/about/', template_key: '/' }],
    });
  });
});

describe('poll (finding 13)', () => {
  it('returns the status and its time only, and writes the heartbeat', async () => {
    const s = await setup();
    await s.steps.post(EVENT, CRAWL_1, SO);
    s.clock.now += 5_000;
    expect(await s.steps.poll(EVENT, CRAWL_1, SO)).toEqual({ status: 'running', at: T0 + 5_000 });
  });

  it('reads a worker that did not answer as unreachable, not as a failure', async () => {
    const s = await setup();
    s.worker.pollBatch = async () => {
      throw new WorkerError('timeout', null, null);
    };
    expect(await s.steps.poll(EVENT, CRAWL_1, SO)).toEqual({ status: 'unreachable', at: T0 });
  });
});

describe('read (finding 3)', () => {
  it('stores the result, marks the row done with its counts and release', async () => {
    const recorded = readRecorded('batches');
    const s = await setup(new Map([[1, renumbered(recorded[0]!, 1)]]));
    await s.steps.post(EVENT, CRAWL_1, SO);
    expect(await s.steps.read(EVENT, CRAWL_1, SO)).toEqual({
      status: 'read',
      pages: 50,
      links: (recorded[0] as { link_edges: unknown[] }).link_edges.length,
      access_tests: 0,
      partial: recorded[0]!.partial !== null,
      release: 'unreleased',
    });
    expect(s.batches.get(`${CHECK}:1`)).toMatchObject({
      status: 'done',
      result_path: `anon/${SITE_ID}/${CHECK}/batch-1.json.gz`,
      summary: { release: 'unreleased', pages: 50 },
    });
    expect(s.evidence.objects.has(`anon/${SITE_ID}/${CHECK}/batch-1.json.gz`)).toBe(true);
  });

  it('returns the stored summary of a row already done, without asking the worker (correctness 3)', async () => {
    const recorded = readRecorded('batches');
    const s = await setup(new Map([[1, renumbered(recorded[0]!, 1)]]));
    await s.steps.post(EVENT, CRAWL_1, SO);
    const first = await s.steps.read(EVENT, CRAWL_1, SO);
    // A retry of the step after it stored the result, against a worker restarted since.
    s.worker.pollBatch = async () => {
      throw new Error('read asked the worker for a batch it had read');
    };
    expect(await s.steps.read(EVENT, CRAWL_1, SO)).toEqual(first);
    expect(s.batches.get(`${CHECK}:1`)).toMatchObject({
      status: 'done',
      result_path: `anon/${SITE_ID}/${CHECK}/batch-1.json.gz`,
    });
  });

  it('keeps the worker’s request timing on the row, and answers a retry as it answered the read (F-247)', async () => {
    const recorded = readRecorded('batches');
    const timing = {
      requests: 52,
      fetch_ms_p50: 310,
      fetch_ms_p90: 640,
      fetch_ms_max: 1210,
      fetch_ms_total: 17_400,
      idle_ms_total: 33_100,
    };
    const s = await setup(new Map([[1, { ...renumbered(recorded[0]!, 1), timing }]]));
    await s.steps.post(EVENT, CRAWL_1, SO);
    const first = await s.steps.read(EVENT, CRAWL_1, SO);
    expect(s.batches.get(`${CHECK}:1`)).toMatchObject({ summary: { timing } });
    expect(first).not.toHaveProperty('timing');
    expect(await s.steps.read(EVENT, CRAWL_1, SO)).toEqual(first);
  });

  it('keeps the pace each site was asked at on the row, and answers a retry the same (E-3)', async () => {
    const recorded = readRecorded('batches');
    const pacing = [
      {
        site: 'example.com',
        requests: 58,
        gap_ms_first: 500,
        gap_ms_min: 350,
        gap_ms_max: 1400,
        gap_ms_last: 1300,
        slowdowns: 2,
      },
    ];
    const s = await setup(new Map([[1, { ...renumbered(recorded[0]!, 1), pacing }]]));
    await s.steps.post(EVENT, CRAWL_1, SO);
    const first = await s.steps.read(EVENT, CRAWL_1, SO);
    expect(s.batches.get(`${CHECK}:1`)).toMatchObject({ summary: { pacing } });
    expect(first).not.toHaveProperty('pacing');
    expect(await s.steps.read(EVENT, CRAWL_1, SO)).toEqual(first);
  });

  it('gives not_found when the worker no longer holds the batch', async () => {
    const s = await setup();
    expect(await s.steps.read(EVENT, CRAWL_1, SO)).toEqual({ status: 'not_found' });
  });

  it('refuses a result of another batch, or one the contract refuses', async () => {
    const recorded = readRecorded('batches');
    const s = await setup(
      new Map<number, unknown>([
        [1, renumbered(recorded[0]!, 2)],
        [2, { ...renumbered(recorded[0]!, 2), requests: -1 }],
      ]),
    );
    await s.steps.post(EVENT, CRAWL_1, SO);
    await expect(s.steps.read(EVENT, CRAWL_1, SO)).rejects.toThrow('check failed: internal');
    const second: BatchAt = { kind: 'crawl', batch: 2, stage: null };
    await s.steps.post(EVENT, second, SO);
    await expect(s.steps.read(EVENT, second, SO)).rejects.toThrow('check failed: internal');
  });
});

describe('failBatch', () => {
  it('marks a posted batch failed', async () => {
    const s = await setup();
    await s.steps.post(EVENT, CRAWL_1, SO);
    await s.steps.failBatch(EVENT, CRAWL_1);
    expect(s.batches.get(`${CHECK}:1`)).toMatchObject({
      status: 'failed',
      finished_at: '2026-11-05T02:30:00.000Z',
    });
  });
});

describe('accessCounts: the crawler tests’ pages, done of total (owner rule R2)', () => {
  const row = (batch: number, kind: 'crawl' | 'access', status: string, summary: unknown) =>
    ({
      check_id: 'c',
      batch,
      kind,
      nonce: 'n',
      status,
      posted_at: '2026-11-08T12:00:00Z',
      finished_at: null,
      summary,
      result_path: null,
    }) as CrawlBatchRow;
  const read = (pages?: number) => ({
    pages: 0,
    links: 0,
    access_tests: 40,
    ...(pages === undefined ? {} : { access_pages: pages }),
    partial: false,
    release: 'r1',
  });

  it('a read access batch counts the pages it tested; a posted one, the pages planned', () => {
    expect(
      accessCounts([
        row(1, 'crawl', 'done', {
          pages: 60,
          links: 9,
          access_tests: 0,
          partial: false,
          release: 'r1',
        }),
        row(3, 'access', 'done', read(24)),
        row(4, 'access', 'posted', { urls: 26, max_seconds: 120 }),
      ]),
    ).toEqual({ done: 24, total: 50, from: Date.parse('2026-11-08T12:00:00Z') });
  });

  it('a row read before the pages were kept counts none, and crawl batches never count', () => {
    expect(
      accessCounts([
        row(3, 'access', 'done', read()),
        row(1, 'crawl', 'posted', { urls: 9, max_seconds: 60 }),
      ]),
    ).toEqual({
      done: 0,
      total: 0,
      // When the first crawler-test batch was posted: the start of the tests' rate (e1 note 030).
      from: Date.parse('2026-11-08T12:00:00Z'),
    });
    expect(accessCounts([row(1, 'crawl', 'posted', { urls: 9, max_seconds: 60 })]).from).toBeNull();
  });
});

describe('stoppedBy: what stopped a batch at its site (Q1’s break R3b)', () => {
  const finding = (reason: string) => ({
    kind: 'site_stopped' as const,
    site: 'example.com',
    reason,
    at: '2026-11-08T12:00:00Z',
    until: '2026-11-08T12:10:00Z',
    requests_refused: true,
  });
  it('the reason of the batch’s site-stop finding, and null with none', () => {
    const result = (findings: unknown[]) =>
      ({ findings }) as unknown as Parameters<typeof stoppedBy>[0];
    // S-610: a worker of before the rename sends the old name; the row is written with the new one.
    for (const sent of ['six_consecutive_429_responses', 'three_429_responses'] as const)
      expect(stoppedBy(result([finding(sent)])), sent).toBe('six_consecutive_429_responses');
    expect(stoppedBy(result([finding('four_consecutive_challenged_pages')]))).toBe(
      'four_consecutive_challenged_pages',
    );
    // A name this build does not know is kept as `unknown`, never as sent.
    expect(stoppedBy(result([finding('connection_resets')]))).toBe('unknown');
    expect(stoppedBy(result([]))).toBeNull();
  });

  it('any name in a stored summary leaves the row’s counts readable (S-610)', () => {
    const row = (stopped_by: string | null) =>
      ({
        kind: 'access',
        status: 'done',
        posted_at: '2026-11-08T12:00:00Z',
        summary: {
          pages: 0,
          links: 0,
          access_tests: 9,
          access_pages: 3,
          partial: true,
          release: null,
          stopped_by,
        },
      }) as unknown as Parameters<typeof accessCounts>[0][number];
    for (const by of [null, 'three_429_responses', 'unknown', 'connection_resets'])
      expect(accessCounts([row(by)]).done, String(by)).toBe(3);
  });

  it('is kept in the batch’s read summary, which the failed page reads', () => {
    const access = {
      kind: 'access',
      access_tests: [],
      findings: [finding('six_consecutive_429_responses')],
      partial: { reasons: ['site_stopped'] },
    } as unknown as Parameters<typeof countsOf>[0];
    expect(countsOf(access).stopped_by).toBe('six_consecutive_429_responses');
  });
});

describe('countsOf: what a crawl batch’s pages answered', () => {
  const page = (
    outcome: string,
    status_code: number | null,
    response: string | null = null,
    final_url: string | null = null,
  ) => ({ outcome, status_code, response, final_url, url: 'https://shop.example/a' });
  const crawl = (pages: unknown[]) =>
    ({
      kind: 'crawl',
      pages,
      link_edges: [],
      findings: [],
      partial: null,
    }) as unknown as Parameters<typeof countsOf>[0];

  // ebay (staging fe4ab547): 500 pages answered 403. The failed page says so from these counts.
  it('counts the fetched pages by status, challenge and the host a redirect away led to', () => {
    const counts = countsOf(
      crawl([
        page('fetched', 403, 'refused'),
        page('fetched', 403, 'refused'),
        page('fetched', 404, 'gone'),
        // A challenge can come as a 503: kept apart from a server error.
        page('fetched', 503, 'challenged'),
        page('fetched', 503, 'error'),
        page('fetched', 301, 'redirected_away', 'https://www.newshop.example/a'),
        // A redirect within the site that stopped (too many hops) names no host.
        page('fetched', 302, 'error', 'https://shop.example/b'),
        page('failed', null),
        page('not_requested', null),
        // A URL robots.txt kept us from carries robots.txt's own status: not the page's answer.
        page('robots_disallowed', 200),
      ]),
    );
    expect(counts.answers).toEqual([
      { status: 403, challenged: false, moved_to: null, pages: 2 },
      { status: 301, challenged: false, moved_to: 'www.newshop.example', pages: 1 },
      { status: 302, challenged: false, moved_to: null, pages: 1 },
      { status: 404, challenged: false, moved_to: null, pages: 1 },
      { status: 503, challenged: false, moved_to: null, pages: 1 },
      { status: 503, challenged: true, moved_to: null, pages: 1 },
    ]);
    expect(counts.pages).toBe(7);
  });

  it('is empty for a batch that fetched nothing, and for an access batch', () => {
    expect(countsOf(crawl([page('failed', null)])).answers).toEqual([]);
    const access = {
      kind: 'access',
      access_tests: [],
      findings: [],
      partial: null,
    } as unknown as Parameters<typeof countsOf>[0];
    expect(countsOf(access).answers).toEqual([]);
  });

  it('is kept on the batch row when the batch is read, and a retry reads the row back', async () => {
    const recorded = readRecorded('batches');
    const s = await setup(new Map([[1, renumbered(recorded[0]!, 1)]]));
    await s.steps.post(EVENT, CRAWL_1, SO);
    const first = await s.steps.read(EVENT, CRAWL_1, SO);
    // Counted here from the recorded rows, independently of countsOf.
    const expected = new Map<string, number>();
    for (const p of (
      recorded[0] as { pages: { outcome: string; status_code: number; response: string }[] }
    ).pages) {
      if (p.outcome !== 'fetched') continue;
      const k = `${p.status_code}|${p.response === 'challenged'}`;
      expected.set(k, (expected.get(k) ?? 0) + 1);
    }
    expect(expected.size).toBeGreaterThan(0);
    const kept = (
      s.batches.get(`${CHECK}:1`) as {
        summary: { answers: { status: number; challenged: boolean; pages: number }[] };
      }
    ).summary.answers;
    const got = new Map<string, number>();
    for (const a of kept) {
      const k = `${a.status}|${a.challenged}`;
      got.set(k, (got.get(k) ?? 0) + a.pages);
    }
    expect(got).toEqual(expected);
    expect(first).not.toHaveProperty('answers');
    s.worker.pollBatch = async () => {
      throw new Error('read asked the worker for a batch it had read');
    };
    expect(await s.steps.read(EVENT, CRAWL_1, SO)).toEqual(first);
  });
});

describe('countsOf: the robots.txt a crawl batch could not use', () => {
  it('is kept in the batch’s read summary, which the failed page reads', () => {
    const crawl = {
      kind: 'crawl',
      pages: [],
      link_edges: [],
      partial: { reasons: ['robots_unreachable'] },
      findings: [{ kind: 'robots_unreachable', origin: 'https://bombas.test', why: 'challenged' }],
      robots: [{ origin: 'https://bombas.test', state: 'unreachable', status: 429 }],
    } as unknown as Parameters<typeof countsOf>[0];
    expect(countsOf(crawl).robots_unreachable).toEqual([
      { origin: 'https://bombas.test', why: 'challenged', status: 429 },
    ]);
  });

  it('a retry reads the kept field back from the row', async () => {
    const recorded = readRecorded('batches');
    const withMiss = {
      ...renumbered(recorded[0]!, 1),
      findings: [{ kind: 'robots_unreachable', origin: HOST, why: 'server_error' }],
    };
    const s = await setup(new Map([[1, withMiss]]));
    await s.steps.post(EVENT, CRAWL_1, SO);
    const first = await s.steps.read(EVENT, CRAWL_1, SO);
    expect(s.batches.get(`${CHECK}:1`)).toMatchObject({
      summary: { robots_unreachable: [{ origin: HOST, why: 'server_error' }] },
    });
    s.worker.pollBatch = async () => {
      throw new Error('read asked the worker for a batch it had read');
    };
    expect(await s.steps.read(EVENT, CRAWL_1, SO)).toEqual(first);
  });
});
