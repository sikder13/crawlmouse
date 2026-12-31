import { describe, expect, it } from 'vitest';
import { inngest } from './client';
import {
  AGAIN_POLLS_S,
  createDeployLookFn,
  createPagesLookFn,
  createRobotsReadFn,
  createRobotsTickFn,
  DEPLOY_LOOK_FN_ID,
  PAGES_LOOK_FN_ID,
  PAGES_POLLS_S,
  ROBOTS_READ_FN_ID,
  ROBOTS_TICK_FN_ID,
  type PagesLookSteps,
  type RobotsLookSteps,
} from './looks';

const SITE = 'c0000000-0000-4000-8000-000000000001';
const LOOK = 'c0000000-0000-4000-8000-000000000002';
const HOUR = '2026-12-01T06:00:00.000Z';

const config = (fn: unknown) =>
  (
    fn as { getConfig(o: { baseUrl: URL; appPrefix: string }): Record<string, unknown>[] }
  ).getConfig({ baseUrl: new URL('https://example.com/api/inngest'), appPrefix: inngest.id })[0]!;

async function run(fn: unknown, event: unknown) {
  const ids: string[] = [];
  const slept: number[] = [];
  const out = await (fn as { fn: (ctx: unknown) => Promise<unknown> }).fn({
    event,
    step: {
      run: async (id: string, body: () => Promise<unknown>) => (ids.push(id), body()),
      sleep: async (id: string, ms: number) => void (ids.push(id), slept.push(ms)),
    },
  });
  return { out, ids, slept };
}

const robots = (over: Partial<RobotsLookSteps> = {}): RobotsLookSteps => ({
  robotsDue: async () => ({ sent: 1 }),
  robotsRead: async () => ({ outcome: 'unchanged', changes: 0 }),
  ...over,
});

describe('the robots.txt functions (issue #641)', () => {
  it('ticks hourly, and asks for the hour the cron was due in', async () => {
    const hours: string[] = [];
    const fn = createRobotsTickFn(
      robots({ robotsDue: async (h) => (hours.push(h), { sent: 1 }) }),
      () => Date.parse('2026-12-01T09:00:00Z'),
    );
    expect(config(fn)).toMatchObject({
      id: `${inngest.id}-${ROBOTS_TICK_FN_ID}`,
      triggers: [{ cron: '37 * * * *' }],
    });
    await run(fn, { ts: Date.parse('2026-12-01T06:37:00Z') });
    await run(fn, {});
    expect(hours).toEqual([HOUR, '2026-12-01T09:00:00.000Z']);
  });

  it("reads the event's site and hour in one step, one read of a site at a time", async () => {
    const reads: unknown[] = [];
    const fn = createRobotsReadFn(
      robots({
        robotsRead: async (...a) => (reads.push(a), { outcome: 'unchanged', changes: 0 }),
      }),
    );
    expect(config(fn)).toMatchObject({
      id: `${inngest.id}-${ROBOTS_READ_FN_ID}`,
      triggers: [{ event: 'look.robots.requested' }],
      concurrency: [{ key: 'event.data.siteId', limit: 1 }, { limit: 4 }],
    });
    const { ids } = await run(fn, { data: { siteId: SITE, hour: HOUR } });
    expect(ids).toEqual(['read']);
    expect(reads).toEqual([[SITE, HOUR]]);
  });
});

describe('the deploy look’s function (issue #763)', () => {
  it('waits until the look is due, then makes it once, one look of a site at a time', async () => {
    const made: unknown[] = [];
    const fn = createDeployLookFn({
      deployLook: async (...a) => (made.push(a), { lookId: LOOK }),
    });
    expect(config(fn)).toMatchObject({
      id: `${inngest.id}-${DEPLOY_LOOK_FN_ID}`,
      triggers: [{ event: 'look.deploy.requested' }],
      concurrency: [{ key: 'event.data.siteId', limit: 1 }, { limit: 4 }],
    });
    const order: unknown[] = [];
    const data = { siteId: SITE, deployRef: 'dpl_1', at: HOUR };
    const out = await (fn as unknown as { fn(ctx: unknown): Promise<unknown> }).fn({
      event: { data },
      step: {
        sleepUntil: async (id: string, at: string) => void order.push([id, at]),
        run: async (id: string, body: () => Promise<unknown>) => (order.push(id), body()),
      },
    });
    expect(order).toEqual([['wait', HOUR], 'look']);
    expect(made).toEqual([[SITE, 'dpl_1', HOUR]]);
    expect(out).toEqual({ lookId: LOOK });
  });
});

describe("the watched pages' function (issue #641)", () => {
  const pages = (over: Partial<PagesLookSteps> = {}): PagesLookSteps => ({
    pagesPost: async () => ({ batchId: 'b:0' }),
    pagesResult: async () => ({ status: 'done', changed: 0 }),
    pagesSpellings: async () => ({ found: [] }),
    pagesPostAgain: async () => ({ batchId: null }),
    pagesFinish: async () => ({ status: 'done', changed: 0 }),
    ...over,
  });
  const event = { data: { siteId: SITE, lookId: LOOK } };

  it('posts once and polls until the batch ends', async () => {
    const reads: unknown[] = [];
    const fn = createPagesLookFn(
      pages({
        pagesResult: async (...a) => {
          reads.push(a);
          return reads.length < 2 ? { status: 'running' } : { status: 'done', changed: 1 };
        },
      }),
    );
    expect(config(fn)).toMatchObject({
      id: `${inngest.id}-${PAGES_LOOK_FN_ID}`,
      triggers: [{ event: 'look.pages.requested' }],
    });
    const { out, ids } = await run(fn, event);
    expect(ids).toEqual(['post', 'wait-1', 'result-1', 'wait-2', 'result-2']);
    expect(out).toEqual({ status: 'done', changed: 1 });
    expect(reads).toEqual([
      [SITE, LOOK, 'b:0', false],
      [SITE, LOOK, 'b:0', false],
    ]);
  });

  it('says which poll is the last, past the 240 s a batch may take', async () => {
    const lasts: boolean[] = [];
    const { out, slept } = await run(
      createPagesLookFn(
        pages({
          pagesResult: async (_s, _l, _b, last) => (lasts.push(last), { status: 'running' }),
        }),
      ),
      event,
    );
    expect(lasts).toEqual(PAGES_POLLS_S.map((_, i) => i === PAGES_POLLS_S.length - 1));
    expect(slept.reduce((a, b) => a + b, 0)).toBeGreaterThan(240_000);
    expect(out).toEqual({ status: 'failed' });
  });

  describe('when a page may be served at its other spelling (issue #808)', () => {
    const waiting = { changed: 1, access: { GPTBot: 'allowed' as const } };
    const found = [{ id: 'p1', slash: true, status: 200 }];
    const asks = (over: Partial<PagesLookSteps>) =>
      pages({
        pagesResult: async () => ({ status: 'waiting', ids: ['p1', 'p2'], ...waiting }),
        ...over,
      });

    it('asks, posts those that answered, and polls that batch to its end', async () => {
      const calls: unknown[] = [];
      const fn = createPagesLookFn(
        asks({
          pagesSpellings: async (...a) => (calls.push(a), { found }),
          pagesPostAgain: async (...a) => (calls.push(a), { batchId: 'b:1' }),
          pagesFinish: async (...a) => (
            calls.push(a),
            calls.length < 4 ? { status: 'running' } : { status: 'done', changed: 1 }
          ),
        }),
      );
      const { out, ids } = await run(fn, event);
      expect(ids).toEqual([
        'post',
        'wait-1',
        'result-1',
        'spellings',
        'post-again',
        'wait-again-1',
        'finish-1',
        'wait-again-2',
        'finish-2',
      ]);
      expect(out).toEqual({ status: 'done', changed: 1 });
      const finish = [SITE, LOOK, waiting, found, 'b:1', false];
      expect(calls).toEqual([[SITE, ['p1', 'p2']], [SITE, LOOK, found], finish, finish]);
    });

    it('ends at once when none answered', async () => {
      const { out, ids } = await run(createPagesLookFn(asks({})), event);
      expect(ids).toEqual(['post', 'wait-1', 'result-1', 'spellings', 'finish-1']);
      expect(out).toEqual({ status: 'done', changed: 0 });
    });

    it('says which poll is the last, past the 240 s a batch may take', async () => {
      const lasts: boolean[] = [];
      const { slept } = await run(
        createPagesLookFn(
          asks({
            pagesSpellings: async () => ({ found }),
            pagesPostAgain: async () => ({ batchId: 'b:1' }),
            pagesFinish: async (_s, _l, _w, _f, _b, last) => {
              lasts.push(last);
              return last ? { status: 'done', changed: 0 } : { status: 'running' };
            },
          }),
        ),
        event,
      );
      expect(lasts).toEqual(AGAIN_POLLS_S.map((_, i) => i === AGAIN_POLLS_S.length - 1));
      expect(slept.slice(1).reduce((a, b) => a + b, 0)).toBeGreaterThan(240_000);
    });
  });

  it('polls nothing when the post was skipped', async () => {
    const { out, ids } = await run(
      createPagesLookFn(pages({ pagesPost: async () => ({ skip: 'worker_busy' }) })),
      event,
    );
    expect(ids).toEqual(['post']);
    expect(out).toEqual({ skip: 'worker_busy' });
  });
});
