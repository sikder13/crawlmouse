import { describe, expect, it, vi } from 'vitest';
import type { CheckRequested } from '../../../../../../inngest/check-events';
import { getJson } from '../evidence';
import {
  cadenceFor,
  DISCOVER_S,
  MAX_PAGE_CAP,
  PACE,
  REAP_AFTER_S,
  RESERVE_S,
  RESUME_GRACE_S,
  reserveS,
} from '../limits';
import type { PipelineStore } from '../store';
import { memoryEvidenceStore } from '../test-support/memory-evidence';
import { memoryStore, queuedCheck } from '../test-support/fakes';
import { GRADE_VERSION } from '@crawlmouse/engine/v2/pipeline';
import {
  CHECK,
  SITE_ID,
  recordedInput,
} from '../../../../../../packages/engine/fixtures/v2/build/recorded';
import type { StepDeps } from './deps';
import {
  failCancelled,
  failCheck,
  lifecycleSteps,
  reapCutoff,
  reapStalled,
  unresumedCutoff,
} from './lifecycle';

const EVENT: CheckRequested = {
  checkId: 'c0000000-0000-4000-8000-000000000001',
  siteId: 's0000000-0000-4000-8000-000000000001',
  accountId: null,
  host: 'example.com',
  homepageUrl: 'https://example.com',
  trigger: 'manual',
  pageCap: 500,
};
const T0 = Date.UTC(2026, 10, 8, 12, 0, 0);

function deps(env: Record<string, string> = {}, now = T0) {
  const store = {
    claim: vi.fn(async (): Promise<'claimed' | 'site_busy' | 'gone'> => 'claimed'),
    requestSite: vi.fn(async (id: string) => ({
      id,
      account_id: 'a0000000-0000-4000-8000-000000000001',
      host: 'kept.example',
      next_check_at: null,
    })),
    fail: vi.fn(async () => true),
    siteOf: vi.fn(async (): Promise<string | null> => EVENT.siteId),
    progress: vi.fn(async () => {}),
    giveBackFullRender: vi.fn(async () => {}),
  };
  const evidence = memoryEvidenceStore();
  const d = {
    store: store as unknown as PipelineStore,
    evidence,
    env,
    now: () => now,
    discover: {
      userAgent: 'UA',
      now: () => now,
      fetch: (async (url: string) => ({
        status: url.endsWith('/sitemap.xml') ? 200 : 404,
        body: url.endsWith('/sitemap.xml')
          ? '<urlset><url><loc>https://example.com/a</loc></url></urlset>'
          : '',
        headers: {},
        finalUrl: url,
      })) as unknown as StepDeps['discover']['fetch'],
    },
  } as unknown as StepDeps;
  return { d, store, evidence };
}

describe('claim (findings 9, 10)', () => {
  it('fails nothing and claims nothing when CRAWL_PAUSED is 1', async () => {
    for (const value of ['1', ' 1\n']) {
      const { d, store } = deps({ CRAWL_PAUSED: value });
      expect(await lifecycleSteps(d).claim(EVENT, { runId: 'r', startedAt: null })).toEqual({
        outcome: 'paused',
        at: T0,
      });
      expect(store.claim).not.toHaveBeenCalled();
    }
  });

  it('claims through the store with the first step’s progress, timed from the first attempt', async () => {
    const { d, store } = deps({ CRAWL_PAUSED: '0' });
    store.claim.mockResolvedValueOnce('site_busy');
    const steps = lifecycleSteps(d);
    expect(await steps.claim(EVENT, { runId: 'run-1', startedAt: null })).toEqual({
      outcome: 'site_busy',
      at: T0,
    });
    expect(store.siteOf).not.toHaveBeenCalled();
    await steps.claim(EVENT, { runId: 'run-1', startedAt: T0 - 60_000 });
    const [first, second] = store.claim.mock.calls as unknown as [
      string,
      string,
      { steps: unknown[]; elapsed_ms: number },
    ][];
    expect(first![0]).toBe(EVENT.checkId);
    expect(first![1]).toBe('run-1');
    expect(first![2].steps[0]).toEqual({ phase: 'robots_and_sitemap', state: 'now' });
    expect(first![2].elapsed_ms).toBe(0);
    expect(second![2].elapsed_ms).toBe(60_000);
  });
});

describe('claim reads the claimed check’s site from the database (security 6)', () => {
  it('names the row’s site, and that site’s account, host and homepage', async () => {
    const { d, store } = deps();
    store.siteOf.mockResolvedValueOnce('s-in-db');
    expect(await lifecycleSteps(d).claim(EVENT, { runId: 'run-1', startedAt: null })).toEqual({
      outcome: 'claimed',
      at: T0,
      site: {
        siteId: 's-in-db',
        accountId: 'a0000000-0000-4000-8000-000000000001',
        host: 'kept.example',
        homepageUrl: 'https://kept.example',
      },
    });
    expect(store.siteOf).toHaveBeenCalledWith(EVENT.checkId);
    expect(store.requestSite).toHaveBeenCalledWith('s-in-db');
  });
});

describe('discover', () => {
  it('stores the seeds and returns counts and its time', async () => {
    const { d, evidence, store } = deps();
    const out = await lifecycleSteps(d).discover(EVENT, {
      startedAt: T0,
      pageCap: 500,
      crawlFrom: null,
      pagesCrawled: 0,
      linksFound: 0,
      release: null,
      busyMs: 0,
      busyBeforeCrawlMs: 0,
      waitingSince: null,
      discovered: null,
    });
    // robots.txt answers 404 here.
    expect(out).toEqual({ seeds: 2, sitemap_urls: 1, robots_txt: 'not_found', at: T0 });
    expect(await getJson(evidence, `anon/${EVENT.siteId}/${EVENT.checkId}/seeds.json.gz`)).toEqual([
      { url: 'https://example.com', source: 'homepage', lastmod: null },
      { url: 'https://example.com/a', source: 'sitemap', lastmod: null },
    ]);
    expect(store.progress).toHaveBeenCalledTimes(1);
    // What discovery found is on the progress screen before the crawl starts (CC-42A decision 5).
    expect((store.progress.mock.calls[0] as unknown[])[1]).toMatchObject({
      sitemap_urls: 1,
      robots_txt: 'not_found',
      waiting_since: null,
    });
  });
});

describe('fail', () => {
  it('fails the check by its id and says whether it moved', async () => {
    const { d, store } = deps();
    store.fail.mockResolvedValueOnce(false);
    expect(await lifecycleSteps(d).fail(EVENT, 'paused')).toEqual({ failed: false });
    expect(store.fail).toHaveBeenCalledWith(EVENT.checkId, 'paused', null);
  });

  it('names the site the database holds the failed check under, not the event’s', async () => {
    const { d, store } = deps();
    store.siteOf.mockResolvedValueOnce('s-in-db');
    expect(await lifecycleSteps(d).fail(EVENT, 'paused')).toEqual({
      failed: true,
      siteId: 's-in-db',
    });
    expect(store.siteOf).toHaveBeenCalledWith(EVENT.checkId);
  });
});

describe('failCheck, with a word the database refuses', () => {
  const refusing = (message: string) => {
    const fail = vi.fn(async (_id: string | null, reason: string) => {
      if (reason !== 'internal') throw new Error(message);
      return true;
    });
    return {
      fail,
      siteOf: vi.fn(async () => EVENT.siteId),
      giveBackFullRender: vi.fn(async () => undefined),
    };
  };
  const REFUSED =
    'pipeline store: fail_check: fail_check: the reason is not one of check_failure_reasons()';

  it.each(['site_unreachable', 'nothing_read'] as const)(
    'stores %s as internal until the migration is applied, and says so',
    async (reason) => {
      const store = refusing(REFUSED);
      await expect(failCheck(store, EVENT.checkId, reason)).resolves.toEqual({
        failed: true,
        siteId: EVENT.siteId,
        as: 'internal',
      });
      expect(store.fail.mock.calls.map((c) => c[1])).toEqual([reason, 'internal']);
    },
  );

  it('does not swallow another error from the database', async () => {
    const store = refusing('pipeline store: fail_check: connection reset');
    await expect(failCheck(store, EVENT.checkId, 'nothing_read')).rejects.toThrow(
      /connection reset/,
    );
    expect(store.fail).toHaveBeenCalledTimes(1);
  });

  it('does not fall back for a word the database has always listed', async () => {
    const store = refusing(REFUSED);
    await expect(failCheck(store, EVENT.checkId, 'build_failed')).rejects.toThrow(/not one of/);
    expect(store.fail).toHaveBeenCalledTimes(1);
  });
});

describe('failCancelled (finding 4, correctness 2)', () => {
  const store = (claimed: { checkId: string; siteId: string } | null, moved: boolean) => ({
    checkOfRun: vi.fn(async () => claimed),
    fail: vi.fn(async () => moved),
    siteOf: vi.fn(async (): Promise<string | null> => 's-in-db'),
    giveBackFullRender: vi.fn(async () => undefined),
  });

  it('fails the triggering event’s check by its id, claimed or not, with canceled', async () => {
    const s = store(null, true);
    expect(await failCancelled(s, { checkId: 'c', runId: 'run-9' })).toEqual({
      checkId: 'c',
      siteId: 's-in-db',
    });
    expect(s.fail).toHaveBeenCalledWith('c', 'canceled', null);
    expect(s.checkOfRun).not.toHaveBeenCalled();
  });

  it('gives null when the check had already ended', async () => {
    expect(await failCancelled(store(null, false), { checkId: 'c', runId: 'run-9' })).toBeNull();
  });

  it('without the event’s check id, fails the check the run claimed, by run id', async () => {
    const s = store({ checkId: 'c', siteId: 's' }, true);
    expect(await failCancelled(s, { checkId: null, runId: 'run-9' })).toEqual({
      checkId: 'c',
      siteId: 's',
    });
    expect(s.fail).toHaveBeenCalledWith(null, 'canceled', 'run-9');
  });

  it('gives null, failing nothing, when it has no check id and the run claimed no check', async () => {
    const s = store(null, true);
    expect(await failCancelled(s, { checkId: null, runId: 'run-9' })).toBeNull();
    expect(s.fail).not.toHaveBeenCalled();
  });
});

describe('the reaper’s cutoff (D13)', () => {
  it('is a hundred and thirty minutes before now', () => {
    expect(REAP_AFTER_S).toBe(130 * 60);
    expect(reapCutoff(T0)).toBe('2026-11-08T09:50:00.000Z');
  });

  it('fails no check whose run may still be alive: REAP_AFTER_S is above the finish timeout plus the longest wait between heartbeats (correctness 10)', () => {
    // The waits the orchestration makes between two heartbeat writes (claim, discover, post, poll and
    // read write one), each from its bound; step latency comes on top. RESERVE_S is the time plan's
    // allowance for render, build, persist and finalize, which write none; nothing inside those
    // steps enforces it, the finish timeout does.
    const waits = {
      'a queued check’s claim waits while the site is busy': PACE.claimWaits * PACE.claimWaitS,
      'discovery, claim to its end': DISCOVER_S,
      // A large check's waits are the longer ones (cadenceFor, reserveS: inbox 079).
      'a post answered busy, to the next post': cadenceFor(MAX_PAGE_CAP).busyWaitS,
      'a post, or a poll, to the next poll': cadenceFor(MAX_PAGE_CAP).pollMaxS,
      'the last batch to the end of the run': reserveS(MAX_PAGE_CAP),
    };
    expect(cadenceFor(MAX_PAGE_CAP).busyWaitS).toBeGreaterThanOrEqual(PACE.busyWaitS);
    expect(reserveS(MAX_PAGE_CAP)).toBeGreaterThanOrEqual(RESERVE_S);
    const longest = Math.max(...Object.values(waits));
    expect(longest).toBe(waits['a queued check’s claim waits while the site is busy']);
    // A run lives at most PACE.finishS (Inngest cancels it then, and the cancel handler fails its
    // check), so the reaper's bound is above that plus the longest wait.
    expect(REAP_AFTER_S).toBeGreaterThan(PACE.finishS + longest);
  });

  it('is what reapStalled asks the store for', async () => {
    const reap = vi.fn(async () => []);
    const unresumed = vi.fn(async () => []);
    await reapStalled(
      { reap, unresumed, fail: vi.fn(), siteOf: vi.fn(), giveBackFullRender: vi.fn() },
      () => T0,
    );
    expect(reap).toHaveBeenCalledWith('2026-11-08T09:50:00.000Z');
  });
});

// R1 gap 2b: a deferred check whose continuation event never arrived.
describe('the reaper and a deferred check that did not resume (R1)', () => {
  const REFUSED =
    'pipeline store: fail_check: fail_check: the reason is not one of check_failure_reasons()';
  const sweepStore = (ids: string[], fail: (id: string | null, r: string) => Promise<boolean>) => ({
    reap: vi.fn(async () => [{ checkId: 'c-stalled', siteId: 's-1', reason: 'stalled' as const }]),
    unresumed: vi.fn(async () => ids),
    fail: vi.fn(fail),
    siteOf: vi.fn(async (id: string) => `site-of-${id}`),
    giveBackFullRender: vi.fn(async (_checkId: string) => undefined),
  });

  it('is thirty minutes past the resume time', () => {
    expect(RESUME_GRACE_S).toBe(30 * 60);
    expect(unresumedCutoff(T0)).toBe('2026-11-08T11:30:00.000Z');
  });

  it('fails each one not_resumed by its id, naming the site the database holds it under, beside the stalled ones', async () => {
    const store = sweepStore(['c-a', 'c-b'], async () => true);
    expect(await reapStalled(store, () => T0)).toEqual([
      { checkId: 'c-a', siteId: 'site-of-c-a', reason: 'not_resumed' },
      { checkId: 'c-b', siteId: 'site-of-c-b', reason: 'not_resumed' },
      { checkId: 'c-stalled', siteId: 's-1', reason: 'stalled' },
    ]);
    expect(store.unresumed).toHaveBeenCalledWith('2026-11-08T11:30:00.000Z');
    expect(store.fail.mock.calls).toEqual([
      ['c-a', 'not_resumed', null],
      ['c-b', 'not_resumed', null],
    ]);
  });

  it('leaves out one that ended another way between the read and the write', async () => {
    const store = sweepStore(['c-a', 'c-gone'], async (id) => id !== 'c-gone');
    expect((await reapStalled(store, () => T0)).map((r) => r.checkId)).toEqual([
      'c-a',
      'c-stalled',
    ]);
  });

  it('stores stalled until the migration listing not_resumed is applied, and says so', async () => {
    const store = sweepStore(['c-a'], async (_id, reason) => {
      if (reason === 'not_resumed') throw new Error(REFUSED);
      return true;
    });
    expect(await reapStalled(store, () => T0)).toEqual([
      { checkId: 'c-a', siteId: 'site-of-c-a', reason: 'stalled' },
      { checkId: 'c-stalled', siteId: 's-1', reason: 'stalled' },
    ]);
    expect(store.fail.mock.calls.map((c) => c[1])).toEqual(['not_resumed', 'stalled']);
  });
});

// R1: a partial check deferred by the run that claimed it, and resumed for its continuation's run.
describe('defer and resume (R1)', () => {
  const HOUR = 3_600_000;
  const R_EVENT: CheckRequested = { ...EVENT, checkId: CHECK, siteId: SITE_ID };

  /** The recorded site's check on the memory store, claimed by run-1 at T0; the clock is movable. */
  async function claimed() {
    const clock = { now: T0 };
    const iso = () => new Date(clock.now).toISOString();
    const { store, rows } = memoryStore(
      recordedInput().site,
      [queuedCheck(CHECK, SITE_ID, '2026-11-08T11:59:00.000Z', GRADE_VERSION)],
      iso,
    );
    expect(await store.claim(CHECK, 'run-1', null)).toBe('claimed');
    const steps = lifecycleSteps({ store, now: () => clock.now } as unknown as StepDeps);
    return { clock, store, rows, steps };
  }

  it('defers the check until resumeInMs from the step, and answers that time', async () => {
    const { steps, rows } = await claimed();
    expect(await steps.defer(R_EVENT, 'run-1', HOUR)).toEqual({ deferred: true, until: T0 + HOUR });
    expect(rows.get(CHECK)).toMatchObject({
      status: 'deferred',
      deferred_until: new Date(T0 + HOUR).toISOString(),
      inngest_run_id: null,
    });
  });

  it('keeps the time its first attempt chose when the step is retried later', async () => {
    const { steps, rows, clock } = await claimed();
    await steps.defer(R_EVENT, 'run-1', HOUR);
    clock.now += 45_000;
    expect(await steps.defer(R_EVENT, 'run-1', HOUR)).toEqual({ deferred: true, until: T0 + HOUR });
    expect(rows.get(CHECK)?.deferred_until).toBe(new Date(T0 + HOUR).toISOString());
  });

  it('defers nothing for a check that is another run’s or has ended', async () => {
    const other = await claimed();
    expect(await other.steps.defer(R_EVENT, 'run-2', HOUR)).toEqual({ deferred: false });
    expect(other.rows.get(CHECK)?.status).toBe('running');
    const ended = await claimed();
    await ended.store.fail(CHECK, 'canceled', null);
    expect(await ended.steps.defer(R_EVENT, 'run-1', HOUR)).toEqual({ deferred: false });
    expect(ended.rows.get(CHECK)?.status).toBe('failed');
  });

  it('resumes a deferred check to queued, and answers so again when the step is retried', async () => {
    const { steps, rows, clock } = await claimed();
    await steps.defer(R_EVENT, 'run-1', HOUR);
    clock.now += HOUR;
    // No batch was read, so no release is named.
    expect(await steps.resume(R_EVENT)).toEqual({ resumed: true, release: null });
    expect(rows.get(CHECK)).toMatchObject({ status: 'queued', deferred_until: null });
    expect(await steps.resume(R_EVENT)).toEqual({ resumed: true, release: null });
  });

  // R1 step 5: the release the earlier runs measured under, for the continuation to hold its own
  // batches to (runCheck's `take`).
  it('answers the worker release the earlier runs’ read batches name', async () => {
    const { steps, store, clock } = await claimed();
    const at = new Date(T0).toISOString();
    const read = { pages: 1, links: 0, access_tests: 0, partial: false };
    const batches = [
      { batch: 1, summary: { ...read, release: null } },
      { batch: 2, summary: { ...read, release: 'rel-2026-12-01' } },
      { batch: 3, summary: null },
    ];
    for (const b of batches) {
      await store.upsertBatch({
        check_id: CHECK,
        batch: b.batch,
        kind: 'crawl',
        nonce: `nonce-${b.batch}`.padEnd(22, '0'),
        posted_at: at,
        summary: { urls: 1, max_seconds: 60 },
      });
      if (b.summary !== null) {
        await store.endBatch(CHECK, b.batch, {
          status: 'done',
          finished_at: at,
          summary: b.summary,
          result_path: `batch-${b.batch}`,
        });
      }
    }
    await steps.defer(R_EVENT, 'run-1', HOUR);
    clock.now += HOUR;
    expect(await steps.resume(R_EVENT)).toEqual({ resumed: true, release: 'rel-2026-12-01' });
  });

  it('resumes nothing for a check cancelled while deferred', async () => {
    const { steps, rows } = await claimed();
    await steps.defer(R_EVENT, 'run-1', HOUR);
    // fail_check moves a deferred check (migration 20261203000001); the memory store's fail does not.
    Object.assign(rows.get(CHECK)!, { status: 'failed', deferred_until: null });
    expect(await steps.resume(R_EVENT)).toEqual({ resumed: false });
  });
});

// Row 17 (CTO note 064): a full render is refunded when its run fails. The store gives back by the
// check, and a check that holds none gives nothing back, so every failed check is handed over.
describe('a failed check gives its full render back (row 17)', () => {
  const failing = (moved: boolean, claimed: { checkId: string; siteId: string } | null = null) => ({
    fail: vi.fn(async () => moved),
    siteOf: vi.fn(async (): Promise<string | null> => 's-in-db'),
    checkOfRun: vi.fn(async () => claimed),
    giveBackFullRender: vi.fn(async () => undefined),
  });

  it('failCheck gives back the failed check’s use', async () => {
    const s = failing(true);
    await failCheck(s, 'c-1', 'worker_unavailable');
    expect(s.giveBackFullRender).toHaveBeenCalledWith('c-1');
  });

  it('failCheck gives nothing back for a check that had already ended otherwise', async () => {
    const s = failing(false);
    await failCheck(s, 'c-1', 'worker_unavailable');
    expect(s.giveBackFullRender).not.toHaveBeenCalled();
  });

  it('failCancelled gives back the cancelled check’s use, by its id or by its run', async () => {
    const byId = failing(true);
    await failCancelled(byId, { checkId: 'c-1', runId: 'run-9' });
    expect(byId.giveBackFullRender).toHaveBeenCalledWith('c-1');
    const byRun = failing(true, { checkId: 'c-2', siteId: 's' });
    await failCancelled(byRun, { checkId: null, runId: 'run-9' });
    expect(byRun.giveBackFullRender).toHaveBeenCalledWith('c-2');
  });

  // Both of the reaper's sweeps: a stalled check (store.reap) and a deferred one that did not
  // resume (R1, through failCheck).
  it('the reaper gives back each check it failed, stalled or not resumed', async () => {
    const reaped = [
      { checkId: 'c-1', siteId: 's', reason: 'stalled' as const },
      { checkId: 'c-2', siteId: 's', reason: 'not_started' as const },
    ];
    const s = {
      reap: vi.fn(async () => reaped),
      unresumed: vi.fn(async () => ['c-3']),
      fail: vi.fn(async () => true),
      siteOf: vi.fn(async (): Promise<string | null> => 's'),
      giveBackFullRender: vi.fn(async (_checkId: string) => undefined),
    };
    const out = await reapStalled(s, () => T0);
    expect(out.map((r) => r.checkId)).toEqual(['c-3', 'c-1', 'c-2']);
    expect(s.giveBackFullRender.mock.calls.map((c) => c[0]).sort()).toEqual(['c-1', 'c-2', 'c-3']);
  });
});
