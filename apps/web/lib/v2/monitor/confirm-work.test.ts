/**
 * R4: the second read's work, with the store and the worker as fakes. What it posts, and how a
 * result becomes a reading for each change.
 */
import { describe, expect, it } from 'vitest';
import {
  WorkerError,
  type BatchPost,
  type PollResult,
  type WorkerClient,
} from '../../worker-client/types';
import { confirmCheckId, confirmWork, type ConfirmDeps, type ConfirmTarget } from './confirm-work';
import { SENTINEL_LOOK_BUDGET } from './sentinel-work';

const NOW = Date.parse('2026-12-05T15:10:00Z');
const CHECK = 'check-1';
const FILE = 'User-agent: *\nAllow: /\n';

const target = (over: Partial<ConfirmTarget> = {}): ConfirmTarget => ({
  siteId: 'site-1',
  host: 'shop.lab.crawlmouse.com',
  robotsTxt: FILE,
  tests: [
    {
      identity_role: 'crawler',
      ua: 'GPTBot',
      template_key: '/',
      page_url: 'https://shop.lab.crawlmouse.com/',
      verdict: 'blocked_by_ua_rule',
      word_count: 0,
    },
  ],
  ...over,
});

const robotsEvidence = (over: Record<string, unknown> = {}) => ({
  origin: 'https://shop.lab.crawlmouse.com',
  identity_sent: 'Crawlmouse',
  state: 'rules',
  why: null,
  status: 200,
  final_url: 'https://shop.lab.crawlmouse.com/robots.txt',
  fetched_at: '2026-12-05T15:10:00.000Z',
  from_cache: false,
  crawl_delay_s: null,
  body_excerpt: null,
  body: FILE,
  body_complete: true,
  ...over,
});

const done = (verdict: string, robots = [robotsEvidence()]): PollResult => ({
  status: 'done',
  result: {
    kind: 'access',
    robots,
    access_tests: [
      { identity_role: 'crawler', ua: 'GPTBot', template_key: '/', verdict, word_count: 0 },
    ],
  },
});

function harness(over: Partial<ConfirmDeps> = {}, poll: PollResult = done('blocked_by_ua_rule')) {
  const posted: BatchPost[] = [];
  let postError: WorkerError | null = null;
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
  const deps: ConfirmDeps = {
    store: {
      target: async (checkId) => (checkId === CHECK ? target() : null),
      changes: async (_checkId, ids) =>
        ids.map((id) => ({
          id,
          subject: 'crawler_access' as const,
          ua: 'GPTBot',
          where: 'all pages',
        })),
    },
    paused: () => false,
    now: () => NOW,
    worker: () => worker,
    nonce: () => 'n'.repeat(32),
    ...over,
  };
  return { work: confirmWork(deps), posted, failPost: (e: WorkerError) => (postError = e) };
}

describe('post', () => {
  it("posts the check's pages, one per template, as an access batch under the read's own id", async () => {
    const h = harness();
    expect(await h.work.post(CHECK, 1)).toEqual({ batchId: `${confirmCheckId(CHECK, 1)}:0` });
    expect(h.posted).toEqual([
      {
        kind: 'access',
        check_id: confirmCheckId(CHECK, 1),
        site_id: 'site-1',
        site_host: 'shop.lab.crawlmouse.com',
        batch: 0,
        nonce: 'n'.repeat(32),
        budget: SENTINEL_LOOK_BUDGET,
        pages: [{ template_key: '/', url: 'https://shop.lab.crawlmouse.com/' }],
      },
    ]);
  });
  it('a second read has its own id, different from the first and from any check', () => {
    expect(confirmCheckId(CHECK, 1)).not.toBe(confirmCheckId(CHECK, 2));
    expect(confirmCheckId(CHECK, 1)).not.toBe(CHECK);
  });
  it('reads a batch the worker already holds instead of posting again', async () => {
    const h = harness();
    h.failPost(new WorkerError('batch_exists', 409, null));
    expect(await h.work.post(CHECK, 1)).toEqual({ batchId: `${confirmCheckId(CHECK, 1)}:0` });
  });
  it('gives no read, without posting, while crawling is paused, with no worker, or no check', async () => {
    expect(await harness({ paused: () => true }).work.post(CHECK, 1)).toEqual({
      unread: 'crawl_paused',
    });
    expect(await harness({ worker: () => null }).work.post(CHECK, 1)).toEqual({
      unread: 'no_worker',
    });
    expect(await harness().work.post('other', 1)).toEqual({ unread: 'no_check' });
  });
  it('gives no read when the worker is busy or paused', async () => {
    const busy = harness();
    busy.failPost(new WorkerError('busy', 503, null));
    expect(await busy.work.post(CHECK, 1)).toEqual({ unread: 'worker_busy' });
    const paused = harness();
    paused.failPost(new WorkerError('paused', 503, null));
    expect(await paused.work.post(CHECK, 1)).toEqual({ unread: 'worker_paused' });
  });
});

describe('read', () => {
  it('answers each change with a reading and the time of the read', async () => {
    expect(await harness().work.read(CHECK, 'b', ['c1'])).toEqual({
      status: 'done',
      readings: { c1: 'agree' },
      at: new Date(NOW).toISOString(),
    });
    expect(await harness({}, done('allowed')).work.read(CHECK, 'b', ['c1'])).toMatchObject({
      readings: { c1: 'disagree' },
    });
  });
  it('a robots.txt answered 429 or from the cache leaves a robots change unread', async () => {
    const viaRobots = (poll: PollResult) =>
      harness(
        {
          store: {
            target: async () => target(),
            changes: async (_c, ids) =>
              ids.map((id) => ({
                id,
                subject: 'crawler_access' as const,
                ua: 'GPTBot',
                where: 'robots.txt',
              })),
          },
        },
        poll,
      ).work.read(CHECK, 'b', ['c1']);
    expect(
      await viaRobots(
        done('allowed', [robotsEvidence({ state: 'none', status: 429, body: null })]),
      ),
    ).toMatchObject({ readings: { c1: 'unread' } });
    expect(await viaRobots(done('allowed', [robotsEvidence({ from_cache: true })]))).toMatchObject({
      readings: { c1: 'unread' },
    });
  });
  it('is running while the batch runs, and failed when it fails or cannot be parsed', async () => {
    expect(
      await harness({}, { status: 'running', progress: null }).work.read(CHECK, 'b', ['c1']),
    ).toEqual({
      status: 'running',
    });
    expect(await harness({}, { status: 'failed' }).work.read(CHECK, 'b', ['c1'])).toEqual({
      status: 'failed',
    });
    expect(
      await harness({}, { status: 'done', result: { kind: 'crawl' } }).work.read(CHECK, 'b', [
        'c1',
      ]),
    ).toEqual({
      status: 'failed',
    });
    expect(await harness({ worker: () => null }).work.read(CHECK, 'b', ['c1'])).toEqual({
      status: 'failed',
    });
  });
});
