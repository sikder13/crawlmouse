/**
 * Row 23: the daily sentinel's work, with the store, the worker and the pipeline's request as
 * fakes. Which sites are due, what a look posts to the worker, how its result is compared, and what
 * starts a full check.
 */
import { describe, expect, it } from 'vitest';
import type { Verdict } from '@crawlmouse/types/v2';
import {
  WorkerError,
  type BatchPost,
  type PollResult,
  type WorkerClient,
} from '../../worker-client/types';
import type { LookEvent } from '../record/record-event';
import type { LookResult } from './look-store';
import { sentinelHour } from './sentinel';
import {
  SENTINEL_LOOK_BUDGET,
  SENTINEL_PAGE,
  SENTINEL_SEND_CHUNK,
  lookCheckId,
  sentinelWork,
  type BaselineTest,
  type SentinelDeps,
  type WatchableSite,
} from './sentinel-work';

const NOW = Date.parse('2026-11-24T06:30:00Z');
const DAY = '2026-11-24';
const PRO = {
  state: 'pro',
  tier: 'pro',
  past_due_tier: null,
  past_due_since: null,
  trial_variant: null,
  trial_ends_at: null,
};
const FREE = { ...PRO, state: 'free', tier: 'free' };

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ids = (from: number, n: number) => Array.from({ length: n }, (_, i) => id(from + i));
/** Site ids due at 06:00 UTC, and one that is not. */
const DUE = ids(0, 400).filter((s) => sentinelHour(s) === 6);
const NOT_DUE = ids(0, 400).find((s) => sentinelHour(s) !== 6)!;
/** A Free site due at 06:00, from ids outside DUE's range: the hour alone would pick it. */
const FREE_DUE = ids(1000, 400).find((s) => sentinelHour(s) === 6)!;
const SITE = DUE[0]!;

const site = (siteId: string, account: Record<string, unknown> = PRO): WatchableSite => ({
  siteId,
  host: 'shop.lab.crawlmouse.com',
  account,
});

const tested = (over: Partial<BaselineTest> = {}): BaselineTest => ({
  identity_role: 'crawler',
  ua: 'GPTBot',
  template_key: '/',
  page_url: 'https://shop.lab.crawlmouse.com/',
  verdict: 'allowed',
  word_count: 500,
  ...over,
});

function harness(
  over: Partial<SentinelDeps> = {},
  poll: PollResult = { status: 'running', progress: null },
  sites: WatchableSite[] = [...DUE.map((s) => site(s)), site(NOT_DUE), site(FREE_DUE, FREE)],
) {
  const posted: BatchPost[] = [];
  const requested: { siteId: string; day: string }[] = [];
  const sent: { id: string; data: { siteId: string; day: string } }[][] = [];
  const offsets: number[] = [];
  let postError: WorkerError | null = null;
  const dropped = new Set<string>();
  const worker: WorkerClient = {
    postBatch: async (b) => {
      posted.push(b);
      if (postError) throw postError;
      return { batch_id: `${b.check_id}:${b.batch}`, signals: false };
    },
    pollBatch: async () => poll,
    readProgress: async () => null,
    readMetrics: async () => null,
  };
  const deps: SentinelDeps = {
    store: {
      watchableSites: async (offset) => {
        offsets.push(offset);
        const page = sites.slice(offset, offset + SENTINEL_PAGE);
        return { sites: page.filter((s) => !dropped.has(s.siteId)), scanned: page.length };
      },
      watchableSite: async (siteId) =>
        dropped.has(siteId) ? null : (sites.find((s) => s.siteId === siteId) ?? null),
      baseline: async () => ({
        checkId: 'full-1',
        host: 'shop.lab.crawlmouse.com',
        tests: [tested()],
      }),
      testsOf: async (checkId) => (checkId === 'full-1' ? [tested()] : []),
    },
    shown: () => true,
    paused: () => false,
    now: () => NOW,
    worker: () => worker,
    nonce: () => 'n'.repeat(32),
    global: async () => true,
    request: async (siteId, day) => (requested.push({ siteId, day }), `check-${siteId}`),
    send: async (events) => void sent.push(events),
    ...over,
  };
  return {
    work: sentinelWork(deps),
    posted,
    requested,
    sent,
    offsets,
    failPost: (e: WorkerError) => (postError = e),
    /** Sites the store reads but leaves out, as it does a site whose account is marked for deletion. */
    drop: (...siteIds: string[]) => siteIds.forEach((id) => dropped.add(id)),
  };
}

const done = (verdict: Verdict, words = 500): PollResult => ({
  status: 'done',
  result: {
    kind: 'access',
    access_tests: [
      { identity_role: 'crawler', ua: 'GPTBot', template_key: '/', verdict, word_count: words },
    ],
  },
});

describe('dispatch', () => {
  it('sends one watch per paid site due this hour, keyed on the site and the day', async () => {
    const { work, sent } = harness();
    expect(DUE.length).toBeGreaterThan(0);
    expect(await work.dispatch(6, DAY)).toEqual({ watched: DUE.length });
    expect(sent.flat()).toEqual(
      DUE.map((siteId) => ({
        id: `sentinel-watch:${siteId}:${DAY}`,
        name: 'sentinel.watch',
        data: { siteId, day: DAY },
      })),
    );
  });

  it('reads every page of sites and sends in chunks, so neither bounds how many are watched', async () => {
    const many = ids(5000, 3 * SENTINEL_PAGE + 7).map((s) => site(s));
    const due = many.filter((s) => sentinelHour(s.siteId) === 6).length;
    const { work, sent, offsets } = harness({}, undefined, many);
    expect(await work.dispatch(6, DAY)).toEqual({ watched: due });
    expect(offsets).toEqual([0, SENTINEL_PAGE, 2 * SENTINEL_PAGE, 3 * SENTINEL_PAGE]);
    expect(sent.every((chunk) => chunk.length <= SENTINEL_SEND_CHUNK)).toBe(true);
    expect(sent.flat()).toHaveLength(due);
  });

  it('reads on past a page the account filter shortened', async () => {
    const many = ids(5000, 2 * SENTINEL_PAGE + 3).map((s) => site(s));
    const h = harness({}, undefined, many);
    h.drop(many[0]!.siteId);
    await h.work.dispatch(6, DAY);
    expect(h.offsets).toEqual([0, SENTINEL_PAGE, 2 * SENTINEL_PAGE]);
  });

  it('sends nothing while the sentinel is hidden or crawling is paused', async () => {
    const hidden = harness({ shown: () => false });
    expect(await hidden.work.dispatch(6, DAY)).toEqual({ skip: 'hidden' });
    expect(hidden.sent).toEqual([]);
    expect(await harness({ paused: () => true }).work.dispatch(6, DAY)).toEqual({
      skip: 'crawl_paused',
    });
  });
});

describe('look', () => {
  it("posts the full check's pages, one per template, under the look's id for the watch's day", async () => {
    const { work, posted } = harness();
    const out = await work.look(SITE, DAY, 1);
    const check = lookCheckId(SITE, DAY, 1);
    expect(out).toEqual({ batchId: `${check}:0`, baseline: 'full-1' });
    expect(posted).toEqual([
      {
        kind: 'access',
        check_id: check,
        site_id: SITE,
        site_host: 'shop.lab.crawlmouse.com',
        batch: 0,
        nonce: 'n'.repeat(32),
        budget: SENTINEL_LOOK_BUDGET,
        pages: [{ template_key: '/', url: 'https://shop.lab.crawlmouse.com/' }],
      },
    ]);
  });

  it("uses the watch's day, not the clock's, after midnight", async () => {
    const { work, posted } = harness({ now: () => Date.parse('2026-11-25T00:05:00Z') });
    await work.look(SITE, DAY, 1);
    expect(posted[0]!.check_id).toBe(lookCheckId(SITE, DAY, 1));
  });

  it('gives each look of a day its own id, and the next day another', () => {
    const looks = [
      lookCheckId(SITE, DAY, 1),
      lookCheckId(SITE, DAY, 2),
      lookCheckId(SITE, '2026-11-25', 1),
      lookCheckId(id(999), DAY, 1),
    ];
    expect(new Set(looks).size).toBe(4);
  });

  it('reads the batch it already posted when a retry finds it there', async () => {
    const h = harness();
    h.failPost(new WorkerError('batch_exists', 409, 'batch_exists'));
    expect(await h.work.look(SITE, DAY, 1)).toEqual({
      batchId: `${lookCheckId(SITE, DAY, 1)}:0`,
      baseline: 'full-1',
    });
  });

  it.each([
    ['busy', 'worker_busy'],
    ['paused', 'worker_paused'],
  ] as const)('skips a look a %s worker refuses, as no evidence', async (kind, skip) => {
    const h = harness();
    h.failPost(new WorkerError(kind, 503, kind));
    expect(await h.work.look(SITE, DAY, 1)).toEqual({ skip });
  });

  it('looks at nothing on a site removed, paused or downgraded since the tick', async () => {
    const h = harness();
    h.drop(SITE);
    expect(await h.work.look(SITE, DAY, 1)).toEqual({ skip: 'not_watched' });
    const free = harness({}, undefined, [site(FREE_DUE, FREE)]);
    expect(await free.work.look(FREE_DUE, DAY, 1)).toEqual({ skip: 'not_watched' });
    expect([...h.posted, ...free.posted]).toEqual([]);
  });

  it('throws on any other refusal, so the step retries', async () => {
    const h = harness();
    h.failPost(new WorkerError('server', 500, null));
    await expect(h.work.look(SITE, DAY, 1)).rejects.toThrow(WorkerError);
  });

  it.each<[string, Partial<SentinelDeps>]>([
    ['hidden', { shown: () => false }],
    ['crawl_paused', { paused: () => true }],
    ['no_worker', { worker: () => null }],
  ])('looks at nothing when %s', async (skip, over) => {
    const h = harness(over);
    expect(await h.work.look(SITE, DAY, 1)).toEqual({ skip });
    expect(h.posted).toEqual([]);
  });

  it('skips a site with no full check to compare with', async () => {
    const { work } = harness({
      store: {
        watchableSites: async () => ({ sites: [], scanned: 0 }),
        watchableSite: async (siteId) => site(siteId),
        baseline: async () => null,
        testsOf: async () => [],
      },
    });
    expect(await work.look(SITE, DAY, 1)).toEqual({ skip: 'no_baseline' });
  });
});

describe('result', () => {
  it('waits while the batch runs', async () => {
    const { work } = harness();
    expect(await work.result('full-1', 'b:0')).toEqual({ status: 'running' });
  });

  it('finds nothing moved when every crawler reads as the full check did', async () => {
    const { work } = harness({}, done('allowed'));
    expect(await work.result('full-1', 'b:0')).toEqual({ status: 'done', moved: 0 });
  });

  it('counts a crawler that became blocked', async () => {
    const { work } = harness({}, done('disallowed_by_robots'));
    expect(await work.result('full-1', 'b:0')).toEqual({ status: 'done', moved: 1 });
  });

  it('counts a template whose text went', async () => {
    const { work } = harness({}, done('allowed', 40));
    expect(await work.result('full-1', 'b:0')).toEqual({ status: 'done', moved: 1 });
  });

  it('compares with the full check the look was made from, not a newer one', async () => {
    const { work } = harness({}, done('disallowed_by_robots'));
    expect(await work.result('other-check', 'b:0')).toEqual({ status: 'done', moved: 0 });
  });

  it.each<[PollResult]>([
    [{ status: 'failed' }],
    [{ status: 'not_found' }],
    [{ status: 'done', result: { kind: 'crawl' } }],
  ])('reads a look that did not end well as no evidence: %j', async (poll) => {
    const { work } = harness({}, poll);
    expect(await work.result('full-1', 'b:0')).toEqual({ status: 'failed' });
  });
});

describe('the stored daily look (issue #641)', () => {
  const LOOK_ID = id(777);
  const stored = (n: number) => ({ siteId: SITE, lookId: LOOK_ID, n });

  function daily(poll?: PollResult, on = true, over: Partial<SentinelDeps> = {}) {
    const opened: string[] = [];
    const settled: LookResult[] = [];
    const events: LookEvent[] = [];
    const pagesAsked: string[] = [];
    const h = harness(
      {
        looks: {
          on: async () => on,
          store: {
            openDaily: async (siteId, day) => (opened.push(`${siteId} ${day}`), LOOK_ID),
            settle: async (_id, result) => void settled.push(result),
          },
          record: async (e) => (events.push(e), true),
          watchedPages: async (_site, lookId) => pagesAsked.push(lookId),
        },
        ...over,
      },
      poll,
      [site(SITE, { ...PRO, id: 'account-1' })],
    );
    return { ...h, opened, settled, events, pagesAsked };
  }
  const answer = (...tests: Record<string, unknown>[]): PollResult => ({
    status: 'done',
    result: {
      kind: 'access',
      access_tests: tests.map((t) => ({
        identity_role: 'crawler',
        ua: 'GPTBot',
        template_key: '/',
        verdict: 'allowed',
        word_count: 500,
        raw_status: 200,
        ...t,
      })),
    },
  });

  it("opens the day's row, asks for the watched pages on look 1 only, and hands the look on", async () => {
    const d = daily();
    expect(await d.work.look(SITE, DAY, 1)).toMatchObject({ baseline: 'full-1', look: stored(1) });
    expect(await d.work.look(SITE, DAY, 2)).toMatchObject({ look: stored(2) });
    expect(d.opened).toEqual([`${SITE} ${DAY}`, `${SITE} ${DAY}`]);
    expect(d.pagesAsked).toEqual([LOOK_ID]);
  });

  it('stores nothing for an account the engine is off for', async () => {
    const d = daily(undefined, false);
    expect(await d.work.look(SITE, DAY, 1)).not.toHaveProperty('look');
    expect([d.opened, d.pagesAsked]).toEqual([[], []]);
  });

  it.each([
    ['busy', 'worker_busy'],
    ['paused', 'worker_paused'],
  ] as const)(
    'stores a look a %s worker refused as failed, with the reason',
    async (kind, reason) => {
      const d = daily();
      d.failPost(new WorkerError(kind, 503, kind));
      expect(await d.work.look(SITE, DAY, 1)).toEqual({ skip: reason });
      expect(d.settled).toEqual([{ outcome: 'failed', reason }]);
    },
  );

  it('ends unchanged when nothing moved', async () => {
    const d = daily(answer({}));
    await d.work.result('full-1', 'b:0', stored(1));
    expect(d.settled).toEqual([{ outcome: 'unchanged' }]);
    expect(d.events).toEqual([]);
  });

  it('writes a move only when the second look sees one', async () => {
    const d = daily(answer({ verdict: 'blocked_by_ua_rule', raw_status: 403 }));
    await d.work.result('full-1', 'b:0', stored(1));
    expect([d.events, d.settled]).toEqual([[], []]);
    await d.work.result('full-1', 'b:0', stored(2));
    expect(d.events).toEqual([
      {
        siteId: SITE,
        lookId: LOOK_ID,
        source: 'daily_look',
        detectedAt: new Date(NOW).toISOString(),
        subject: 'crawler_access',
        summary: 'GPTBot: allowed → blocked',
        where: '/',
        pagesAffected: 1,
        ua: 'GPTBot',
        cause: null,
        evidence: { class: 'simulated', pointer: '/' },
        before: ['/: allowed'],
        after: ['/: blocked'],
      },
    ]);
    expect(d.settled).toEqual([{ outcome: 'changed' }]);
  });

  it('names text that went apart from access', async () => {
    const d = daily(answer({ word_count: 40 }));
    await d.work.result('full-1', 'b:0', stored(2));
    expect(d.events).toMatchObject([
      {
        subject: 'text_without_js',
        summary: 'GPTBot: 500 → 40 words',
        evidence: { class: 'simulated', pointer: '/' },
        before: ['/: 500 words'],
        after: ['/: 40 words'],
      },
    ]);
  });

  it.each<[string, PollResult, LookResult]>([
    [
      'our requests were refused',
      answer({ verdict: 'edge_blocks_automation', raw_status: 403 }),
      { outcome: 'refused', reason: 'http_403' },
    ],
    [
      'our requests were rate limited',
      answer({ verdict: 'rate_limited', raw_status: 429 }),
      { outcome: 'refused', reason: 'http_429' },
    ],
    [
      'the site answered 5xx',
      answer({ verdict: 'not_measured', raw_status: 503 }),
      { outcome: 'failed', reason: 'http_503' },
    ],
    [
      'nothing answered',
      answer({ verdict: 'not_measured', raw_status: null }),
      { outcome: 'failed', reason: 'no_answer' },
    ],
    ['the batch failed', { status: 'failed' }, { outcome: 'failed', reason: 'worker_failed' }],
  ])('stores a reason and no crawler change when %s', async (_what, poll, result) => {
    const d = daily(poll);
    await d.work.result('full-1', 'b:0', stored(2));
    expect(d.settled).toEqual([result]);
    expect(d.events).toEqual([]);
  });
});

describe('request', () => {
  it("starts one full check keyed on the watch's day", async () => {
    const { work, requested } = harness({ now: () => Date.parse('2026-11-25T00:05:00Z') });
    expect(await work.request(SITE, DAY)).toEqual({ checkId: `check-${SITE}` });
    expect(requested).toEqual([{ siteId: SITE, day: DAY }]);
  });

  it('starts none on a site removed, paused or downgraded since the tick', async () => {
    const h = harness();
    h.drop(SITE);
    expect(await h.work.request(SITE, DAY)).toEqual({ skip: 'not_watched' });
    expect(h.requested).toEqual([]);
  });

  it.each<[string, Partial<SentinelDeps>]>([
    ['capacity', { global: async () => false }],
    ['crawl_paused', { paused: () => true }],
    ['hidden', { shown: () => false }],
  ])('starts none with %s', async (skip, over) => {
    const h = harness(over);
    expect(await h.work.request(SITE, DAY)).toEqual({ skip });
    expect(h.requested).toEqual([]);
  });
});
