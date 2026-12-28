import { describe, expect, it, vi } from 'vitest';
import { onFullRenderFailure, runFullRender } from '../../../../../../inngest/full-render';
import {
  fakeClient,
  memoryDailyBudget,
  type ReplyFixture,
} from '../../../../../../packages/engine/src/v2/render/fakes';
import { servedSite } from '../../../../../../packages/engine/fixtures/v2/build/site/serve';
import { CLIENT_RENDERED } from '../../../../../../packages/engine/fixtures/v2/build/site/site';
import { readRendered } from '../../../../../../packages/engine/src/v2/render/page';
import { GRADE_VERSION, type RenderOutcome } from '@crawlmouse/engine/v2/pipeline';
import type {
  AccessBatchResult,
  BatchResult,
  Check,
  CrawlBatchResult,
  PageResult,
} from '@crawlmouse/types/v2';
import { runCheck, type CheckStepTools } from '../../../../../../inngest/check';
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
import { getJson, putJson, supabaseEvidenceStore } from '../evidence';
import { fullRenderNote } from '../../account/full-render-view';
import { objectNames } from '../keep';
import { fakeWorker, memoryStore, queuedCheck } from '../test-support/fakes';
import { cdnStorage } from '../test-support/cdn-storage';
import { memoryEvidenceStore } from '../test-support/memory-evidence';
import { AFTER_RENDER_MIN_S, RENDER_SHARE_S, RESERVE_S } from '../limits';
import { REQUEST_TIMEOUT_MS } from '@crawlmouse/engine/v2/pipeline';
import { RENDER_STEP_MS } from './deps';
import { NO_DAILY_BUDGET, checkSteps, fullRenderSteps, type StepDeps } from './index';
import { fullRenderGranted, recordFullRenderFailure, storedFullRenderSummary } from './full-render';
import type { FullRenderReport } from './deps';
import { failCheck } from './lifecycle';
import { loadResults, loadResultsForBuild, loadResultsForPlanning, pathOf } from './stored';
import type { BatchPost, WorkerClient } from '../../../worker-client/types';
import type { EntitlementClock } from '../../../entitlement-v2';
import {
  accessBatch,
  accessRow,
  crawlBatch,
  crawlRow,
  edge,
  siteStop,
} from '../../../../../../packages/engine/fixtures/v2/build/rows';
import { CRAWLER_REGISTRY_V2 } from '../../../../../../packages/engine/src/v2/crawler-registry';
import { pageCapFor } from '../page-cap';
import { UNUSED_PERSIST_DB } from '../test-support/unused-persist-db';

// persist.ts and checkMap are workstreams A's and D's: stand-ins here, so this test is about the
// steps and the orchestration. The persist stand-in records what the persist step hands it.
// The full render's decision reads the hide switch, which is server-only.
vi.mock('server-only', () => ({}));
const persisted = vi.hoisted(() => [] as unknown[]);
vi.mock('../persist', () => ({
  PIECE_CUT: { rows: 2_000, bytes: 1024 * 1024, perStep: 50 },
  pageVantage: (pages: { url: string; outcome: string; identity_sent: string }[]) =>
    new Map(
      pages
        .filter((p) => p.outcome === 'fetched')
        .map((p) => [p.url, { identity_sent: p.identity_sent }]),
    ),
  // One persist step that writes every row and finishes the check (persist.ts persistStep).
  persistStep: async (_db: unknown, input: unknown) => {
    persisted.push(input);
    return { next: null, outcome: { written: true, counts: {}, verified: [] } };
  },
  // What the build read of the fixes, marked so the persist step's hand-over can be seen.
  readOfFixes: (fixes: unknown[], events: unknown[]) => [
    { read_by: 'build', fixes: fixes.length, events: events.length },
  ],
}));
vi.mock('@crawlmouse/engine/v2/pipeline', async (original) => ({
  ...(await original<object>()),
  checkMap: () => ({ version: 1, positions: {} }),
}));

const T0 = Date.parse('2026-11-05T02:30:00Z');
const EVENT: CheckRequested = {
  checkId: CHECK,
  siteId: SITE_ID,
  accountId: null,
  host: new URL(HOST).hostname,
  homepageUrl: HOST,
  trigger: 'first_audit',
  pageCap: PAGE_CAP,
};

/** The recorded batches as the pipeline numbers them: from 1, crawl then access. */
function recordedFromOne(): Map<number, BatchResult> {
  return new Map(
    readRecorded('batches').map((b) => {
      const n = Number(b.batch_id.split(':')[1]) + 1;
      return [n, { ...b, batch_id: `${CHECK}:${n}` }];
    }),
  );
}

interface RecordedOver {
  /** The render deps, or a function of the step's clock that gives them (QA B1's moving clock). */
  render?: Partial<StepDeps['render']> | ((clock: { now: number }) => object);
  measure?: NonNullable<WorkerClient['measureRendered']>;
  /** The event the run is for; EVENT when unset. */
  event?: CheckRequested;
  /** R1: the first crawl batch says it ran out of time, which leaves the check partial. */
  firstOutOfTime?: boolean;
  /**
   * The queued check's trigger. Unset: 'scheduled' when `firstOutOfTime` is set, since a first audit
   * is never deferred (note 174), and 'first_audit' otherwise.
   */
  trigger?: 'first_audit' | 'manual' | 'scheduled' | 'deploy' | 'fix_recheck';
  /** The queued check's grade version, and the environment the steps read (the switch). */
  gradeVersion?: string;
  env?: Record<string, string>;
  /** S-511: what the worker answers for a posted batch, in place of the recording, and the seeds. */
  answer?: (post: BatchPost, clock: { now: number }) => BatchResult;
  seeds?: ReturnType<typeof seedsOf>;
  /** Note 104: 'storage' runs on supabaseEvidenceStore over the Storage CDN double; memory when unset. */
  evidence?: 'memory' | 'storage';
}

/** The stored objects of a rig on the memory evidence store; a rig on 'storage' has none to list. */
function objectsOf(evidence: object): ReturnType<typeof memoryEvidenceStore>['objects'] {
  if (!('objects' in evidence)) throw new Error('objectsOf: not the memory evidence store');
  return (evidence as ReturnType<typeof memoryEvidenceStore>).objects;
}

async function runRecorded(over: RecordedOver = {}) {
  const rig = recordedRig(over);
  const { result, ids, sent } = await rig.run(over.event ?? EVENT, 'run-1');
  const { posted, results, evidence, batches, rows, clock } = rig;
  return { result, ids, posted, results, evidence, batches, rows, sent, clock };
}

/**
 * The recorded check's store, evidence, worker and clock, and `run`, which runs the check's steps
 * under runCheck for an event: once for a first run, or again on the same state for its continuation
 * (R1).
 */
function recordedRig(over: RecordedOver = {}) {
  persisted.length = 0;
  const clock = { now: T0 };
  const iso = () => new Date(clock.now).toISOString();
  const results = recordedFromOne();
  if (over.firstOutOfTime) {
    results.set(1, { ...results.get(1)!, partial: { reasons: ['budget_seconds'] } } as BatchResult);
  }
  const { worker: plain, posted } = fakeWorker(results);
  if (over.answer) {
    const { answer } = over;
    const post = plain.postBatch;
    results.clear();
    plain.postBatch = async (batch) => {
      const accepted = await post(batch);
      results.set(batch.batch, answer(batch, clock));
      return accepted;
    };
  }
  const seeds = over.seeds ?? seedsOf(HOST);
  const worker: WorkerClient = over.measure ? { ...plain, measureRendered: over.measure } : plain;
  const { store, batches, rows } = memoryStore(
    recordedInput().site,
    [
      {
        ...queuedCheck(
          CHECK,
          SITE_ID,
          '2026-11-05T02:29:58.000Z',
          over.gradeVersion ?? GRADE_VERSION,
        ),
        trigger: over.trigger ?? (over.firstOutOfTime ? 'scheduled' : 'first_audit'),
      },
    ],
    iso,
  );
  const evidence =
    over.evidence === 'storage'
      ? supabaseEvidenceStore(cdnStorage().client)
      : memoryEvidenceStore();
  let nonces = 0;
  const deps: StepDeps = {
    store,
    evidence,
    persistDb: UNUSED_PERSIST_DB,
    worker: () => worker,
    now: () => clock.now,
    nonce: () => `nonce-${String(++nonces).padStart(16, '0')}`,
    env: { VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40), ...over.env },
    render: {
      // Configured, so the refusing daily budget is what stops rendering (Q7).
      client: { content: async () => ({ ok: false }) } as never,
      caps: { perCheckMs: 3_600_000, perDayMs: 36_000_000 },
      daily: NO_DAILY_BUDGET,
      inFlight: 2,
      ...(typeof over.render === 'function' ? over.render(clock) : over.render),
    },
    discover: { fetch: (async () => ({})) as never, userAgent: 'UA', now: () => clock.now },
  };
  const steps = checkSteps(deps);
  // The recorded crawl was planned from the recording's seeds, lastmod dates included (stage 2's
  // "newest" picks read them); they stand in for discovery here, so the planners meet the same seeds.
  steps.discover = async () => {
    await putJson(evidence, `anon/${SITE_ID}/${CHECK}/seeds.json.gz`, seeds);
    return {
      seeds: seeds.length,
      sitemap_urls: seeds.length - 1,
      robots_txt: 'found',
      at: clock.now,
    };
  };
  const run = async (event: CheckRequested, runId: string) => {
    const ids: string[] = [];
    const sent: unknown[] = [];
    const tools: CheckStepTools = {
      run: async (id, fn) => {
        ids.push(id);
        return JSON.parse(JSON.stringify(await fn()));
      },
      sleep: async (id, ms) => {
        ids.push(id);
        clock.now += ms;
      },
      sendEvent: async (id, payload) => {
        ids.push(id);
        sent.push(payload);
      },
    };
    const result = await runCheck({ event: { data: event }, step: tools, runId }, steps);
    return { result, ids, sent };
  };
  return { run, posted, results, evidence, batches, rows, clock, store, steps, deps };
}

describe('checkSteps under runCheck, on the recorded worker batches', () => {
  it('runs claim to finalize in the order the recorded check was planned', async () => {
    const { result, ids } = await runRecorded();
    expect(result.status === 'finished' || result.status === 'partial').toBe(true);
    const batch = (p: string) => [`${p}-post`, `${p}-wait-1`, `${p}-poll-1`, `${p}-read`];
    expect(ids).toEqual([
      'claim',
      'discover',
      ...batch('crawl-1'),
      ...batch('crawl-2'),
      'crawl-3-post',
      ...batch('access-1'),
      ...batch('access-2'),
      'render',
      'build',
      'persist',
      'emit',
      'finalize',
    ]);
  });

  it('posts what the recorded batches fetched: the planners agree with the recording', async () => {
    const { posted, results } = await runRecorded();
    const urlsOf = (b: BatchResult) =>
      b.kind === 'crawl'
        ? (b as CrawlBatchResult).pages.map((p) => p.url)
        : [...new Set((b as AccessBatchResult).access_tests.map((t) => t.page_url))];
    expect(posted.map((p) => [p.kind, p.batch])).toEqual([
      ['crawl', 1],
      ['crawl', 2],
      ['access', 3],
      ['access', 4],
    ]);
    for (const p of posted) {
      const sent = p.kind === 'crawl' ? p.urls : p.pages.map((x) => x.url);
      expect(new Set(sent), `batch ${p.batch}`).toEqual(new Set(urlsOf(results.get(p.batch)!)));
      expect(p.site_host).toBe('built-site.test');
      expect(p.budget.max_seconds).toBeGreaterThanOrEqual(60);
    }
  });

  it('stores every batch, the seeds, the render and the map, and deletes the built check', async () => {
    const { evidence, batches } = await runRecorded();
    const base = `anon/${SITE_ID}/${CHECK}`;
    expect([...objectsOf(evidence).keys()].sort()).toEqual(
      [
        `${base}/batch-1.json.gz`,
        `${base}/batch-2.json.gz`,
        `${base}/batch-3.json.gz`,
        `${base}/batch-4.json.gz`,
        `${base}/map.json.gz`,
        `${base}/render.json.gz`,
        `${base}/seeds.json.gz`,
      ].sort(),
    );
    for (const b of batches.values()) {
      expect(b.status).toBe('done');
      expect(b.result_path).toBe(`${base}/batch-${b.batch}.json.gz`);
      expect((b.summary as { release: string }).release).toBe('unreleased');
    }
  });

  it('renders nothing while the daily budget refuses (Q7)', async () => {
    const { evidence } = await runRecorded();
    const render = (await getJson(evidence, `anon/${SITE_ID}/${CHECK}/render.json.gz`)) as {
      pages: { rendered: boolean; reason?: string }[];
    };
    expect(render.pages.length).toBeGreaterThan(0);
    for (const p of render.pages)
      expect(p).toMatchObject({ rendered: false, reason: 'daily_budget_unavailable' });
  });

  const renderedPages = async (evidence: Awaited<ReturnType<typeof runRecorded>>['evidence']) =>
    (
      (await getJson(evidence, `anon/${SITE_ID}/${CHECK}/render.json.gz`)) as {
        pages: { rendered: boolean; reason?: string }[];
      }
    ).pages;

  it('asks the budget of this check when one is wired', async () => {
    const asked: string[] = [];
    const { evidence } = await runRecorded({
      render: () => ({
        dailyFor: (checkId: string) => {
          asked.push(checkId);
          return { reserve: async () => false, settle: async () => undefined };
        },
      }),
    });
    expect(asked).toEqual([CHECK]);
    const pages = await renderedPages(evidence);
    expect(pages.length).toBeGreaterThan(0);
    for (const p of pages) expect(p).toMatchObject({ rendered: false, reason: 'daily_cap' });
  });

  // Review of the render budget (B1): a 240 s render step did not fit the 180 s the run keeps for
  // render, build, persist and finalize together, so a full render would run the check past its
  // finish timeout. Render takes its share of RESERVE_S; the rest is left for the steps after it.
  it('renders within its share of the reserve, leaving the rest for build, persist and finalize', () => {
    expect(RENDER_STEP_MS).toBe(RENDER_SHARE_S * 1000);
    expect(RESERVE_S - RENDER_SHARE_S).toBeGreaterThanOrEqual(AFTER_RENDER_MIN_S);
  });

  it(`stops rendering ${RENDER_STEP_MS / 1000} s after the render step began`, async () => {
    let contents = 0;
    const { evidence } = await runRecorded({
      render: (clock) => ({
        admit: async () => undefined,
        client: {
          content: async () => {
            contents++;
            return { ok: false, reason: 'page_failed', retryAfterMs: null, browserMs: 1 };
          },
        },
        dailyFor: () => ({
          reserve: async () => {
            clock.now += RENDER_STEP_MS;
            return true;
          },
          settle: async () => undefined,
        }),
      }),
    });
    expect(contents).toBe(0);
    const pages = await renderedPages(evidence);
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.filter((p) => p.reason === 'out_of_time').length).toBeGreaterThan(0);
  });

  it('counts the deadline from the start of the step, so slow loads shorten the render', async () => {
    let reserves = 0;
    const { evidence } = await runRecorded({
      render: (clock) => ({
        admit: async () => undefined,
        // Called once the step has loaded what it reads: those loads took almost the whole allowance.
        dailyFor: () => {
          clock.now += RENDER_STEP_MS - 1;
          return {
            reserve: async () => {
              reserves++;
              return true;
            },
            settle: async () => undefined,
          };
        },
      }),
    });
    expect(reserves).toBe(0);
    const pages = await renderedPages(evidence);
    expect(pages.length).toBeGreaterThan(0);
    for (const p of pages) expect(p).toMatchObject({ rendered: false, reason: 'out_of_time' });
  });

  // QA's B1 on #172: the deadline left no room for one page once any time passed in the step's
  // loads (1 ms: 0 of 27 rendered), because it was tested against both renders up front and the
  // two together are the step's whole share. It is now tested before each request.
  describe('renders through the step while the clock moves (QA B1)', () => {
    const HTML =
      '<html><head><title>A page</title></head><body><main><p>' +
      'Words a reader can read without JavaScript. '.repeat(20) +
      '</p></main></body></html>';
    /** A run whose loads take `loadsMs`, and each request `requestMs`, on the step's own clock. */
    async function moving(loadsMs: number, requestMs: number) {
      const starts: number[] = [];
      let stepStart = 0;
      const { evidence } = await runRecorded({
        render: (clock) => ({
          admit: async () => undefined,
          client: {
            content: async () => {
              starts.push(clock.now);
              clock.now += requestMs;
              return { ok: true, html: HTML, browserMs: requestMs, reachedCap: false };
            },
          },
          // Called once the step has loaded what it reads: the loads took `loadsMs`.
          dailyFor: () => {
            stepStart = clock.now;
            clock.now += loadsMs;
            return { reserve: async () => true, settle: async () => undefined };
          },
        }),
        // The worker reads each rendered page (questions/042); here it answers at once.
        measure: async () => ({
          raw_words: 40,
          rendered_words: 40,
          challenged: false,
          links: null,
        }),
      });
      return { pages: await renderedPages(evidence), starts, stepStart };
    }

    it.each([1, 1_000, 30_000])(
      'renders every sampled page when the loads took %i ms and each request is quick',
      async (loadsMs) => {
        const { pages, starts } = await moving(loadsMs, 1);
        expect(pages.length).toBeGreaterThan(0);
        expect(pages.filter((p) => p.rendered)).toHaveLength(pages.length);
        expect(starts).toHaveLength(2 * pages.length);
      },
    );

    it('starts no request that could not finish by the deadline, and renders what fits', async () => {
      // Each request takes 20 s on the step's clock, so the 90 s share holds a few and not all.
      const { pages, starts, stepStart } = await moving(1_000, 20_000);
      const deadline = stepStart + RENDER_STEP_MS;
      expect(starts.length).toBeGreaterThan(0);
      for (const at of starts) expect(at + REQUEST_TIMEOUT_MS).toBeLessThanOrEqual(deadline);
      expect(pages.some((p) => p.rendered)).toBe(true);
      expect(pages.some((p) => p.reason === 'out_of_time')).toBe(true);
    });
  });

  describe('with the budget granted, each rendered page is read on the worker (questions/042)', () => {
    const granted = (): Partial<StepDeps['render']> => {
      let used = 0;
      return {
        client: {
          content: async () => ({
            ok: true,
            html: '<p>a b c</p>',
            browserMs: 50,
            reachedCap: false,
          }),
        } as never,
        // The recorded host does not resolve; admission is the engine's to test, not this one's.
        admit: async () => {},
        daily: {
          async reserve(ms: number, limitMs: number) {
            if (used + ms > limitMs) return false;
            used += ms;
            return true;
          },
          async settle(reservedMs: number, usedMs: number) {
            used += usedMs - reservedMs;
          },
        },
      };
    };
    const renderOf = async (evidence: Awaited<ReturnType<typeof runRecorded>>['evidence']) =>
      (await getJson(evidence, `anon/${SITE_ID}/${CHECK}/render.json.gz`)) as {
        pages: { url: string; rendered: boolean; reason?: string; without_js?: unknown }[];
      };

    it('measures with what the worker read, for every rendered page', async () => {
      const asked: string[] = [];
      const { evidence } = await runRecorded({
        render: granted(),
        measure: async (_s, _r, url) => {
          asked.push(url);
          return { raw_words: 4, rendered_words: 8, challenged: false, links: null };
        },
      });
      const render = await renderOf(evidence);
      expect(render.pages.length).toBeGreaterThan(0);
      expect(asked.sort()).toEqual(render.pages.map((p) => p.url).sort());
      for (const p of render.pages) {
        expect(p).toMatchObject({
          rendered: true,
          without_js: { raw_words: 4, rendered_words: 8, text_share: 0.5 },
        });
      }
    });

    it('reads no page itself when the worker cannot: each records measure_failed', async () => {
      const { evidence } = await runRecorded({ render: granted() });
      const render = await renderOf(evidence);
      expect(render.pages.length).toBeGreaterThan(0);
      for (const p of render.pages)
        expect(p).toMatchObject({ rendered: false, reason: 'measure_failed' });
    });
  });

  it('hands persistence the built check, every page’s vantage and the map’s path', async () => {
    await runRecorded();
    expect(persisted).toHaveLength(1);
    const input = persisted[0] as {
      built: { check: { id: string; status: string }; page_results: { url: string }[] };
      vantage: Map<string, unknown>;
      map_path: string;
    };
    expect(input.built.check.id).toBe(CHECK);
    expect(input.map_path).toBe(`anon/${SITE_ID}/${CHECK}/map.json.gz`);
    expect([...input.vantage.keys()].sort()).toEqual(
      input.built.page_results.map((p) => p.url).sort(),
    );
  });

  // QA B3 on #219: the build stores its release's piece cut, and persist cuts by the stored one.
  it('hands persistence the piece cut the build stored with the built check', async () => {
    await runRecorded();
    expect((persisted[0] as { cut: unknown }).cut).toEqual({
      rows: 2_000,
      bytes: 1024 * 1024,
      perStep: 50,
    });
  });

  it('hands persistence what the build read of the site’s fixes, for the watermark (CC-26b D5)', async () => {
    await runRecorded();
    expect((persisted[0] as { read: unknown }).read).toEqual([
      { read_by: 'build', fixes: 0, events: 0 },
    ]);
  });

  it('keeps the check running with its progress while it runs', async () => {
    const { rows } = await runRecorded();
    const row = rows.get(CHECK)!;
    expect(row.status).toBe('running');
    expect(row.progress?.pages_crawled).toBe(
      [...recordedFromOne().values()]
        .filter((b): b is CrawlBatchResult => b.kind === 'crawl')
        .flatMap((b) => b.pages)
        .filter((p) => p.outcome === 'fetched').length,
    );
    expect(row.inngest_run_id).toBe('run-1');
  });

  it('stores each job with the progress after the render: done, with what each counted (owner rule R2)', async () => {
    const { rows, evidence } = await runRecorded();
    const jobs = rows.get(CHECK)!.progress!.jobs!;
    const tested = new Set(
      [...recordedFromOne().values()]
        .filter((b): b is AccessBatchResult => b.kind === 'access')
        .flatMap((b) => b.access_tests.map((t) => t.page_url)),
    ).size;
    const outcome = (await getJson(evidence, `anon/${SITE_ID}/${CHECK}/render.json.gz`)) as {
      pages: { rendered: boolean }[];
    };
    expect(tested).toBeGreaterThan(0);
    expect(jobs.crawl).toMatchObject({
      state: 'done',
      done: rows.get(CHECK)!.progress!.pages_crawled,
    });
    expect(jobs.crawler_tests).toEqual({
      state: 'done',
      done: tested,
      total: tested,
      eta_at: null,
      latest_at: null,
    });
    expect(jobs.render.state).toBe('done');
    expect(jobs.render.eta_at).toBeNull();
    expect(jobs.render.done).toBe(outcome.pages.filter((p) => p.rendered).length);
    expect(jobs.render.total).toBeGreaterThanOrEqual(jobs.render.done);
  });
});

const ACCOUNT = 'b0000000-0000-4000-8000-0000000000ac';
const READABLE_POINT = '2.1.0';

/** The built site's own HTML, as generate.ts replies with it; the guides' rendered side filled in. */
function builtSiteReplies(): ReplyFixture[] {
  const site = servedSite({ linkRedirectTarget: false });
  return [...site.pages.keys()].map((path) => {
    const html = site.pages.get(path)!.body;
    const rendered = (CLIENT_RENDERED as readonly string[]).includes(path)
      ? site.renderedGuide(path)
      : html;
    return {
      provenance: 'built-site',
      url: path === '/' ? HOST : `${HOST}${path}`,
      static: { html, browser_ms: 1200 },
      rendered: { html: rendered, browser_ms: 2400 },
    };
  });
}

/**
 * Row 17 end to end (CTO notes 064, 065): an account's check on the recorded site, at the
 * Readable-point grade version, asked for a full render or not. The full-render function runs its
 * plan, chunks and merge through the real step bodies, and the build reads it. The Browser Run client
 * is the engine's fake over the site's own HTML, the daily budget a memory one.
 */
async function runWithFullRender(opts: {
  tier: 'free' | 'pro' | 'agency';
  asked?: boolean;
  hide?: string;
  /** The full-render function throws before its plan step. */
  failFullRender?: boolean;
  /** Its chunk step throws, after the plan is stored (CTO note 116). */
  failFullRenderChunk?: boolean;
  gradeVersion?: string;
  /** 'storage': the production evidence store over Storage and its CDN; memory otherwise. */
  evidence?: 'memory' | 'storage';
  /** The worker's reader answers null for every page the full render reads (measure_failed). */
  failFullRenderReads?: boolean;
  /** The full-render reporter throws. */
  reporterThrows?: boolean;
}) {
  persisted.length = 0;
  const clock = { now: T0 };
  const iso = () => new Date(clock.now).toISOString();
  const results = recordedFromOne();
  const { worker: plain } = fakeWorker(results);
  // The worker's reader (questions/042), reading as the worker does; it records each page it read,
  // so a page read anywhere else is seen. A page is read at the address the crawl read it at (render
  // `read_at`), which is not always its URL.
  const readUrls = new Set<string>();
  let inFullRender = false;
  const worker: WorkerClient = {
    ...plain,
    measureRendered: async (staticHtml, renderedHtml, pageUrl) => {
      readUrls.add(pageUrl);
      if (opts.failFullRenderReads && inFullRender) return null;
      return readRendered(staticHtml, renderedHtml, pageUrl);
    },
  };
  const reports: FullRenderReport[] = [];
  const gradeVersion = opts.gradeVersion ?? READABLE_POINT;
  const memory = memoryStore(
    { ...recordedInput().site, account_id: ACCOUNT },
    [
      {
        ...queuedCheck(CHECK, SITE_ID, '2026-11-05T02:29:58.000Z', gradeVersion),
        trigger: 'manual',
      },
    ],
    iso,
  );
  memory.tiers.set(ACCOUNT, opts.tier);
  const asked = opts.asked ?? true;
  // The request took the month's use before the check was queued (POST /api/sites/[id]/checks).
  if (asked) await memory.store.takeFullRender(ACCOUNT, CHECK, 10);
  // The production store over Storage's CDN (test-support/cdn-storage.ts), or one in memory.
  const cdn = opts.evidence === 'storage' ? cdnStorage() : null;
  const evidence = cdn ? supabaseEvidenceStore(cdn.client) : memoryEvidenceStore();
  let nonces = 0;
  const deps: StepDeps = {
    store: memory.store,
    evidence,
    persistDb: UNUSED_PERSIST_DB,
    worker: () => worker,
    now: () => clock.now,
    nonce: () => `nonce-${String(++nonces).padStart(16, '0')}`,
    env: {
      VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40),
      ...(gradeVersion === READABLE_POINT ? { V2_READABLE_POINT: '1' } : {}),
      ...(opts.hide ? { V2_HIDE_FEATURES: opts.hide } : {}),
    },
    render: {
      client: fakeClient(builtSiteReplies()),
      caps: { perCheckMs: 3_600_000, perDayMs: 36_000_000 },
      daily: memoryDailyBudget(),
      inFlight: 2,
      // The fixture's host is not resolved: every page is admitted, as the engine's render tests do.
      admit: async () => {},
    } as StepDeps['render'],
    discover: { fetch: (async () => ({})) as never, userAgent: 'UA', now: () => clock.now },
    reportFullRender: async (r) => {
      if (opts.reporterThrows) throw new Error('the reporter failed');
      reports.push(r);
    },
  };
  const steps = checkSteps(deps);
  steps.discover = async () => {
    await putJson(evidence, `${ACCOUNT}/${SITE_ID}/${CHECK}/seeds.json.gz`, seedsOf(HOST));
    return {
      seeds: seedsOf(HOST).length,
      sitemap_urls: seedsOf(HOST).length - 1,
      robots_txt: 'found',
      at: clock.now,
    };
  };
  const event: CheckRequested = {
    ...EVENT,
    accountId: ACCOUNT,
    trigger: 'manual',
    ...(asked ? { fullRender: true as const } : {}),
  };
  const ids: string[] = [];
  let done: { data: { checkId: string; merged: boolean } } | null = null;
  const fullIds: string[] = [];
  const failureIds: string[] = [];
  const tools: CheckStepTools = {
    run: async (id, fn) => {
      ids.push(id);
      return JSON.parse(JSON.stringify(await fn()));
    },
    sleep: async (id, ms) => {
      ids.push(id);
      clock.now += ms;
    },
    sendEvent: async (id, payload) => {
      ids.push(id);
      if (payload.name !== 'check.render-full.requested') return;
      // The full-render function, run here as Inngest would run it on the event.
      inFullRender = true;
      const full = fullRenderSteps(deps);
      if (opts.failFullRenderChunk) {
        full.chunk = async () => {
          throw new Error('the chunk failed');
        };
      }
      try {
        if (opts.failFullRender) throw new Error('the full render failed');
        await runFullRender(
          {
            event: { data: payload.data },
            step: {
              run: async (sid, fn) => {
                fullIds.push(sid);
                return JSON.parse(JSON.stringify(await fn()));
              },
              sendEvent: async (_sid, p) => {
                done = { data: p.data };
              },
            },
          },
          full,
        );
      } catch (error) {
        // Its failure handler, the function's own (inngest/full-render.ts), with production's
        // handlers over this run's store and evidence (functions.ts).
        await onFullRenderFailure(
          {
            requested: payload.data,
            error,
            step: {
              run: async (sid, fn) => {
                failureIds.push(sid);
                return JSON.parse(JSON.stringify((await fn()) ?? null));
              },
              sendEvent: async (_sid, p) => {
                done = { data: p.data };
              },
            },
          },
          {
            giveBack: (e) => memory.store.giveBackFullRender(e.checkId),
            recordFailure: (e, message) => recordFullRenderFailure(deps, e, message),
          },
        );
      }
    },
    waitForFullRender: async (id) => {
      ids.push(id);
      return done;
    },
  };
  const result = await runCheck({ event: { data: event }, step: tools, runId: 'run-1' }, steps);
  const held = memory.fullRenders.get(ACCOUNT) ?? new Set<string>();
  return { result, ids, fullIds, failureIds, held, evidence, readUrls, cdn, reports };
}

/** The check's record of its full render, as persisted (`without_js.full_render`). */
const fullRecord = () => {
  const input = persisted[0] as {
    built: { check: { without_js: { full_render?: unknown } | null } };
  };
  return input.built.check.without_js?.full_render;
};

const measured = () => {
  const input = persisted[0] as { built: { page_results: { without_js: unknown }[] } };
  return input.built.page_results.filter((p) => p.without_js !== null).length;
};
const fullOutcome = async (evidence: Awaited<ReturnType<typeof runWithFullRender>>['evidence']) =>
  (await getJson(evidence, `${ACCOUNT}/${SITE_ID}/${CHECK}/render-full.json.gz`)) as {
    full: boolean;
    pages: { url: string; rendered: boolean; picked_for: string }[];
  } | null;

/** Where the full render reads each page: its `read_at` in the stored plan, else its URL. */
const readAddresses = async (
  evidence: Awaited<ReturnType<typeof runWithFullRender>>['evidence'],
) => {
  const progress = (await getJson(
    evidence,
    `${ACCOUNT}/${SITE_ID}/${CHECK}/render-full-progress.json.gz`,
  )) as { candidates: { url: string; read_at?: string }[] };
  const byUrl = new Map(progress.candidates.map((c) => [c.url, c.read_at ?? c.url]));
  return (url: string) => byUrl.get(url) ?? url;
};

describe('row 17: a full render, asked for, end to end', () => {
  it('a Pro check that asked renders every graded page it may, and the build reads it', async () => {
    const sampleOnly = await runWithFullRender({ tier: 'pro', asked: false });
    const sampled = measured();
    const { result, ids, fullIds, held, evidence, readUrls } = await runWithFullRender({
      tier: 'pro',
    });
    expect(result.status === 'finished' || result.status === 'partial').toBe(true);
    expect(ids.indexOf('full-render')).toBeGreaterThan(ids.indexOf('render'));
    expect(ids.indexOf('full-render-done')).toBeLessThan(ids.indexOf('build'));
    expect(fullIds[0]).toBe('plan');
    expect(fullIds.at(-1)).toBe('merge');
    expect([...held]).toEqual([CHECK]);
    const full = (await fullOutcome(evidence))!;
    expect(full.full).toBe(true);
    // Every page the full outcome rendered is a page the build measured, and it measured more than
    // the same check rendering its sample alone.
    expect(measured()).toBe(full.pages.filter((p) => p.rendered).length);
    expect(measured()).toBeGreaterThan(sampled);
    expect(sampleOnly.ids).not.toContain('full-render');
    // Every rendered page, the chunks' included, was read by the worker's reader (questions/042).
    // …at the address the crawl read it at, as the stored plan (render-full-progress) carries it.
    const at = await readAddresses(evidence);
    for (const p of full.pages.filter((q) => q.rendered))
      expect(readUrls.has(at(p.url))).toBe(true);
    // This site has a page whose request ended at another address (/products/old-dome-tent).
    expect(full.pages.some((p) => p.rendered && at(p.url) !== p.url)).toBe(true);
  });

  it('on the production evidence store over the Storage CDN, merge counts the pages the chunks rendered (note 103)', async () => {
    // Production check 4737c4c7 (nahltech.com, 7 Dec): the chunks spent browser time on the 37 pages
    // the sample did not hold, the worker read them, and merge counted 0 and gave the use back. The
    // chunks rewrite render-full-progress; read back through the CDN, a later step got the plan's
    // copy, whose done.pages is empty.
    const sampleOnly = await runWithFullRender({ tier: 'pro', asked: false, evidence: 'storage' });
    const sampled = measured();
    const { fullIds, held, evidence, readUrls, cdn } = await runWithFullRender({
      tier: 'pro',
      evidence: 'storage',
    });
    expect(sampleOnly.ids).not.toContain('full-render');
    expect(fullIds.filter((id) => id.startsWith('chunk-')).length).toBeGreaterThan(0);
    // The plan held pages the sample did not, and the worker's reader read them.
    const full = await fullOutcome(evidence);
    expect(full).not.toBeNull();
    const chunkPages = full!.pages.filter((p) => p.rendered && p.picked_for !== 'empty_root');
    expect(chunkPages.length).toBeGreaterThan(sampled);
    const at = await readAddresses(evidence);
    for (const p of chunkPages) expect(readUrls.has(at(p.url))).toBe(true);
    // The member keeps the use only because the full render rendered pages; the build measured them.
    expect([...held]).toEqual([CHECK]);
    expect(measured()).toBe(full!.pages.filter((p) => p.rendered).length);
    expect(measured()).toBeGreaterThan(sampled);
    expect(cdn!.staleReads()).toBe(0);
  });

  it('records what the full render did, counted from the stored outcomes, and reports nothing (note 103)', async () => {
    const { evidence, reports } = await runWithFullRender({ tier: 'pro', evidence: 'storage' });
    const full = (await fullOutcome(evidence))!;
    const sample = (await getJson(evidence, `${ACCOUNT}/${SITE_ID}/${CHECK}/render.json.gz`)) as {
      pages: { url: string }[];
    };
    // The plan's pages are the full outcome's pages the sample did not hold (mergeFullRender).
    const held = new Set(sample.pages.map((p) => p.url));
    const planned = full.pages.filter((p) => !held.has(p.url)) as {
      rendered: boolean;
      reason?: string;
    }[];
    const why = new Map<string, number>();
    for (const p of planned.filter((q) => !q.rendered))
      why.set(p.reason!, (why.get(p.reason!) ?? 0) + 1);
    const record = fullRecord() as {
      planned: number;
      rendered: number;
      not_rendered: { reason: string; pages: number }[];
    };
    expect(record.planned).toBe(planned.length);
    expect(record.planned).toBeGreaterThan(0);
    expect(record.rendered).toBe(planned.filter((p) => p.rendered).length);
    expect(record.rendered).toBeGreaterThan(0);
    expect(Object.fromEntries(record.not_rendered.map((r) => [r.reason, r.pages]))).toEqual(
      Object.fromEntries(why),
    );
    expect(reports).toEqual([]);
  });

  it('a full render none of whose pages read: the use back, the reasons recorded, one report (note 103)', async () => {
    const { held, evidence, reports } = await runWithFullRender({
      tier: 'pro',
      evidence: 'storage',
      failFullRenderReads: true,
    });
    await expect(fullOutcome(evidence)).rejects.toThrow();
    expect(held.size).toBe(0);
    const record = fullRecord() as {
      planned: number;
      rendered: number;
      not_rendered: { reason: string; pages: number }[];
    };
    expect(record.planned).toBeGreaterThan(0);
    expect(record.rendered).toBe(0);
    expect(record.not_rendered).toEqual([{ reason: 'measure_failed', pages: record.planned }]);
    expect(reports).toEqual([{ checkId: CHECK, summary: record }]);
  });

  // Note 105: the build reads the summary back and records the check without it when it cannot.
  describe('a summary the build cannot read is logged, and the check is built without it (note 105)', () => {
    const lines = async (put?: unknown) => {
      const evidence = memoryEvidenceStore();
      if (put !== undefined) await putJson(evidence, pathOf(EVENT, 'render-full-progress'), put);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const got = await storedFullRenderSummary({ evidence } as unknown as StepDeps, EVENT);
        return { got, logged: warn.mock.calls.map((c) => JSON.parse(String(c[0])) as object) };
      } finally {
        warn.mockRestore();
      }
    };

    it('no progress object: undefined, and one line with the read error', async () => {
      const { got, logged } = await lines();
      expect(got).toBeUndefined();
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ msg: 'full_render.no_summary', checkId: EVENT.checkId });
      expect((logged[0] as { read_error?: string }).read_error).toMatch(/./);
    });

    it('progress that no merge finished: undefined, and one line with no read error', async () => {
      const { got, logged } = await lines({ plan: [], done: { pages: [], browser_ms: 0 } });
      expect(got).toBeUndefined();
      expect(logged).toEqual([{ msg: 'full_render.no_summary', checkId: EVENT.checkId }]);
    });

    it('a stored summary is returned, and nothing is logged', async () => {
      const summary = { planned: 2, rendered: 2, not_rendered: [] };
      const { got, logged } = await lines({ plan: [], done: { pages: [] }, summary });
      expect(got).toEqual(summary);
      expect(logged).toEqual([]);
    });
  });

  it('a Pro check that did not ask runs no full render and takes none: none is ever automatic', async () => {
    const { ids, held, evidence } = await runWithFullRender({ tier: 'pro', asked: false });
    expect(ids).not.toContain('full-render');
    expect(held.size).toBe(0);
    await expect(fullOutcome(evidence)).rejects.toThrow();
  });

  it.each([
    ['a Free account', { tier: 'free' as const }],
    ['rendering hidden (V2_HIDE_FEATURES)', { tier: 'pro' as const, hide: 'rendering' }],
    [
      'a check below the Readable-point grade version',
      { tier: 'pro' as const, gradeVersion: GRADE_VERSION },
    ],
  ])('%s: asked for, not run, and the use given back', async (_name, opts) => {
    const { ids, held } = await runWithFullRender(opts);
    expect(ids).not.toContain('full-render');
    expect(held.size).toBe(0);
  });

  it('a full render that fails gives the use back, and the check builds from its sample', async () => {
    const { result, held } = await runWithFullRender({ tier: 'agency', failFullRender: true });
    expect(result.status === 'finished' || result.status === 'partial').toBe(true);
    expect(held.size).toBe(0);
  });

  // CTO note 116: a full render whose function throws does not vanish. Its failure handler gives the
  // use back, writes a failed summary the check records, and reports it with the error.
  describe('a full render whose function throws is recorded, given back and reported (note 116)', () => {
    it('after its plan: every planned page is recorded as stopped on an error', async () => {
      const { result, held, evidence, reports, failureIds, ids } = await runWithFullRender({
        tier: 'pro',
        evidence: 'storage',
        failFullRenderChunk: true,
      });
      expect(result.status === 'finished' || result.status === 'partial').toBe(true);
      // The use returned: the account holds no full render for the check.
      expect(held.size).toBe(0);
      // The plan the function stored, read independently of the summary.
      const progress = (await getJson(
        evidence,
        `${ACCOUNT}/${SITE_ID}/${CHECK}/render-full-progress.json.gz`,
      )) as {
        plan: { url: string }[];
      };
      const planned = new Set(progress.plan.map((p) => p.url)).size;
      expect(planned).toBeGreaterThan(0);
      // The summary row: the check's record of its full render, as persisted.
      const record = {
        planned,
        rendered: 0,
        not_rendered: [{ reason: 'phase_threw', pages: planned }],
        failed: true,
      };
      expect(fullRecord()).toEqual(record);
      // The reporter, once, with the error the function failed on.
      expect(reports).toEqual([{ checkId: CHECK, summary: record, error: 'the chunk failed' }]);
      // The handler's steps, in order; the check waited on its done event and built.
      expect(failureIds).toEqual(['give-back', 'record-failure']);
      expect(ids).toContain('full-render-done');
      expect(fullRenderNote(fullRecord() as never)).toBe(
        `The last full render failed before any of its ${planned} pages reached the check. It was given back, so it does not count against this month.`,
      );
    });

    it('before its plan: 0 planned, still recorded as failed, given back and reported', async () => {
      const { held, reports, failureIds } = await runWithFullRender({
        tier: 'agency',
        failFullRender: true,
      });
      expect(held.size).toBe(0);
      const record = { planned: 0, rendered: 0, not_rendered: [], failed: true };
      expect(fullRecord()).toEqual(record);
      expect(reports).toEqual([
        { checkId: CHECK, summary: record, error: 'the full render failed' },
      ]);
      expect(failureIds).toEqual(['give-back', 'record-failure']);
    });

    it('a reporter that throws does not stop the record or the check', async () => {
      const { held, failureIds } = await runWithFullRender({
        tier: 'pro',
        failFullRender: true,
        reporterThrows: true,
      });
      expect(held.size).toBe(0);
      expect(fullRecord()).toEqual({ planned: 0, rendered: 0, not_rendered: [], failed: true });
      expect(failureIds).toEqual(['give-back', 'record-failure']);
    });
  });
});

describe('the Readable-point switch through the steps (CTO note 058)', () => {
  const graded = () =>
    (persisted[0] as { built: { page_results: PageResult[] } }).built.page_results.filter(
      (p) => p.kind === 'content' && p.status_code === 200 && p.is_html,
    ).length;
  const built = () => (persisted[0] as { built: { check: Check } }).built.check;

  it('off: renders from the sample and builds at today’s grade version', async () => {
    const { rows } = await runRecorded();
    expect(built().grade_version).toBe(GRADE_VERSION);
    expect(rows.get(CHECK)!.progress!.jobs!.render.total).toBeLessThan(graded());
  });

  it('on: a check at 2.1.0 renders from every graded page and builds at 2.1.0', async () => {
    const { rows } = await runRecorded({
      gradeVersion: '2.1.0',
      env: { V2_READABLE_POINT: '1' },
    });
    expect(built().grade_version).toBe('2.1.0');
    // The budget refuses every render here (NO_DAILY_BUDGET): nothing measured, so no share and no
    // sample are recorded, and Readable is the range 0 to 30, as today.
    expect(built().without_js).toBeNull();
    expect(built().ai_readability!.components.readable.range).toEqual({ min: 0, max: 30 });
    expect(rows.get(CHECK)!.progress!.jobs!.render.total).toBe(graded());
  });

  it('AI letter on: a check at 2.2.0 builds at 2.2.0, its letter naming the three parts it is from', async () => {
    await runRecorded({ gradeVersion: '2.2.0', env: { V2_AI_LETTER_THREE_PARTS: '1' } });
    expect(built().grade_version).toBe('2.2.0');
    expect(built().ai_readability!.total_from).toEqual({ access: 40, readable: 30, signals: 10 });
    expect(built().ai_readability!.withheld_reasons).not.toContain('quotable_unmeasured');
  });

  it('both on: a check at 2.3.0 renders from every graded page and builds at 2.3.0', async () => {
    const { rows } = await runRecorded({
      gradeVersion: '2.3.0',
      env: { V2_READABLE_POINT: '1', V2_AI_LETTER_THREE_PARTS: '1' },
    });
    expect(built().grade_version).toBe('2.3.0');
    expect(built().ai_readability!.total_from).toEqual({ access: 40, readable: 30, signals: 10 });
    expect(rows.get(CHECK)!.progress!.jobs!.render.total).toBe(graded());
  });

  const ALL_ON = { V2_READABLE_POINT: '1', V2_AI_LETTER_THREE_PARTS: '1', V2_FAIR_RULES: '1' };

  it('fair rules on with both: a check at 2.4.0 renders from every graded page and builds at 2.4.0', async () => {
    const { rows } = await runRecorded({ gradeVersion: '2.4.0', env: ALL_ON });
    expect(built().grade_version).toBe('2.4.0');
    expect(built().ai_readability!.total_from).toEqual({ access: 40, readable: 30, signals: 10 });
    expect(rows.get(CHECK)!.progress!.jobs!.render.total).toBe(graded());
  });

  // Issue #595: a check queued on one side of a switch and built on the other keeps its own version.
  it.each([
    ['2.3.0', 'the fair rules were turned on', ALL_ON],
    ['2.4.0', 'every switch was turned off', {}],
    ['2.2.0', 'the AI-letter switch was turned off', {}],
    ['2.1.0', 'the Readable-point switch was turned off', {}],
    [GRADE_VERSION, 'every switch was turned on', ALL_ON],
  ])('a check at %s builds at it after %s', async (gradeVersion, _change, env) => {
    await runRecorded({ gradeVersion, env });
    expect(built().grade_version).toBe(gradeVersion);
  });

  it('a check at a version this engine does not build fails build_failed', async () => {
    await expect(runRecorded({ gradeVersion: '1.9.0' })).rejects.toThrow(
      'check failed: build_failed',
    );
    expect(persisted).toHaveLength(0);
  });
});

/**
 * F-260 end to end: a worker deploy meets the first run at its second crawl batch, which comes from
 * another release. The first run queues the check again and sends its retry; the retry run, with one
 * worker that still holds the first run's batches (as the real one does for an hour), reads the same
 * recording numbered from `firstBatch`.
 */
async function runAcrossADeploy(honourFirstBatch = true) {
  persisted.length = 0;
  const clock = { now: T0 };
  const iso = () => new Date(clock.now).toISOString();
  const results = new Map<number, BatchResult>();
  const recorded = recordedFromOne();
  const crawl2 = recorded.get(2) as CrawlBatchResult;
  results.set(1, recorded.get(1)!);
  results.set(2, {
    ...crawl2,
    pages: crawl2.pages.map((p) => ({ ...p, worker_release: 'b'.repeat(12) })),
  });
  const { worker, posted, held } = fakeWorker(results);
  const { store, batches, rows } = memoryStore(
    recordedInput().site,
    [
      {
        ...queuedCheck(CHECK, SITE_ID, '2026-11-05T02:29:58.000Z', GRADE_VERSION),
        trigger: 'first_audit',
      },
    ],
    iso,
  );
  const evidence = memoryEvidenceStore();
  let nonces = 0;
  const deps: StepDeps = {
    store,
    evidence,
    persistDb: UNUSED_PERSIST_DB,
    worker: () => worker,
    now: () => clock.now,
    nonce: () => `nonce-${String(++nonces).padStart(16, '0')}`,
    env: { VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40) },
    render: {
      client: { content: async () => ({ ok: false }) } as never,
      caps: { perCheckMs: 3_600_000, perDayMs: 36_000_000 },
      daily: NO_DAILY_BUDGET,
      inFlight: 2,
    },
    discover: { fetch: (async () => ({})) as never, userAgent: 'UA', now: () => clock.now },
  };
  const steps = checkSteps(deps);
  steps.discover = async () => {
    await putJson(evidence, `anon/${SITE_ID}/${CHECK}/seeds.json.gz`, seedsOf(HOST));
    return {
      seeds: seedsOf(HOST).length,
      sitemap_urls: seedsOf(HOST).length - 1,
      robots_txt: 'found',
      at: clock.now,
    };
  };
  const sent: { name: string; id: string; data: CheckRequested }[] = [];
  const tools: CheckStepTools = {
    run: async (_id, fn) => JSON.parse(JSON.stringify(await fn())),
    sleep: async (_id, ms) => {
      clock.now += ms;
    },
    sendEvent: async (_id, payload) => {
      sent.push(payload as (typeof sent)[number]);
    },
  };
  const first = await runCheck({ event: { data: EVENT }, step: tools, runId: 'run-1' }, steps);
  const retry = sent.find((e) => e.name === 'check.requested');
  const rowAfterFirst = { ...rows.get(CHECK)! };
  const batchesAfterFirst = batches.size;
  const objectsAfterFirst = [...evidence.objects.keys()].sort();
  if (!retry) return { first, retry, rowAfterFirst, batchesAfterFirst, objectsAfterFirst };
  const firstBatch = honourFirstBatch ? retry.data.retry!.firstBatch : 1;
  // The worker's new release answers the recording, numbered from the retry's first batch.
  for (const [n, b] of recorded) {
    const m = n - 1 + firstBatch;
    if (m > 2) results.set(m, { ...b, batch_id: `${CHECK}:${m}` });
  }
  clock.now += 60_000;
  const second = await runCheck(
    {
      event: { data: honourFirstBatch ? retry.data : { ...retry.data, retry: { firstBatch } } },
      step: tools,
      runId: 'run-2',
    },
    steps,
  );
  return {
    first,
    retry,
    rowAfterFirst,
    batchesAfterFirst,
    objectsAfterFirst,
    second,
    posted,
    held,
    rows,
    batches,
    evidence,
  };
}

// R1: the build step decides, through decideContinue, whether a partial check continues later.
// R1 meets row 17: a run that took the check's full render (merged, or the wait timed out) is not
// deferred. Its continuation would decide the full render again, and could give back a use the run
// spent; so the check ends now, partial if it is, with what it read.
// Note 086 item 6: a build step that takes more than 60% of the time a step is sized for logs a
// warning with its phase timings. The site's fixes are read while the step loads, so a store that
// takes 200 s to answer them makes the load phase that long.
describe('the build step: a slow build logs its phase timings', () => {
  const slowWarnings = (warn: { mock: { calls: unknown[][] } }) =>
    warn.mock.calls
      .map((c) => {
        try {
          return JSON.parse(String(c[0])) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter((w) => w?.event === 'build.slow');

  it('warns once, naming the check and each phase, when the build runs past the bound', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const rig = recordedRig();
      const fixes = rig.store.fixes.bind(rig.store);
      rig.store.fixes = async (siteId) => {
        rig.clock.now += 200_000;
        return fixes(siteId);
      };
      const { result } = await rig.run(EVENT, 'run-1');
      expect(result.status).toBe('finished');
      const [w, ...more] = slowWarnings(warn);
      expect(more).toEqual([]);
      expect(w).toMatchObject({ check_id: CHECK, grade_version: GRADE_VERSION, limit_ms: 180_000 });
      const phases = w!.phases_ms as Record<string, number>;
      expect(Object.keys(phases)).toEqual(['load', 'assemble', 'grade', 'diff', 'validate']);
      expect(phases.load).toBeGreaterThanOrEqual(200_000);
      expect(w!.total_ms).toBeGreaterThanOrEqual(200_000);
    } finally {
      warn.mockRestore();
    }
  });

  it('logs nothing for a build within it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect((await runRecorded()).result.status).toBe('finished');
      expect(slowWarnings(warn)).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('R1: a partial check that took its full render', () => {
  it('is persisted now, not deferred', async () => {
    for (const fullRendered of [true, false]) {
      const rig = recordedRig({ firstOutOfTime: true });
      // The first run, told nothing of a full render, defers as R1 does.
      expect((await rig.run(EVENT, 'run-1')).result).toEqual({ status: 'deferred' });
      // A merged full render's outcome; the sample's stands in for it (what it holds is not tested).
      const base = `anon/${SITE_ID}/${CHECK}`;
      await putJson(
        rig.evidence,
        `${base}/render-full.json.gz`,
        await getJson(rig.evidence, `${base}/render.json.gz`),
      );
      const out = await rig.steps.build(EVENT, { fullRendered } as never);
      expect(out.defer, String(fullRendered)).toBeUndefined();
      expect(out.status).toBe('partial');
    }
  });
});

describe('R1: a partial check the build step defers', () => {
  const HOUR = 3_600_000;
  const base = `anon/${SITE_ID}/${CHECK}`;

  it('is a check the recording leaves finished, so only the planted reason makes it partial', async () => {
    expect((await runRecorded()).result).toEqual({ status: 'finished' });
  });

  // Note 089 (staging e504a896, e45760e3): the continuation rendered again, its reservation was
  // refused at the day cap, and its empty outcome replaced the first run's at the same path: 0
  // figures. A continuation keeps what the earlier runs rendered and renders only the rest.
  describe('its continuation keeps the first run’s renders (note 089)', () => {
    type Outcome = {
      pages: { url: string; rendered: boolean; reason?: string }[];
      browser_ms: number;
      resumed?: { kept: number; dropped: number; earlier_unreadable?: true };
    };
    /** A rig whose day grants until `day.open` is set false, counting what it is asked. */
    function rigOnce(evidence?: 'storage') {
      const asked: number[] = [];
      const day = { open: true };
      const rig = recordedRig({
        evidence,
        firstOutOfTime: true,
        render: {
          client: {
            content: async () => ({
              ok: true,
              html: '<p>a b c</p>',
              browserMs: 50,
              reachedCap: false,
            }),
          } as never,
          admit: async () => {},
          daily: {
            reserve: async (ms: number) => (asked.push(ms), day.open),
            settle: async () => {},
          },
        },
        measure: async () => ({ raw_words: 4, rendered_words: 8, challenged: false, links: null }),
      });
      return { rig, asked, day };
    }
    const renderOf = async (rig: ReturnType<typeof recordedRig>) =>
      (await getJson(rig.evidence, `${base}/render.json.gz`)) as Outcome;
    const continued = (out: { sent: unknown[] }) => (out.sent[0] as { data: CheckRequested }).data;

    it('a refused day after the first run leaves every figure the first run measured', async () => {
      const { rig, asked, day } = rigOnce();
      const first = await rig.run(EVENT, 'run-1');
      expect(first.result).toEqual({ status: 'deferred' });
      const before = await renderOf(rig);
      expect(before.pages.length).toBeGreaterThan(0);
      expect(before.pages.filter((p) => !p.rendered).map((p) => p.reason)).toEqual([]);
      const askedFirst = asked.length;

      day.open = false;
      rig.clock.now += HOUR;
      await rig.run(continued(first), 'run-2');
      const after = await renderOf(rig);
      expect(after.pages).toEqual(before.pages);
      expect(after.browser_ms).toBe(before.browser_ms);
      expect(after.resumed).toEqual({ kept: before.pages.length, dropped: 0 });
      // nothing was left to render, so the continuation asked the day for nothing
      expect(asked).toHaveLength(askedFirst);
    });

    it('a continuation that cannot read the first run’s render says so on its outcome', async () => {
      const { rig, day } = rigOnce();
      const first = await rig.run(EVENT, 'run-1');
      await rig.evidence.remove([`${base}/render.json.gz`]);
      day.open = false;
      rig.clock.now += HOUR;
      await rig.run(continued(first), 'run-2');
      const after = await renderOf(rig);
      expect(after.resumed).toEqual({ kept: 0, dropped: 0, earlier_unreadable: true });
      expect(after.pages.every((p) => !p.rendered && p.reason === 'daily_cap')).toBe(true);
    });

    // Note 104: a continuation reads `render` (finish.ts earlierRender), rewrites it, and its build
    // reads it back. On the production store over the Storage CDN, that read back must be the
    // continuation's copy, not the first run's copy an earlier read left in the cache.
    it('on the production evidence store over the Storage CDN, the build reads the continuation’s render (note 104)', async () => {
      const { rig, day } = rigOnce('storage');
      day.open = false;
      // The day refuses every page, so the first run renders none. The test reads nothing before
      // the build does: any copy in the cache is one the check's own steps read.
      const first = await rig.run(EVENT, 'run-1');
      expect(first.result).toEqual({ status: 'deferred' });

      day.open = true;
      rig.clock.now += HOUR;
      const second = await rig.run(continued(first), 'run-2');
      rig.clock.now += HOUR;
      expect((await rig.run(continued(second), 'run-3')).result).toEqual({ status: 'partial' });
      expect(persisted).toHaveLength(1);
      expect(measured()).toBeGreaterThan(0);
      const after = await renderOf(rig);
      expect(measured()).toBe(after.pages.filter((p) => p.rendered).length);
    });

    it('a first run reads no earlier render', async () => {
      const { rig } = rigOnce();
      await rig.run(EVENT, 'run-1');
      expect(await renderOf(rig)).not.toHaveProperty('resumed');
    });
  });

  it('defers a first run left partial for lack of time, and sends its first continuation an hour on', async () => {
    const { result, ids, sent, rows, clock, evidence, posted } = await runRecorded({
      firstOutOfTime: true,
    });
    // Numbered past every batch this run posted.
    const firstBatch = Math.max(...posted.map((p) => p.batch)) + 1;
    expect(firstBatch).toBe(5);
    expect(result).toEqual({ status: 'deferred' });
    expect(ids.slice(-3)).toEqual(['build', 'defer', 'continue']);
    expect(persisted).toEqual([]);
    // The worker does not report Retry-After yet, so the wait is the least one: an hour.
    expect(sent).toEqual([
      {
        id: `check-continue:${CHECK}:1`,
        name: 'check.requested',
        ts: clock.now + HOUR,
        data: { ...EVENT, continuation: { n: 1, firstBatch } },
      },
    ]);
    expect(rows.get(CHECK)).toMatchObject({
      status: 'deferred',
      deferred_until: new Date(clock.now + HOUR).toISOString(),
    });
    // Nothing persist reads is stored for a deferred check: no built check and no map.
    expect(objectsOf(evidence).has(`${base}/built.json.gz`)).toBe(false);
    expect(objectsOf(evidence).has(`${base}/map.json.gz`)).toBe(false);
  });

  // Note 174 (production check 82e0137a): a free first audit on a site with Crawl-delay: 10 ran out of
  // time, was deferred an hour at grading, and its owner waited on the page for a grade.
  it('never defers a first audit: it ends now, partial, with the reason it stopped for (note 174)', async () => {
    const { result, ids, sent, rows } = await runRecorded({
      firstOutOfTime: true,
      trigger: 'first_audit',
    });
    expect(result).toEqual({ status: 'partial' });
    expect(ids).not.toContain('defer');
    expect(sent.map((e) => (e as { name: string }).name)).not.toContain('check.requested');
    // The rig's persist writes no row, so the row is still the run's; it was never deferred.
    expect(rows.get(CHECK)).toMatchObject({ status: 'running', deferred_until: null });
    expect(persisted).toHaveLength(1);
  });

  it('defers the same run when it is not a first audit (the trigger is the only difference)', async () => {
    for (const trigger of ['manual', 'scheduled', 'deploy', 'fix_recheck'] as const) {
      const { result } = await runRecorded({ firstOutOfTime: true, trigger });
      expect(result, trigger).toEqual({ status: 'deferred' });
    }
  });

  it('defers the first continuation again, as the second', async () => {
    const { result, sent } = await runRecorded({
      firstOutOfTime: true,
      event: { ...EVENT, continuation: { n: 1, firstBatch: 1 } },
    });
    expect(result).toEqual({ status: 'deferred' });
    expect(sent).toMatchObject([
      { id: `check-continue:${CHECK}:2`, data: { continuation: { n: 2, firstBatch: 5 } } },
    ]);
  });

  it('persists the second continuation left partial: it never sends a third', async () => {
    const { result, ids, sent } = await runRecorded({
      firstOutOfTime: true,
      event: { ...EVENT, continuation: { n: 2, firstBatch: 1 } },
    });
    expect(result).toEqual({ status: 'partial' });
    expect(ids[0]).toBe('resume');
    expect(ids.slice(-4)).toEqual(['build', 'persist', 'emit', 'finalize']);
    expect(ids).not.toContain('defer');
    expect(sent).toMatchObject([{ name: 'check.finished', data: { status: 'partial' } }]);
    expect(persisted).toHaveLength(1);
  });

  // R1 step 5: the continuations run on what the first run stored. The first run crawled every URL
  // and tested every sampled page, so they fetch nothing again, and the last builds from the same
  // batches what one run builds from them.
  it('continues on the stored batches: nothing is fetched again, and the last run builds what one run builds', async () => {
    type Built = { built: { page_results: unknown[]; link_edges: unknown[] } };
    await runRecorded({
      firstOutOfTime: true,
      event: { ...EVENT, continuation: { n: 2, firstBatch: 1 } },
    });
    const oneRun = structuredClone(persisted[0]) as Built;

    const rig = recordedRig({ firstOutOfTime: true });
    const first = await rig.run(EVENT, 'run-1');
    expect(first.result).toEqual({ status: 'deferred' });
    const continued = (out: { sent: unknown[] }) => (out.sent[0] as { data: CheckRequested }).data;

    rig.clock.now += HOUR;
    const second = await rig.run(continued(first), 'run-2');
    expect(second.result).toEqual({ status: 'deferred' });
    expect(second.ids).toEqual([
      'resume',
      'claim',
      'discover',
      'crawl-1-post',
      'access-1-post',
      'access-2-post',
      'render',
      'build',
      'defer',
      'continue',
    ]);
    expect(continued(second).continuation).toEqual({ n: 2, firstBatch: 5 });

    rig.clock.now += HOUR;
    const third = await rig.run(continued(second), 'run-3');
    expect(third.result).toEqual({ status: 'partial' });
    // Every batch the worker was sent is the first run's.
    expect(rig.posted.map((p) => [p.kind, p.batch])).toEqual([
      ['crawl', 1],
      ['crawl', 2],
      ['access', 3],
      ['access', 4],
    ]);
    expect(persisted).toHaveLength(1);
    const last = persisted[0] as Built;
    expect(last.built.page_results).toEqual(oneRun.built.page_results);
    expect(last.built.link_edges).toEqual(oneRun.built.link_edges);
  });
});

// S-511: a crawl that meets its page cap, its time or the site's own stop ends cleanly: no batch asks
// past it, every page read is saved, and the check says why it stopped. The site here has more pages
// than any plan reads; the worker's answers are synthetic, the planners and the build are the code's.
describe('S-511: a crawl that stops before the site ends', () => {
  const PAGES = 2_300;
  const home: ReturnType<typeof seedsOf> = [{ url: `${HOST}/`, source: 'homepage', lastmod: null }];
  const page = (i: number) => (i === 0 ? HOST : `${HOST}/p/${i}`);
  const indexOf = (url: string) => Number(/\/p\/(\d+)$/.exec(url)?.[1] ?? 0);
  /** Each page links the next sixty the site has, so a batch of fifty finds more than fifty more. */
  const linksOf = (i: number) =>
    Array.from({ length: 60 }, (_, k) => i * 60 + 1 + k).filter((n) => n < PAGES);

  type Cut = {
    batch: number;
    reads: number;
    reason: 'budget_seconds' | 'site_stopped';
    /** The stop the batch records as its finding (S-610); none when absent. */
    stop?: string;
  };
  function siteWorker(cut?: Cut & { thenMs: number }) {
    let id = 0;
    return (post: BatchPost, clock: { now: number }): BatchResult => {
      const own = { check_id: CHECK };
      const batch = { check_id: CHECK, site_id: SITE_ID, batch_id: `${CHECK}:${post.batch}` };
      if (post.kind === 'access') {
        const rows = post.pages.flatMap((p) => [
          accessRow(++id, p.url, null, 'allowed', 'control'),
          ...CRAWLER_REGISTRY_V2.filter((c) => c.testable).map((c) =>
            accessRow(++id, p.url, c.token, 'allowed'),
          ),
        ]);
        return {
          ...accessBatch(
            1,
            rows.map((r) => ({ ...r, ...own })),
          ),
          ...batch,
        };
      }
      const cuts = cut?.batch === post.batch ? cut : null;
      const reads = cuts ? cuts.reads : post.urls.length;
      const read = post.urls.slice(0, reads).map((u) => indexOf(u));
      const rows = post.urls.map((u, k) =>
        k < reads
          ? crawlRow({
              url: page(indexOf(u)),
              outcome: 'fetched',
              status: 200,
              links_out: linksOf(indexOf(u)).length,
            })
          : crawlRow({ url: page(indexOf(u)), outcome: 'not_requested' }),
      );
      const links = read.flatMap((i) => linksOf(i).map((n) => ({ from: page(i), to: page(n) })));
      if (cuts) clock.now += cuts.thenMs;
      return {
        ...crawlBatch(
          1,
          rows.map((r) => ({ ...r, ...own })),
          links.map((l) => ({ ...edge(l.from, l.to), ...own })),
          links.map((l) => l.to),
          cuts ? { reasons: [cuts.reason] } : null,
        ),
        ...batch,
        findings: cuts?.stop ? [siteStop(cuts.stop)] : [],
      };
    };
  }

  type Saved = { built: { check: Check; page_results: PageResult[] } };
  const askedOf = (posted: readonly BatchPost[]) =>
    posted.flatMap((p) => (p.kind === 'crawl' ? p.urls : []));

  const plan = (tier: 'free' | 'pro' | 'agency'): EntitlementClock => ({
    state: tier,
    tier,
    pastDueTier: null,
    pastDueSince: null,
    trialVariant: null,
    trialEndsAt: null,
  });

  it.each([
    ['free', 500],
    ['pro', 2_000],
    ['agency', 2_000],
  ] as const)(
    'a %s audit asks for %i pages and no more, ends partial, and saves every one',
    async (tier, cap) => {
      const pageCap = pageCapFor(plan(tier), new Date(T0), {});
      expect(pageCap).toBe(cap);
      const { result, posted, ids, sent } = await runRecorded({
        event: { ...EVENT, pageCap },
        seeds: home,
        answer: siteWorker(),
        // Not a first audit, so only the reason it stopped for keeps it from being deferred.
        trigger: 'scheduled',
      });
      const asked = askedOf(posted);
      expect(asked).toHaveLength(cap);
      expect(new Set(asked).size).toBe(cap);
      // The last batch was cut to the room left and still answered in full before the crawl ended.
      expect(ids).toContain('persist');
      expect(result).toEqual({ status: 'partial' });
      expect(ids).not.toContain('defer');
      expect(sent).toMatchObject([{ name: 'check.finished', data: { status: 'partial' } }]);

      expect(persisted).toHaveLength(1);
      const { check, page_results } = (persisted[0] as Saved).built;
      expect(check.status).toBe('partial');
      expect(check.coverage?.stopped).toEqual({
        page_cap: cap,
        at_cap: true,
        time_ran_out: false,
        site_stopped: false,
      });
      expect(check.coverage?.jobs).toEqual({ crawl: true, crawler_tests: true });
      expect(new Set(page_results.map((p) => p.url))).toEqual(
        new Set(asked.map((u) => page(indexOf(u)))),
      );
      expect(check.coverage?.pages_discovered).toBeGreaterThan(cap);
    },
    60_000,
  );

  it.each([
    ['time budget', 'budget_seconds', { time_ran_out: true, site_stopped: false }],
    ['host throttling', 'site_stopped', { time_ran_out: false, site_stopped: true }],
  ] as const)(
    'stopped by %s: what was read is saved, partial, and no page is asked for after it',
    async (_name, reason, why) => {
      const { result, posted } = await runRecorded({
        event: EVENT,
        seeds: home,
        // The third batch reads 20 of its 50 pages, and by its end the crawl's time is over.
        answer: siteWorker({ batch: 3, reads: 20, reason, thenMs: 480_000 }),
        trigger: 'first_audit',
      });
      expect(result).toEqual({ status: 'partial' });
      expect(posted.filter((p) => p.kind === 'crawl').map((p) => p.batch)).toEqual([1, 2, 3]);
      expect(persisted).toHaveLength(1);
      const { check, page_results } = (persisted[0] as Saved).built;
      expect(check.status).toBe('partial');
      expect(check.coverage?.stopped).toEqual({ page_cap: PAGE_CAP, at_cap: false, ...why });
      expect(page_results).toHaveLength(1 + 50 + 20);
    },
  );

  // S-610: six 429s in a row end the audit at the batch that recorded them, with time and pages left.
  // Under a cap of 50 the second batch's rows, most of them not requested, fill the cap.
  it.each([
    ['six_consecutive_429_responses', 50],
    ['six_consecutive_429_responses', PAGE_CAP],
    ['three_429_responses', PAGE_CAP],
  ] as const)(
    'refused (%s, cap %i): no batch of either kind is posted after it, and what it read is saved, not deferred',
    async (stop, pageCap) => {
      const { result, posted, ids } = await runRecorded({
        event: { ...EVENT, pageCap },
        seeds: home,
        answer: siteWorker({ batch: 2, reads: 4, reason: 'site_stopped', stop, thenMs: 0 }),
        // Not a first audit, which is never deferred whatever stopped it.
        trigger: 'scheduled',
      });
      expect(posted.map((p) => [p.kind, p.batch])).toEqual([
        ['crawl', 1],
        ['crawl', 2],
      ]);
      expect(result).toEqual({ status: 'partial' });
      expect(ids).toContain('persist');
      expect(ids).not.toContain('defer');
      const { check, page_results } = (persisted[0] as Saved).built;
      expect(check.coverage?.stopped).toEqual({
        page_cap: pageCap,
        at_cap: false,
        time_ran_out: false,
        site_stopped: true,
        refused: true,
      });
      expect(check.coverage?.pages_crawled).toBe(5);
      expect(page_results.map((p) => p.url)).toContain(HOST);
    },
  );

  // S-610 (f): what still runs after the stop. The same site, read by the same worker, with a render
  // that counts what it asks: today's budget, then the page.
  const counted = async (stop?: string) => {
    const asked = { budget: 0, pages: 0 };
    const run = await runRecorded({
      event: { ...EVENT, pageCap: 54 },
      seeds: home,
      answer: siteWorker(
        stop === undefined
          ? undefined
          : { batch: 2, reads: 4, reason: 'site_stopped', stop, thenMs: 0 },
      ),
      trigger: 'scheduled',
      render: () => ({
        admit: async () => undefined,
        client: {
          content: async () => {
            asked.pages++;
            return { ok: false, reason: 'page_failed', retryAfterMs: null, browserMs: 1 };
          },
        },
        dailyFor: () => ({
          reserve: async () => {
            asked.budget++;
            return true;
          },
          settle: async () => undefined,
        }),
      }),
    });
    const render = (await getJson(
      run.evidence,
      `anon/${SITE_ID}/${CHECK}/render.json.gz`,
    )) as RenderOutcome;
    return { ...run, asked, render };
  };

  it('refused audit (f): no batch follows the stop, no step waits, and the render asks the site for nothing', async () => {
    const { ids, asked, render, posted, result } = await counted('six_consecutive_429_responses');
    expect(posted.map((p) => [p.kind, p.batch])).toEqual([
      ['crawl', 1],
      ['crawl', 2],
    ]);
    // Both posts answer that there is nothing to post. No sleep and no poll is among these.
    expect(ids.slice(ids.indexOf('crawl-2-read') + 1)).toEqual([
      'crawl-3-post',
      'access-1-post',
      'render',
      'build',
      'persist',
      'emit',
      'finalize',
    ]);
    expect(asked).toEqual({ budget: 0, pages: 0 });
    expect(render.pages.length).toBeGreaterThan(0);
    for (const p of render.pages)
      expect(p).toMatchObject({ rendered: false, reason: 'out_of_time' });
    expect(result).toEqual({ status: 'partial' });
  });

  it('the same site without the stop is tested and rendered as before (S-610)', async () => {
    const { ids, asked } = await counted();
    expect(ids).toContain('access-1-read');
    expect(asked.budget).toBeGreaterThan(0);
    expect(asked.pages).toBeGreaterThan(0);
  });

  it('refused audit (f): a full render asked for is not granted, and the month’s use goes back', async () => {
    const given: string[] = [];
    const taken: string[] = [];
    const deps = {
      env: {},
      now: () => T0,
      render: { client: {}, caps: { perCheckMs: 1, perDayMs: 1 } },
      store: {
        accountClock: async () => plan('pro'),
        takeFullRender: async (_a: string, id: string) => taken.push(id) > 0,
        giveBackFullRender: async (id: string) => void given.push(id),
      },
    } as unknown as StepDeps;
    const event: CheckRequested = { ...EVENT, accountId: ACCOUNT, fullRender: true };
    expect(await fullRenderGranted(deps, event, READABLE_POINT, true)).toBe(false);
    expect({ given, taken }).toEqual({ given: [CHECK], taken: [] });
    expect(await fullRenderGranted(deps, event, READABLE_POINT, false)).toBe(true);
    expect({ given, taken }).toEqual({ given: [CHECK], taken: [CHECK] });
  });

  it('a stop reason we do not know fails nothing: the audit is saved, as one the site stopped (S-610)', async () => {
    const { result } = await runRecorded({
      event: EVENT,
      seeds: home,
      answer: siteWorker({
        batch: 3,
        reads: 20,
        reason: 'site_stopped',
        stop: 'connection_resets',
        thenMs: 480_000,
      }),
      trigger: 'first_audit',
    });
    expect(result).toEqual({ status: 'partial' });
    expect(persisted).toHaveLength(1);
    const { check, page_results } = (persisted[0] as Saved).built;
    expect(check.coverage?.stopped).toEqual({
      page_cap: PAGE_CAP,
      at_cap: false,
      time_ran_out: false,
      site_stopped: true,
      unknown_stop: true,
    });
    expect(page_results).toHaveLength(1 + 50 + 20);
  });

  it('a stop for challenged pages ends nothing: the crawl goes on to its next batch, as before (S-610)', async () => {
    const { posted } = await runRecorded({
      event: { ...EVENT, pageCap: 120 },
      seeds: home,
      answer: siteWorker({
        batch: 2,
        reads: 4,
        reason: 'site_stopped',
        stop: 'four_consecutive_challenged_pages',
        thenMs: 0,
      }),
      trigger: 'first_audit',
    });
    const kinds = posted.map((p) => p.kind);
    expect(kinds.filter((k) => k === 'crawl').length).toBeGreaterThan(2);
    expect(kinds).toContain('access');
  });
});

// Q1's finding on R1 (staging 47ce5b59): a worker deploy during a check's pause failed the whole
// check. A continuation that meets another release now stops asking for batches (inngest/check.ts
// `redeployed`) and its build reads what the earlier release read: the other release's stored batch is
// not built, and the check is not deferred again, since its next run would meet the same release.
describe('R1: a continuation that met another worker release', () => {
  const NEW_RELEASE = 'f9c759a8ff5d';

  /** A crawl batch of the recording, stored as batch `n` as if read from another release. */
  async function storeOtherRelease(rig: ReturnType<typeof recordedRig>, n: number): Promise<void> {
    const source = readRecorded('batches').find((b) => b.kind === 'crawl') as CrawlBatchResult;
    const other: CrawlBatchResult = {
      ...source,
      batch_id: `${CHECK}:${n}`,
      pages: source.pages.map((p) => ({ ...p, worker_release: NEW_RELEASE })),
    };
    const path = `anon/${SITE_ID}/${CHECK}/batch-${n}.json.gz`;
    await putJson(rig.evidence, path, other);
    const at = new Date(rig.clock.now).toISOString();
    await rig.store.upsertBatch({
      check_id: CHECK,
      batch: n,
      kind: 'crawl',
      nonce: `nonce-other-${n}`.padEnd(22, '0'),
      posted_at: at,
    } as never);
    await rig.store.endBatch(CHECK, n, {
      status: 'done',
      result_path: path,
      finished_at: at,
      summary: { release: NEW_RELEASE },
    } as never);
  }

  it('is built from the earlier release’s batches only, and not deferred again', async () => {
    type Built = { built: { page_results: unknown[]; link_edges: unknown[] } };
    // What one run builds from the recording, left partial the same way.
    await runRecorded({
      firstOutOfTime: true,
      event: { ...EVENT, continuation: { n: 2, firstBatch: 1 } },
    });
    const oneRun = structuredClone(persisted[0]) as Built;
    persisted.length = 0;

    const rig = recordedRig({ firstOutOfTime: true });
    expect((await rig.run(EVENT, 'run-1')).result).toEqual({ status: 'deferred' });
    // The continuation's read stored a batch from the new release (batch 5, past the first run's).
    await storeOtherRelease(rig, 5);
    const continuation: CheckRequested = { ...EVENT, continuation: { n: 1, firstBatch: 5 } };

    // Told nothing of a redeploy, the build defers the partial check again, as R1 does.
    const control = await rig.steps.build(continuation, {} as never);
    expect(control.defer).toBeDefined();

    const out = await rig.steps.build(continuation, { redeployed: true } as never);
    expect(out.defer).toBeUndefined();
    expect(out.status).toBe('partial');
    const built = (await getJson(rig.evidence, `anon/${SITE_ID}/${CHECK}/built.json.gz`)) as Built;
    // Exactly what one run builds: the new release's batch is not in it.
    expect(built.built.page_results).toEqual(oneRun.built.page_results);
    expect(built.built.link_edges).toEqual(oneRun.built.link_edges);
  });

  it.each([5, 6, 12])(
    'every loader leaves out a batch of another release stored as batch %i',
    async (n) => {
      const rig = recordedRig({ firstOutOfTime: true });
      await rig.run(EVENT, 'run-1');
      const loaders = [loadResults, loadResultsForPlanning, loadResultsForBuild] as const;
      const before = await Promise.all(loaders.map((load) => load(rig.deps, EVENT)));
      await storeOtherRelease(rig, n);
      const after = await Promise.all(loaders.map((load) => load(rig.deps, EVENT)));
      for (const [i, load] of loaders.entries()) {
        expect(
          after[i]!.map((b) => b.batch_id),
          load.name,
        ).toEqual(before[i]!.map((b) => b.batch_id));
        expect(
          after[i]!.some((b) => b.batch_id === `${CHECK}:${n}`),
          load.name,
        ).toBe(false);
      }
    },
  );
});

// R1 step 7: what a check sends when it ends, it sends after its last run only. The email and the
// alerts are sent by the functions on check.finished and check.failed (inngest/mail.ts, alerts.ts), so
// one end event is one email and one round of alerts.
describe('R1 step 7: a deferred check ends once, in its last run', () => {
  const HOUR = 3_600_000;
  type Run = { ids: string[]; sent: unknown[] };
  const names = (r: Run) => r.sent.map((e) => (e as { name: string }).name);
  const continued = (r: Run) => (r.sent[0] as { data: CheckRequested }).data;
  const END_STEPS = ['persist', 'emit', 'finalize', 'fail', 'emit-failed'];

  it('over a deferred first run and both continuations: persist, check.finished and finalize once, after the last', async () => {
    const rig = recordedRig({ firstOutOfTime: true });
    const runs: Run[] = [await rig.run(EVENT, 'run-1')];
    expect(rig.rows.get(CHECK)!.status).toBe('deferred');
    rig.clock.now += HOUR;
    runs.push(await rig.run(continued(runs[0]!), 'run-2'));
    expect(rig.rows.get(CHECK)!.status).toBe('deferred');
    rig.clock.now += HOUR;
    runs.push(await rig.run(continued(runs[1]!), 'run-3'));

    // The deferred runs end nothing: each sends its continuation and nothing else.
    for (const r of runs.slice(0, 2)) {
      expect(names(r)).toEqual(['check.requested']);
      for (const id of END_STEPS) expect(r.ids).not.toContain(id);
    }
    // The last run persists, sends check.finished and finalizes, once each.
    const last = runs[2]!;
    expect(names(last)).toEqual(['check.finished']);
    expect(last.sent).toMatchObject([
      { id: `check-finished:${CHECK}`, data: { checkId: CHECK, status: 'partial' } },
    ]);
    for (const id of ['persist', 'emit', 'finalize']) {
      expect(runs.flatMap((r) => r.ids).filter((i) => i === id)).toEqual([id]);
    }
    expect(last.ids.slice(-3)).toEqual(['persist', 'emit', 'finalize']);
    expect(persisted).toHaveLength(1);
    expect(runs.flatMap(names).filter((n) => n === 'check.failed')).toEqual([]);
  });

  for (const reason of ['canceled', 'not_resumed'] as const) {
    it(`a check failed ${reason} while deferred: its continuation sends nothing and ends nothing`, async () => {
      const rig = recordedRig({ firstOutOfTime: true });
      const first = await rig.run(EVENT, 'run-1');
      expect(first.result).toEqual({ status: 'deferred' });
      // The cancel route and the reaper fail it through fail_check, and each sends the one
      // check.failed (cancel.test.ts, check-reaper.test.ts).
      expect(await failCheck(rig.store, CHECK, reason)).toMatchObject({ failed: true });
      expect(rig.rows.get(CHECK)).toMatchObject({
        status: 'failed',
        failure_reason: reason,
        deferred_until: null,
      });
      persisted.length = 0;
      rig.clock.now += HOUR;
      const late = await rig.run(continued(first), 'run-2');
      expect(late.result).toEqual({ status: 'gone' });
      expect(late.ids).toEqual(['resume']);
      expect(late.sent).toEqual([]);
      expect(persisted).toEqual([]);
      expect(rig.rows.get(CHECK)).toMatchObject({ status: 'failed', failure_reason: reason });
    });
  }
});

describe('F-260: a worker deploy in the middle of a check', () => {
  it('queues the check again and sends its one retry, numbered past the first run’s batches', async () => {
    const { first, retry, rowAfterFirst, batchesAfterFirst } = await runAcrossADeploy();
    expect(first).toEqual({ status: 'retried' });
    expect(retry).toEqual({
      id: `check-retry:${CHECK}`,
      name: 'check.requested',
      data: { ...EVENT, retry: { firstBatch: 3 } },
    });
    expect(rowAfterFirst).toMatchObject({
      status: 'queued',
      started_at: null,
      progress: null,
      inngest_run_id: null,
    });
    expect(batchesAfterFirst).toBe(0);
  });

  // QA's gate on #190, F1: expiry and the purge name a check's objects from its batch rows, so the
  // first run's stored results go with its rows, and no object is left that nothing would remove.
  it('removes the first run’s stored batches with its rows, so every object left is one expiry names', async () => {
    const { objectsAfterFirst, evidence, batches } = await runAcrossADeploy();
    const base = `anon/${SITE_ID}/${CHECK}`;
    expect(objectsAfterFirst).toEqual([`${base}/seeds.json.gz`]);
    const named = new Set(
      objectNames([...batches!.values()].map((b) => b.batch)).map((n) => `${base}/${n}.json.gz`),
    );
    const left = [...evidence!.objects.keys()];
    expect(left.filter((k) => !named.has(k))).toEqual([]);
    expect(left.sort()).toEqual(
      [
        `${base}/batch-3.json.gz`,
        `${base}/batch-4.json.gz`,
        `${base}/batch-5.json.gz`,
        `${base}/batch-6.json.gz`,
        `${base}/map.json.gz`,
        `${base}/render.json.gz`,
        `${base}/seeds.json.gz`,
      ].sort(),
    );
  });

  it('builds on the retry what an undisturbed run builds, from batches the worker did not hold', async () => {
    const undisturbed = await runRecorded();
    const before = persisted[0] as { built: { page_results: unknown[]; link_edges: unknown[] } };
    const { second, posted } = await runAcrossADeploy();
    expect(second).toEqual(undisturbed.result);
    expect(posted!.map((p) => [p.kind, p.batch])).toEqual([
      ['crawl', 1],
      ['crawl', 2],
      ['crawl', 3],
      ['crawl', 4],
      ['access', 5],
      ['access', 6],
    ]);
    const after = persisted[0] as typeof before;
    expect(after.built.page_results).toEqual(before.built.page_results);
    expect(after.built.link_edges).toEqual(before.built.link_edges);
  });

  it('would read the first run’s held batches if the retry numbered from 1, and fail', async () => {
    const { second } = await runAcrossADeploy(false);
    expect(second).toEqual({ status: 'failed', reason: 'worker_redeployed' });
  });
});
