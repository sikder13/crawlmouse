/**
 * Issue #641: the hourly robots.txt read, the manual look, the watched pages' look and the deploy look
 * over the shipped stores, against a PostgREST stand-in over PGlite with the looks schema
 * (test-support/looks-world.ts). The site, the worker and Inngest are fakes.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { safeFetch } from '@crawlmouse/engine/v2/pipeline';
import { ChangeSchema } from '@crawlmouse/types/v2';
import { createPagesLookFn } from '../../../../../inngest/looks';
import { postgrestOver, type Call } from '../../../__tests__/helpers/postgrest-pglite';
import { insertRow, prepareMeasurement, ROWS } from '../../../__tests__/helpers/v2-check-tables';
import { neverAnswered, type WatchedPageRow } from '../account/watched-pages';
import type { BatchPost, PollResult, WorkerClient } from '../../worker-client/types';
import { WorkerError } from '../../worker-client/types';
import { changeFromRow } from '../pipeline/rows';
import { readEvents } from '../record/read-events';
import { recordEvent, type LookEvent } from '../record/record-event';
import { timelineView, type TimelineLook } from '../view/timeline';
import { makeDeployLook, writeDeployLook, type DeployLookDeps } from './deploy-look';
import { supabaseLookStore, type DeclaredReads } from './look-store';
import { deployLookDeps, engineOn } from './look-wiring';
import { MANUAL_LOOKS_PER_DAY, startManualLook, type ManualLookDeps } from './manual-look';
import { robotsWork, type RobotsDeps, type RobotsRequested } from './robots-functions';
import { supabaseSentinelStore } from './sentinel-store';
import { sentinelWork, type SentinelDeps } from './sentinel-work';
import { HOST, looksWorld, type LooksWorld } from './test-support/looks-world';
import {
  pagesWork,
  supabaseWatchedPages,
  type PagesDeps,
  type PageTest,
} from './watched-pages-look';

let w: LooksWorld;
let clock: number;
/** Events passed to `recordEvent`, which is the one way a look writes `changes`. */
let recorded: LookEvent[];
beforeEach(async () => {
  w = await looksWorld();
  clock = Date.parse('2026-12-01T10:37:00.000Z');
  recorded = [];
}, 120_000);
afterEach(async () => {
  await w?.db.close();
});

const gate = () => ({
  on: async () => true,
  paused: () => false,
  now: () => clock,
  sites: supabaseSentinelStore(w.sb),
  looks: supabaseLookStore(w.sb),
  global: async () => true,
  record: async (e: LookEvent) => {
    const wrote = await recordEvent(w.sb, e);
    if (wrote) recorded.push(e);
    return wrote;
  },
});

/** The app's own request to a site, where none is expected. */
const asksNothing: typeof safeFetch = async (url) => {
  throw new Error(`asked ${url}`);
};

/** Each stored change was written by `recordEvent`, names its look and no check, and reads back. */
async function changesAreRecorded(): Promise<void> {
  const rows = await w.rows(`select to_jsonb(c) as c from public.changes c where site_id = $1`, [
    w.siteId,
  ]);
  expect(rows).toHaveLength(recorded.length);
  for (const { c } of rows as { c: Record<string, unknown> }[]) {
    expect(c.check_id).toBeNull();
    expect(c.look_id).not.toBeNull();
    expect(ChangeSchema.safeParse(changeFromRow(c)).success).toBe(true);
  }
}

describe('the hourly robots.txt read', () => {
  type Answer = { status: number; body?: string } | Error;
  let answer: Answer;
  let asked: number;
  beforeEach(() => {
    answer = { status: 200, body: 'User-agent: *\nDisallow: /cart\n' };
    asked = 0;
  });
  const work = (over: Partial<RobotsDeps> = {}) =>
    robotsWork({
      ...gate(),
      fetch: (async () => {
        asked += 1;
        if (answer instanceof Error) throw answer;
        return { body: '', ...answer };
      }) as unknown as typeof safeFetch,
      send: async () => undefined,
      ...over,
    });
  /** Reads the site at an hour of a day, 37 minutes past. */
  const readAt = (iso: string, over: Partial<RobotsDeps> = {}) => {
    clock = Date.parse(iso) + 37 * 60_000;
    return work(over).robotsRead(w.siteId, new Date(iso).toISOString());
  };

  it('updates one row a UTC day and raises read_count, with the latest hash and body', async () => {
    await readAt('2026-12-01T10:00:00Z');
    const [first] = await w.looks('hourly_robots_day');
    expect(first).toMatchObject({
      day: '2026-12-01',
      read_count: 1,
      failed_count: 0,
      outcome: 'unchanged',
      reason: null,
    });
    answer = { status: 200, body: 'User-agent: *\nDisallow: /cart\n# a note\n' };
    await readAt('2026-12-01T11:00:00Z');
    await readAt('2026-12-01T23:00:00Z');
    const days = await w.looks('hourly_robots_day');
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ id: first!.id, read_count: 3, outcome: 'unchanged' });
    expect(days[0]!.body).toContain('# a note');
    expect(days[0]!.content_hash).not.toBe(first!.content_hash);

    await readAt('2026-12-02T00:00:00Z');
    expect((await w.looks('hourly_robots_day')).map((d) => [d.day, d.read_count])).toEqual([
      ['2026-12-01', 3],
      ['2026-12-02', 1],
    ]);
    // A note is no rule, and the first read of all has nothing to differ from.
    expect(await w.changes()).toEqual([]);
  });

  it('writes a rule change once through recordEvent, and again when it changes back', async () => {
    await readAt('2026-12-01T10:00:00Z');
    const open = answer;
    answer = {
      status: 200,
      body: 'User-agent: *\nDisallow: /cart\n\nUser-agent: GPTBot\nDisallow: /\n',
    };
    expect(await readAt('2026-12-01T11:00:00Z')).toEqual({ outcome: 'changed', changes: 1 });
    expect(await readAt('2026-12-01T12:00:00Z')).toEqual({ outcome: 'unchanged', changes: 0 });
    answer = open;
    expect(await readAt('2026-12-01T13:00:00Z')).toEqual({ outcome: 'changed', changes: 1 });
    const [day] = await w.looks('hourly_robots_day');
    expect(day).toMatchObject({ outcome: 'changed', reason: null, read_count: 4 });
    const changes = await w.changes();
    expect(changes).toHaveLength(2);
    for (const c of changes) {
      expect(c).toMatchObject({
        subject: 'crawler_access',
        source: 'hourly_robots_read',
        ua: 'GPTBot',
        look_id: day!.id,
        kind: 'changed',
        severity: null,
        evidence: { class: 'declared', pointer: '/robots.txt' },
      });
    }
    expect(changes.map((c) => [c.before, c.after])).toEqual([
      [['Disallow: /cart'], ['Disallow: /']],
      [['Disallow: /'], ['Disallow: /cart']],
    ]);
    expect((changes[0]!.cause as { diff: unknown }).diff).toEqual({
      removed: ['Disallow: /cart'],
      added: ['Disallow: /'],
    });
    await changesAreRecorded();
  });

  it('finds a change made overnight against the day before', async () => {
    await readAt('2026-12-01T23:00:00Z');
    answer = { status: 404 };
    expect(await readAt('2026-12-02T00:00:00Z')).toEqual({ outcome: 'changed', changes: 1 });
  });

  it.each<[string, Answer, string, string]>([
    ['a timeout', new Error('request timed out'), 'failed', 'timeout'],
    ['a 5xx', { status: 503 }, 'failed', 'http_503'],
    ['a refusal', { status: 403 }, 'refused', 'http_403'],
  ])(
    'stores %s with its reason and writes no crawler change',
    async (_what, bad, outcome, reason) => {
      await readAt('2026-12-01T10:00:00Z');
      const [before] = await w.looks('hourly_robots_day');
      const good = answer;
      answer = bad;
      expect(await readAt('2026-12-01T11:00:00Z')).toEqual({ outcome, changes: 0 });
      const [day] = await w.looks('hourly_robots_day');
      expect(day).toMatchObject({
        outcome,
        reason,
        read_count: 2,
        failed_count: 1,
        content_hash: before!.content_hash,
        body: before!.body,
      });
      answer = good;
      await readAt('2026-12-01T12:00:00Z');
      expect((await w.looks('hourly_robots_day'))[0]).toMatchObject({
        outcome: 'unchanged',
        reason: null,
        read_count: 3,
        failed_count: 1,
      });
      expect(await w.changes()).toEqual([]);
    },
  );

  it('stores a first read that failed, and takes the next good one as the start', async () => {
    const good = answer;
    answer = { status: 500 };
    await readAt('2026-12-01T10:00:00Z');
    expect((await w.looks('hourly_robots_day'))[0]).toMatchObject({
      outcome: 'failed',
      reason: 'http_500',
      content_hash: null,
      body: null,
    });
    answer = good;
    expect(await readAt('2026-12-01T11:00:00Z')).toEqual({ outcome: 'unchanged', changes: 0 });
  });

  it('counts an hour once when its step runs again', async () => {
    await readAt('2026-12-01T10:00:00Z');
    expect(await readAt('2026-12-01T10:00:00Z')).toEqual({ skip: 'already_read' });
    expect((await w.looks('hourly_robots_day'))[0]!.read_count).toBe(1);
  });

  it('records a change once when the run dies before the read is counted', async () => {
    await readAt('2026-12-01T10:00:00Z');
    answer = { status: 200, body: 'User-agent: *\nDisallow: /\n' };
    const looks = supabaseLookStore(w.sb);
    const dying = {
      looks: {
        ...looks,
        countRobotsRead: async () => {
          throw new Error('died');
        },
      },
    };
    await expect(readAt('2026-12-01T11:00:00Z', dying)).rejects.toThrow('died');
    await readAt('2026-12-01T11:00:00Z');
    expect(await w.changes()).toHaveLength(1);
    expect((await w.looks('hourly_robots_day'))[0]).toMatchObject({
      read_count: 2,
      outcome: 'changed',
    });
  });

  describe('and what it says to each crawler', () => {
    const OPEN = { status: 200, body: 'User-agent: *\nDisallow: /cart\n' };
    const SHUT = { status: 200, body: `${OPEN.body}\nUser-agent: OAI-SearchBot\nDisallow: /\n` };
    const at = (time: string) => `2026-12-01T${time}:00.000Z`;
    const read = async (hour: number, given: Answer) => {
      answer = given;
      await readAt(`2026-12-01T${String(hour).padStart(2, '0')}:00:00Z`);
    };
    const access = async () =>
      (await w.looks('hourly_robots_day'))[0]!.crawler_access as Record<string, unknown>;

    it('keeps when each crawler was first and last let in and shut out that day', async () => {
      await read(4, OPEN);
      expect((await access())['OAI-SearchBot']).toEqual({ allowed: [at('04:37'), at('04:37')] });
      await read(5, SHUT);
      await read(6, OPEN);
      await read(7, SHUT);
      await read(8, OPEN);
      expect(await access()).toMatchObject({
        'OAI-SearchBot': {
          blocked: [at('05:37'), at('07:37')],
          allowed: [at('04:37'), at('08:37')],
        },
        GPTBot: { allowed: [at('04:37'), at('08:37')] },
      });
    });

    it('keeps it through a read that failed, which says nothing of a crawler', async () => {
      await read(4, { status: 503 });
      expect(await access()).toBeNull();
      await read(5, SHUT);
      const had = await access();
      await read(6, { status: 503 });
      expect(await access()).toEqual(had);
    });

    it('is shown on the grid as blocked that day, with the newest read as the latest', async () => {
      const grid = async () => {
        const [row] = await w.looks('hourly_robots_day');
        const iso = (t: unknown) => new Date(t as string).toISOString();
        const { strip } = timelineView({
          events: [],
          looks: [
            {
              ...(row as unknown as TimelineLook),
              started_at: iso(row!.started_at),
              finished_at: iso(row!.finished_at),
            },
          ],
          deliveries: [],
          plan: 'agency',
          zone: 'UTC',
          now: iso(row!.finished_at),
        });
        const own = strip.find((s) => s.crawler === 'OAI-SearchBot')!;
        return [own.days.at(-1)!.access, own.latest!.access];
      };
      await read(4, OPEN);
      expect(await grid()).toEqual(['allowed', 'allowed']);
      await read(5, SHUT);
      expect(await grid()).toEqual(['blocked', 'blocked']);
      await read(6, OPEN);
      expect(await grid()).toEqual(['blocked', 'allowed']);
    });

    it('takes no call to the database more than a read that stores none', async () => {
      const calls = async (given: Answer) => {
        const log: Call[][] = [];
        answer = given;
        await readAt(new Date(clock + 3_600_000 - 37 * 60_000).toISOString(), {
          looks: supabaseLookStore(postgrestOver(w.db, { log })),
        });
        return log.length;
      };
      await read(4, OPEN);
      expect(await calls(OPEN)).toBe(await calls({ status: 503 }));
    });
  });

  it('asks nothing of a site while crawling is paused, over the ceiling, off, or on Free', async () => {
    const skip = async (over: Partial<RobotsDeps>) => readAt('2026-12-01T10:00:00Z', over);
    expect(await skip({ paused: () => true })).toEqual({ skip: 'crawl_paused' });
    expect(await skip({ global: async () => false })).toEqual({ skip: 'capacity' });
    expect(await skip({ on: async () => false })).toEqual({ skip: 'not_watched' });
    await w.tier('free');
    expect(await skip({})).toEqual({ skip: 'not_watched' });
    expect(asked).toBe(0);
    expect(await w.looks('hourly_robots_day')).toEqual([]);
  });

  it('asks each hour for every Pro and Agency site, and for no Free one', async () => {
    const sent: RobotsRequested[] = [];
    const due = (over: Partial<RobotsDeps> = {}) =>
      work({ send: async (e) => sent.push(...e), ...over }).robotsDue('2026-12-01T10:00:00.000Z');
    expect(await due()).toEqual({ sent: 1 });
    await w.tier('agency');
    expect(await due()).toEqual({ sent: 1 });
    expect(sent[0]).toEqual({
      id: `look-robots:${w.siteId}:2026-12-01T10:00:00.000Z`,
      name: 'look.robots.requested',
      data: { siteId: w.siteId, hour: '2026-12-01T10:00:00.000Z' },
    });
    await w.tier('free');
    expect(await due()).toEqual({ sent: 0 });
    expect(await due({ paused: () => true })).toEqual({ skip: 'crawl_paused' });
  });
});

describe('the manual look', () => {
  const OPEN = 'User-agent: *\nDisallow: /cart\n';
  const CLOSED = 'User-agent: *\nDisallow: /\n';
  let sent: unknown[];
  let answer: { status: number; body?: string } | Error;
  /** What was asked of the site and of Inngest, in order. */
  let order: string[];
  beforeEach(() => {
    sent = [];
    order = [];
    answer = { status: 200, body: OPEN };
  });
  const fetch = (async (url: string) => {
    order.push(new URL(url).pathname);
    if (answer instanceof Error) throw answer;
    return { body: '', ...answer };
  }) as unknown as typeof safeFetch;
  const start = (over: Partial<ManualLookDeps> = {}) =>
    startManualLook(
      {
        ...gate(),
        fetch,
        pages: supabaseWatchedPages(w.sb),
        send: async (e) => {
          order.push(e.name);
          sent.push(e);
        },
        ...over,
      },
      w.siteId,
    );
  /** The hourly read before the look, which the look compares with. */
  const hourly = async (body = OPEN, over: Partial<RobotsDeps> = {}) => {
    const now = answer;
    answer = { status: 200, body };
    const hour = new Date(Math.floor(clock / 3_600_000) * 3_600_000).toISOString();
    const deps = { ...gate(), fetch, send: async () => undefined, ...over };
    await robotsWork(deps).robotsRead(w.siteId, hour);
    answer = now;
    order = [];
  };
  const only = async () => {
    const looks = await w.looks('manual_look');
    expect(looks).toHaveLength(1);
    return looks[0]!;
  };

  describe('on a site with no watched page', () => {
    it('reads robots.txt, records its change under the look and settles the row', async () => {
      await hourly();
      const [day] = await w.looks('hourly_robots_day');
      answer = { status: 200, body: CLOSED };
      const out = await start();
      const look = await only();
      expect(out).toEqual({ started: true, lookId: look.id });
      expect(order).toEqual(['/robots.txt']);
      expect(look).toMatchObject({
        outcome: 'changed',
        reason: null,
        content_hash: null,
        body: null,
      });
      const changes = await w.changes();
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({
        source: null,
        look_id: look.id,
        subject: 'crawler_access',
        ua: null,
        where: 'robots.txt',
        evidence: { class: 'declared', pointer: '/robots.txt' },
        before: ['Disallow: /cart'],
        after: ['Disallow: /'],
      });
      await changesAreRecorded();
      // The hourly reads keep what they read.
      expect(await w.looks('hourly_robots_day')).toEqual([day]);
    });

    it('compares with the latest day the hourly reads read', async () => {
      await hourly(CLOSED);
      clock += 86_400_000;
      await hourly();
      await start();
      expect(await only()).toMatchObject({ outcome: 'unchanged', reason: null });
      expect((await w.changes()).map((c) => c.source)).toEqual(['hourly_robots_read']);
    });

    it('stores what robots.txt says to each crawler, changed or not, and none it did not read', async () => {
      const said = async () => {
        await start();
        const [look] = (await w.looks('manual_look')).slice(-1);
        clock += 60_000;
        return (look!.crawler_access as Record<string, unknown> | null)?.GPTBot;
      };
      const both = [new Date(clock).toISOString(), new Date(clock).toISOString()];
      expect(await said()).toEqual({ allowed: both });
      await hourly();
      answer = { status: 200, body: CLOSED };
      expect(await said()).toHaveProperty('blocked');
      answer = { status: 503 };
      expect(await said()).toBeUndefined();
    });

    it('ends unchanged with no hourly read to compare with', async () => {
      await start();
      expect(await only()).toMatchObject({ outcome: 'unchanged', reason: null });
      expect(await w.changes()).toEqual([]);
    });

    it.each<[string, typeof answer, string, string]>([
      ['a timeout', new Error('request timed out'), 'failed', 'timeout'],
      ['a 5xx', { status: 503 }, 'failed', 'http_503'],
      ['a refusal', { status: 403 }, 'refused', 'http_403'],
    ])('ends %s with its reason, and writes no change', async (_what, bad, outcome, reason) => {
      await hourly();
      answer = bad;
      expect(await start()).toMatchObject({ started: true });
      expect(await only()).toMatchObject({ outcome, reason });
      expect(await w.changes()).toEqual([]);
    });
  });

  describe('and the hourly read of the same robots.txt change (issue #657)', () => {
    const HOUR_MS = 3_600_000;
    const events = async () =>
      (await w.changes()).map((c) => [c.source, c.ua, c.before, c.after] as const);
    const shut = [['Disallow: /cart'], ['Disallow: /']] as const;
    const opened = [['Disallow: /'], ['Disallow: /cart']] as const;

    it('store one event on one UTC day, under the look that saw it first', async () => {
      await hourly();
      answer = { status: 200, body: CLOSED };
      await start();
      clock += HOUR_MS;
      await hourly(CLOSED);
      expect(await events()).toEqual([[null, null, ...shut]]);
      expect((await w.changes())[0]!.look_id).toBe((await only()).id);
      // Both looks saw robots.txt differ, and say so.
      expect(await w.looks('hourly_robots_day')).toMatchObject([{ outcome: 'changed' }]);
      await changesAreRecorded();
    });

    it('store the change and the change back on one UTC day', async () => {
      await hourly();
      answer = { status: 200, body: CLOSED };
      await start();
      clock += HOUR_MS;
      await hourly(CLOSED);
      clock += HOUR_MS;
      await hourly(OPEN);
      expect(await events()).toEqual([
        [null, null, ...shut],
        ['hourly_robots_read', null, ...opened],
      ]);
    });

    it('store the same transition again on the next UTC day', async () => {
      clock = Date.parse('2026-12-01T23:37:00.000Z');
      await hourly();
      answer = { status: 200, body: CLOSED };
      clock = Date.parse('2026-12-01T23:59:59.999Z');
      await start();
      clock = Date.parse('2026-12-02T00:00:00.000Z');
      await hourly(CLOSED);
      expect(await events()).toEqual([
        [null, null, ...shut],
        ['hourly_robots_read', null, ...shut],
      ]);
    });

    const later = () => void (clock += HOUR_MS);
    /** "Check now", with the site answering `body`. */
    const press = async (body: string, over: Partial<ManualLookDeps> = {}) => {
      answer = { status: 200, body };
      return start(over);
    };

    it('store a block, its undo and the block again on one UTC day, by hourly reads', async () => {
      await hourly();
      for (const body of [CLOSED, OPEN, CLOSED]) {
        later();
        await hourly(body);
      }
      expect((await events()).map(([, , before, after]) => [before, after])).toEqual([
        shut,
        opened,
        shut,
      ]);
      expect((await readEvents(w.sb, w.siteId, new Date(clock)))[0]!.after).toEqual(shut[1]);
      await changesAreRecorded();
    });

    it('store the same three when manual looks see each block first', async () => {
      await hourly();
      later();
      await press(CLOSED);
      later();
      await hourly(CLOSED);
      later();
      await hourly(OPEN);
      later();
      await press(CLOSED);
      later();
      await hourly(CLOSED);
      expect(await events()).toEqual([
        [null, null, ...shut],
        ['hourly_robots_read', null, ...opened],
        [null, null, ...shut],
      ]);
      await changesAreRecorded();
    });

    it('store a block again when an hourly read found the first one gone', async () => {
      await hourly();
      later();
      await press(CLOSED);
      later();
      await hourly(OPEN);
      later();
      await press(CLOSED);
      later();
      await hourly(CLOSED);
      expect(await events()).toEqual([
        [null, null, ...shut],
        [null, null, ...shut],
      ]);
    });

    it.each([
      ['a quiet day', []],
      ['a day that already changed', [CLOSED, OPEN]],
    ])('store one event when a read fails between them, on %s', async (_what, before) => {
      await hourly();
      for (const body of before) {
        later();
        await hourly(body);
      }
      const had = (await events()).length;
      later();
      await press(CLOSED);
      later();
      await hourly('<html>down for maintenance</html>');
      expect(await w.looks('hourly_robots_day')).toMatchObject([{ failed_count: 1 }]);
      later();
      await hourly(CLOSED);
      expect(await events()).toHaveLength(had + 1);
      expect((await events()).at(-1)).toEqual([null, null, ...shut]);
    });

    it('store the block after an undo once when its run dies before the read is counted', async () => {
      await hourly();
      for (const body of [CLOSED, OPEN]) {
        later();
        await hourly(body);
      }
      later();
      const dead = new Error('died');
      const dying = {
        ...supabaseLookStore(w.sb),
        countRobotsRead: async () => Promise.reject(dead),
      };
      await expect(hourly(CLOSED, { looks: dying })).rejects.toThrow(dead);
      clock += 60_000;
      await hourly(CLOSED);
      expect(await events()).toHaveLength(3);
    });

    describe('when both look at once', () => {
      /** `record` over a client that holds each insert until two looks have read the last event. */
      const together = () => {
        const wrote: boolean[] = [];
        let waiting = 0;
        let release: () => void;
        const both = new Promise<void>((resolve) => (release = resolve));
        const sb = postgrestOver(w.db, {
          before: async (request) => {
            if (!request.some(([method]) => method === 'insert')) return;
            if ((waiting += 1) === 2) release();
            await both;
          },
        });
        const record = async (e: LookEvent) => {
          const did = await recordEvent(sb, e);
          wrote.push(did);
          return did;
        };
        return { record, wrote };
      };

      it.each([
        ['the first event of all', []],
        ['the block after an undo', [CLOSED, OPEN]],
      ])('store %s once', async (_what, before) => {
        await hourly();
        for (const body of before) {
          later();
          await hourly(body);
        }
        const had = (await events()).length;
        expect(had).toBe(before.length);
        later();
        answer = { status: 200, body: CLOSED };
        const { record, wrote } = together();
        await Promise.all([start({ record }), hourly(CLOSED, { record })]);
        expect(wrote.sort()).toEqual([false, true]);
        expect(await events()).toHaveLength(had + 1);
        expect((await events()).at(-1)!.slice(2)).toEqual(shut);
      });
    });

    it('store one event for each of two crawlers', async () => {
      const two = `${OPEN}\nUser-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /\n`;
      await hourly();
      answer = { status: 200, body: two };
      await start();
      clock += HOUR_MS;
      await hourly(two);
      expect(await events()).toEqual([
        [null, 'ClaudeBot', ...shut],
        [null, 'GPTBot', ...shut],
      ]);
    });
  });

  describe('on a site with watched pages', () => {
    beforeEach(async () => void (await w.watch('/')));

    it('reads robots.txt, then asks for the pages, which settle the row', async () => {
      await hourly();
      await start();
      expect(order).toEqual(['/robots.txt', 'look.pages.requested']);
      const look = await only();
      expect(sent).toEqual([
        {
          id: `look-pages:${look.id}`,
          name: 'look.pages.requested',
          data: { siteId: w.siteId, lookId: look.id },
        },
      ]);
      expect(look).toMatchObject({ outcome: 'failed', reason: 'not_finished' });
      // What robots.txt said is there before the pages are, and does not end the look.
      expect(look.finished_at).toEqual(look.started_at);
      expect(look.crawler_access).toHaveProperty('GPTBot.allowed');
    });

    it('keeps a robots.txt change whatever its pages say', async () => {
      await hourly();
      answer = { status: 200, body: CLOSED };
      await start();
      expect(sent).toHaveLength(1);
      const look = await only();
      expect(look).toMatchObject({ outcome: 'changed', reason: null });
      expect((await w.changes())[0]).toMatchObject({ source: null, look_id: look.id });
      await supabaseLookStore(w.sb).settle(
        look.id as string,
        { outcome: 'unchanged' },
        new Date(clock).toISOString(),
      );
      expect(await only()).toMatchObject({ outcome: 'changed' });
    });

    it('asks for no pages when none is enabled', async () => {
      await w.rows(`update public.watched_pages set enabled = false`);
      await start();
      expect(order).toEqual(['/robots.txt']);
      expect(await only()).toMatchObject({ outcome: 'unchanged' });
    });

    it('gives the place back when the pages could not be asked for', async () => {
      const down = async () => {
        throw new Error('inngest down');
      };
      await expect(start({ send: down })).rejects.toThrow('inngest down');
      expect(await w.looks('manual_look')).toEqual([]);
    });

    it('keeps a look its events name when the pages could not be asked for', async () => {
      await hourly();
      answer = { status: 200, body: CLOSED };
      const down = async () => {
        throw new Error('inngest down');
      };
      await expect(start({ send: down })).rejects.toThrow('inngest down');
      const look = await only();
      expect(look).toMatchObject({ outcome: 'changed' });
      expect(await w.changes()).toMatchObject([{ look_id: look.id }]);
    });
  });

  it('stores six in 24 hours, refuses the seventh, and starts no full audit', async () => {
    const begun = clock;
    for (let n = 1; n <= MANUAL_LOOKS_PER_DAY; n++) {
      expect(await start(), `look ${n}`).toMatchObject({ started: true });
      clock += 60_000;
    }
    expect(await w.looks('manual_look')).toHaveLength(6);
    expect(await start()).toEqual({ started: false, why: 'daily_limit' });
    expect(await w.looks('manual_look')).toHaveLength(6);
    expect(await w.rows(`select id from public.checks`)).toEqual([]);
    // The refused one asked nothing of the site.
    expect(order).toEqual(Array.from({ length: 6 }, () => '/robots.txt'));
    // One more once the first is 24 hours old.
    clock = begun + 86_400_000 - 1;
    expect(await start()).toEqual({ started: false, why: 'daily_limit' });
    clock = begun + 86_400_000;
    expect(await start()).toMatchObject({ started: true });
  });

  it('lets no more than six through when presses race', async () => {
    const out = await Promise.all(Array.from({ length: 10 }, () => start()));
    expect(out.filter((o) => o.started).length).toBeLessThanOrEqual(6);
    expect((await w.looks('manual_look')).length).toBe(out.filter((o) => o.started).length);
  });

  it('refuses while off, paused or over the ceiling, and asks nothing of the site', async () => {
    const why = async (over: Partial<ManualLookDeps>) => (await start(over)) as { why?: string };
    expect(await why({ paused: () => true })).toEqual({ started: false, why: 'crawl_paused' });
    expect(await why({ on: async () => false })).toEqual({ started: false, why: 'not_watched' });
    expect(await why({ global: async () => false })).toEqual({ started: false, why: 'capacity' });
    expect(order).toEqual([]);
    expect(await w.looks('manual_look')).toEqual([]);
  });
});

describe("the watched pages' look", () => {
  let posted: BatchPost[];
  let poll: PollResult;
  let postError: Error | null;
  beforeEach(async () => {
    posted = [];
    postError = null;
    poll = { status: 'running', progress: null };
    await w.watch('/pricing');
  });
  const work = (over: Partial<PagesDeps> = {}) => {
    const worker = {
      postBatch: async (b: BatchPost) => {
        if (postError) throw postError;
        posted.push(b);
        return { batch_id: `${b.check_id}:0`, signals: false };
      },
      pollBatch: async () => poll,
    } as unknown as WorkerClient;
    return pagesWork({
      ...gate(),
      pages: supabaseWatchedPages(w.sb),
      worker: () => worker,
      nonce: () => 'n'.repeat(32),
      fetch: asksNothing,
      ...over,
    });
  };
  const test = (over: Partial<PageTest>): PageTest => ({
    identity_role: 'crawler',
    ua: 'GPTBot',
    page_url: `https://${HOST}/pricing`,
    verdict: 'allowed',
    raw_status: 200,
    word_count: 300,
    ...over,
  });
  const page = (over: { status?: number; words?: number; gptbot?: PageTest['verdict'] } = {}) => [
    test({
      identity_role: 'control',
      ua: null,
      raw_status: over.status ?? 200,
      word_count: over.words ?? 300,
    }),
    test({ verdict: over.gptbot ?? 'allowed' }),
  ];
  const manual = () => supabaseLookStore(w.sb).openManual(w.siteId, new Date(clock).toISOString());
  /** One manual look whose batch answers `tests`. */
  async function look(tests: PageTest[], lookId?: string) {
    clock += 60_000;
    const id = lookId ?? (await manual());
    const post = await work().pagesPost(w.siteId, id);
    if (!('batchId' in post)) throw new Error(`skipped: ${post.skip}`);
    // Fields the worker answers and the look does not read, new on each fetch.
    poll = {
      status: 'done',
      result: { kind: 'access', access_tests: tests, body_sha256: String(Math.random()) },
    };
    await work().pagesResult(w.siteId, id, post.batchId, false);
    return (await w.rows(`select * from public.looks where id = $1`, [id]))[0]!;
  }
  const state = async () => (await w.rows(`select * from public.watched_pages`))[0]!;

  it('posts the watched pages alone, as one access batch', async () => {
    await work().pagesPost(w.siteId, await manual());
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({
      kind: 'access',
      site_id: w.siteId,
      site_host: HOST,
      pages: [{ url: `https://${HOST}/pricing`, template_key: '/watched' }],
    });
  });

  it('writes no change for a page whose HTML differs only by a nonce or a timestamp', async () => {
    expect(await look(page())).toMatchObject({ outcome: 'unchanged', reason: null });
    expect(await look(page())).toMatchObject({ outcome: 'unchanged', reason: null });
    expect(await w.changes()).toEqual([]);
    expect(await state()).toMatchObject({
      last_status: 200,
      last_state: { status: 200, words: 300, crawlers: { GPTBot: 'allowed' } },
      last_changed_at: null,
    });
  });

  it.each([
    ['status', { status: 404 }, 'status 200 → 404', ['status 200'], ['status 404']],
    ['word count', { words: 120 }, 'words 300 → 120', ['words 300'], ['words 120']],
    [
      "crawler's outcome",
      { gptbot: 'blocked_by_ua_rule' as const },
      'GPTBot allowed → blocked',
      ['GPTBot allowed'],
      ['GPTBot blocked'],
    ],
    [
      'status and crawler',
      { status: 404, gptbot: 'blocked_by_ua_rule' as const },
      'status 200 → 404; GPTBot allowed → blocked',
      ['status 200', 'GPTBot allowed'],
      ['status 404', 'GPTBot blocked'],
    ],
  ])('writes one change through recordEvent when the %s differs', async (...given) => {
    const [, over, said, before, after] = given;
    await look(page());
    const row = await look(page(over));
    expect(row).toMatchObject({ outcome: 'changed', reason: null });
    const changes = await w.changes();
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      subject: 'page_state',
      where: '/pricing',
      look_id: row.id,
      source: null,
      evidence: { class: 'simulated', pointer: '/pricing' },
      before,
      after,
    });
    expect(changes[0]!.summary).toContain(said);
    await changesAreRecorded();
    // Compared with the new state from here on.
    expect(await look(page(over))).toMatchObject({ outcome: 'unchanged' });
    expect(await w.changes()).toHaveLength(1);
  });

  it.each([
    ['a 5xx', page({ status: 502 }), 'failed', 'http_502'],
    [
      'no answer',
      [test({ identity_role: 'control', ua: null, verdict: 'not_measured', raw_status: null })],
      'failed',
      'no_answer',
    ],
    [
      'a refusal of our requests',
      [
        test({
          identity_role: 'control',
          ua: null,
          verdict: 'edge_blocks_automation',
          raw_status: 403,
        }),
        test({ verdict: 'edge_blocks_automation', raw_status: 403 }),
      ],
      'refused',
      'http_403',
    ],
  ])(
    'stores %s with its reason, writes no change and keeps the state',
    async (_w, tests, outcome, reason) => {
      await look(page());
      const before = (await state()).last_state;
      expect(await look(tests)).toMatchObject({ outcome, reason });
      expect(await w.changes()).toEqual([]);
      expect((await state()).last_state).toEqual(before);
    },
  );

  it('settles a manual look that could not be posted or read, with the reason', async () => {
    const reasonOf = async (id: string) =>
      (await w.rows(`select outcome, reason from public.looks where id = $1`, [id]))[0];
    const busy = await manual();
    postError = new WorkerError('busy', 429, 'busy');
    expect(await work().pagesPost(w.siteId, busy)).toEqual({ skip: 'worker_busy' });
    expect(await reasonOf(busy)).toEqual({ outcome: 'failed', reason: 'worker_busy' });
    const slow = await manual();
    expect(await work().pagesResult(w.siteId, slow, 'b:0', false)).toEqual({ status: 'running' });
    expect(await reasonOf(slow)).toEqual({ outcome: 'failed', reason: 'not_finished' });
    expect(await work().pagesResult(w.siteId, slow, 'b:0', true)).toEqual({ status: 'failed' });
    expect(await reasonOf(slow)).toEqual({ outcome: 'failed', reason: 'timeout' });
  });

  it("adds a change to a daily look, and leaves the row's outcome to the crawler tests otherwise", async () => {
    const store = supabaseLookStore(w.sb);
    const at = new Date(clock).toISOString();
    const id = await store.openDaily(w.siteId, '2026-12-01', at);
    expect(await store.openDaily(w.siteId, '2026-12-01', at)).toBe(id);
    expect(await look(page(), id)).toMatchObject({ outcome: 'failed', reason: 'not_finished' });
    const row = await look(page({ status: 404 }), id);
    expect(row).toMatchObject({ outcome: 'changed', reason: null });
    expect((await w.changes())[0]).toMatchObject({ source: 'daily_look' });
    // The crawler tests end after it, and do not take the change back.
    await store.settle(id, { outcome: 'unchanged' }, at);
    expect(await w.looks('daily_look')).toMatchObject([{ outcome: 'changed' }]);
  });

  describe('and `looks.crawler_access` (issue #782)', () => {
    const at = () => new Date(clock).toISOString();
    const accessOf = async (kind: string) =>
      (await w.looks(kind)).map((l) => [l.outcome, l.crawler_access]);
    /** The day's look, whose crawler tests answer `tests`. */
    const daily = async (tests: PageTest[]) => {
      const looks = supabaseLookStore(w.sb);
      const lookId = await looks.openDaily(w.siteId, '2026-12-01', at());
      const batch = tests.map((t) => ({ ...t, template_key: '/' }));
      const worker = {
        pollBatch: async () => ({
          status: 'done',
          result: { kind: 'access', access_tests: batch },
        }),
      } as unknown as WorkerClient;
      const deps = {
        now: () => clock,
        worker: () => worker,
        store: { testsOf: async () => batch },
        looks: { on: async () => true, store: looks, record: gate().record },
      } as unknown as SentinelDeps;
      await sentinelWork(deps).result('full-1', 'b:0', { siteId: w.siteId, lookId, n: 1 });
      return lookId;
    };
    const MEASURED = { GPTBot: 'blocked', ClaudeBot: 'allowed' };
    const measured = () => [
      test({ verdict: 'blocked_by_ua_rule', raw_status: 403 }),
      test({ ua: 'ClaudeBot' }),
    ];

    it('holds a finished daily look’s classes, which the grid shows on that day', async () => {
      await daily(measured());
      expect(await accessOf('daily_look')).toEqual([['unchanged', MEASURED]]);
      const [row] = await w.looks('daily_look');
      const today = {
        ...(row as unknown as TimelineLook),
        started_at: at(),
        finished_at: at(),
      };
      const before = new Date(clock - 86_400_000).toISOString();
      const { strip } = timelineView({
        events: [],
        looks: [today, { ...today, started_at: before, finished_at: before, crawler_access: null }],
        deliveries: [],
        plan: 'agency',
        zone: 'UTC',
        now: at(),
      });
      expect(strip.map((s) => [s.crawler, s.days.at(-1), s.days.at(-2)!.access])).toEqual([
        ['ClaudeBot', { day: 'Tue 1 Dec', access: 'allowed' }, 'not_checked'],
        ['GPTBot', { day: 'Tue 1 Dec', access: 'blocked' }, 'not_checked'],
      ]);
    });

    it('holds what the last stored robots.txt declares when no page was read', async () => {
      const looks = supabaseLookStore(w.sb);
      const unread = [test({ verdict: 'not_measured', raw_status: 503 })];
      await daily(unread);
      expect(await accessOf('daily_look')).toEqual([['failed', null]]);
      const robots = (body: string) => ({ contentHash: 'a'.repeat(64), body });
      await looks.openRobotsDay(w.siteId, '2026-11-29', at(), robots(''));
      await looks.openRobotsDay(
        w.siteId,
        '2026-11-30',
        at(),
        robots('User-agent: GPTBot\nDisallow: /\n'),
      );
      await daily(unread);
      const [row] = await w.looks('daily_look');
      expect(row).toMatchObject({ outcome: 'failed', reason: 'http_503' });
      expect(row!.crawler_access).toMatchObject({ GPTBot: 'blocked', ClaudeBot: 'allowed' });
    });

    it('is not cleared by the watched pages of the same look, whatever they say', async () => {
      const id = await daily(measured());
      await look(page(), id);
      expect(await accessOf('daily_look')).toEqual([['unchanged', MEASURED]]);
      await look(page({ status: 404 }), id);
      expect(await accessOf('daily_look')).toEqual([['changed', MEASURED]]);
      await supabaseLookStore(w.sb).settle(id, { outcome: 'failed', reason: 'timeout' }, at());
      expect(await accessOf('daily_look')).toEqual([['changed', MEASURED]]);
    });

    it('is stored when the watched pages made the row `changed` first', async () => {
      const id = await supabaseLookStore(w.sb).openDaily(w.siteId, '2026-12-01', at());
      await look(page(), id);
      await look(page({ status: 404 }), id);
      expect(await accessOf('daily_look')).toEqual([['changed', null]]);
      await daily(measured());
      expect(await accessOf('daily_look')).toEqual([['changed', MEASURED]]);
    });

    it('holds a manual look’s worst class on its own row, and leaves the daily look’s', async () => {
      await w.watch('/shop');
      await daily(measured());
      const shop = { page_url: `https://${HOST}/shop` };
      const row = await look([
        ...page(),
        test({ ...shop, identity_role: 'control', ua: null }),
        test({ ...shop, verdict: 'challenged_ua' }),
      ]);
      expect(row).toMatchObject({ outcome: 'unchanged', crawler_access: { GPTBot: 'challenged' } });
      expect(await accessOf('daily_look')).toEqual([['unchanged', MEASURED]]);
    });

    it.each(['manual_look', 'deploy_look'] as const)(
      'on a %s is the worse of what robots.txt declared and what its pages met, `changed` or not',
      async (kind) => {
        const store = supabaseLookStore(w.sb);
        const shut: DeclaredReads = { blocked: [at(), at()] };
        const open: DeclaredReads = { allowed: [at(), at()] };
        for (const changed of [false, true]) {
          const id =
            kind === 'manual_look'
              ? await manual()
              : await writeDeployLook(store, {
                  siteId: w.siteId,
                  deployRef: null,
                  startedAt: at(),
                  finishedAt: at(),
                  result: { outcome: 'unchanged' },
                });
          if (changed) await store.settle(id, { outcome: 'changed' }, at());
          await store.storeAccess(id, { GPTBot: open, ClaudeBot: shut, Bingbot: open });
          const row = await look(measured(), id);
          expect(row.outcome).toBe(changed ? 'changed' : 'unchanged');
          expect(row.crawler_access).toEqual({ GPTBot: 'blocked', ClaudeBot: shut, Bingbot: open });
        }
      },
    );

    it('stays null on a manual look that read no page', async () => {
      expect(await look(page({ status: 502 }))).toMatchObject({
        outcome: 'failed',
        crawler_access: null,
      });
    });
  });
});

describe("the watched pages' look and an address's other spelling (issue #808)", () => {
  type Served = number | { to: string };
  /** What the site answers at each path; 404 where it is not named. */
  let site: Record<string, Served>;
  /** The addresses the app itself asked. */
  let asked: string[];
  let posted: BatchPost[];
  let agents: unknown[];
  let log: Call[][];
  /** Runs before the worker answers a batch. */
  let post: (batch: number) => void;
  beforeEach(() => {
    site = {};
    asked = [];
    posted = [];
    agents = [];
    log = [];
    post = () => undefined;
  });
  const at = (path: string) => `https://${HOST}${path}`;
  const fetch = (async (url: string, opts: { headers: Record<string, string> }) => {
    asked.push(url);
    agents.push(opts.headers['user-agent']);
    const { pathname, search } = new URL(url);
    const served = site[pathname + search] ?? 404;
    return typeof served === 'number'
      ? { status: served, body: '', headers: {}, finalUrl: url }
      : { status: 301, body: '', headers: { location: served.to }, finalUrl: url };
  }) as unknown as typeof safeFetch;
  /** What the worker answers for a page posted: its control, and GPTBot where the control is served. */
  const testsOf = (url: string) => {
    const { pathname, search, origin } = new URL(url);
    const status = site[pathname + search] ?? 404;
    const page_url = `${origin}${pathname.replace(/\/$/, '')}${search}`;
    const row = { page_url, raw_status: status, word_count: status === 200 ? 300 : null };
    const served = status === 200;
    return [
      { ...row, identity_role: 'control', ua: null, verdict: served ? 'allowed' : 'not_measured' },
      {
        ...row,
        identity_role: 'crawler',
        ua: 'GPTBot',
        verdict: served ? 'allowed' : 'not_measured',
      },
    ];
  };
  const worker = {
    postBatch: async (b: BatchPost) => {
      post(b.batch);
      posted.push(b);
      return { batch_id: `${b.check_id}:${b.batch}`, signals: false };
    },
    pollBatch: async (id: string): Promise<PollResult> => {
      const b = posted.find((p) => `${p.check_id}:${p.batch}` === id)!;
      const pages = 'pages' in b ? b.pages : [];
      return {
        status: 'done',
        result: { kind: 'access', access_tests: pages.flatMap((p) => testsOf(p.url)) },
      } as PollResult;
    },
  } as unknown as WorkerClient;
  const steps = () => {
    const sb = postgrestOver(w.db, { log });
    return pagesWork({
      ...gate(),
      sites: supabaseSentinelStore(sb),
      looks: supabaseLookStore(sb),
      pages: supabaseWatchedPages(sb),
      worker: () => worker,
      nonce: () => 'n'.repeat(32),
      fetch,
    });
  };
  /** One manual look through the job's own function; `twice` runs each of its steps again. */
  async function look(twice = false) {
    clock += 60_000;
    const lookId = await supabaseLookStore(w.sb).openManual(
      w.siteId,
      new Date(clock).toISOString(),
    );
    log = [];
    const ids: string[] = [];
    const fn = createPagesLookFn(steps()) as unknown as { fn(ctx: unknown): Promise<unknown> };
    await fn.fn({
      event: { data: { siteId: w.siteId, lookId } },
      step: {
        run: async (id: string, body: () => Promise<unknown>) => {
          ids.push(id);
          if (twice) await body();
          return body();
        },
        sleep: async () => undefined,
      },
    });
    const [row] = await w.rows(`select * from public.looks where id = $1`, [lookId]);
    return { ids, row: row! };
  }
  const page = async () => (await w.rows(`select * from public.watched_pages order by path`))[0]!;
  const never = async () => {
    const { last_state, ...row } = await page();
    const pages = [{ ...row, last_state }] as unknown as WatchedPageRow[];
    return (await neverAnswered(w.sb, w.siteId, pages)).size > 0;
  };
  /** A full audit that was answered at `final` for the page stored as `url`. */
  async function audit(url: string, final: string, status = 200) {
    await prepareMeasurement(w.db);
    const checkId = randomUUID();
    await insertRow(w.db, 'checks', ROWS.checks(checkId, w.siteId));
    await insertRow(w.db, 'page_results', {
      ...ROWS.page_results(checkId, at(url)),
      final_url: at(final),
      status_code: status,
    });
  }
  const NEW = {
    url: at('/about/'),
    path: '/about',
    last_status: 200,
    last_state: { status: 200, words: 300, crawlers: { GPTBot: 'allowed' } },
    last_changed_at: null,
  };

  it('moves a page to the spelling the site serves, with its real state and its crawlers', async () => {
    site = { '/about/': 200 };
    await w.watch('/about');
    const { ids, row } = await look();
    expect(ids).toEqual(['post', 'result-1', 'spellings', 'post-again', 'finish-1']);
    expect(asked).toEqual([at('/about/')]);
    expect(agents).toEqual([
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    ]);
    expect(posted.map((b) => [b.batch, 'pages' in b && b.pages.map((p) => p.url)])).toEqual([
      [0, [at('/about')]],
      [1, [at('/about/')]],
    ]);
    expect(await page()).toMatchObject(NEW);
    expect(row).toMatchObject({ outcome: 'unchanged', crawler_access: { GPTBot: 'allowed' } });
    expect(await w.changes()).toEqual([]);

    // Read there from then on, with nothing more to ask.
    expect((await look()).ids).toEqual(['post', 'result-1']);
    expect(asked).toHaveLength(1);
  });

  it('also takes a slash away, and keeps the query', async () => {
    site = { '/a?b=1': 200 };
    await w.watch('/a/?b=1');
    await look();
    expect(asked).toEqual([at('/a?b=1')]);
    expect(await page()).toMatchObject({ url: at('/a?b=1'), last_status: 200 });
  });

  it('repairs a page stored and read as 404 before, and records no change for it', async () => {
    const id = await w.watch('/about');
    const gone = { status: 404, words: null, crawlers: {} };
    await supabaseWatchedPages(w.sb).save(id, gone, '2026-12-01T09:00:00.000Z', false);
    // The audit was answered at the other spelling, which says nothing for this one.
    await audit('/about', '/about/');
    site = { '/about/': 200 };
    expect(await never()).toBe(true);
    await look();
    expect(await page()).toMatchObject(NEW);
    expect(await w.changes()).toEqual([]);
    expect(await never()).toBe(false);
  });

  it('ends the same when each step runs twice', async () => {
    site = { '/about/': 200 };
    await w.watch('/about');
    await w.watch('/nowhere');
    const { row } = await look(true);
    expect(await page()).toMatchObject(NEW);
    expect(row).toMatchObject({ outcome: 'unchanged' });
    expect(await w.changes()).toEqual([]);
  });

  it('keeps an address that exists nowhere, as 404 with the warning, and asks once a look', async () => {
    await w.watch('/nowhere');
    const { ids, row } = await look();
    expect(ids).toEqual(['post', 'result-1', 'spellings', 'finish-1']);
    expect(asked).toEqual([at('/nowhere/')]);
    expect(await page()).toMatchObject({ url: at('/nowhere'), last_status: 404 });
    expect(row).toMatchObject({ outcome: 'unchanged', reason: null });
    expect(await never()).toBe(true);
  });

  it('asks no other spelling for the root', async () => {
    await w.watch('/');
    expect((await look()).ids).toEqual(['post', 'result-1']);
    expect(asked).toEqual([]);
  });

  it('takes a page that worked and now answers 404 as a change, on that read and every later one', async () => {
    site = { '/about': 200 };
    await w.watch('/about');
    await look();
    site = { '/about/': 200 };
    const { ids, row } = await look();
    expect(ids).toEqual(['post', 'result-1']);
    expect(row).toMatchObject({ outcome: 'changed' });
    expect(await w.changes()).toMatchObject([
      { subject: 'page_state', before: ['status 200'], after: ['status 404'] },
    ]);
    for (let n = 0; n < 2; n += 1) expect((await look()).ids).toEqual(['post', 'result-1']);
    expect(asked).toEqual([]);
    expect(await page()).toMatchObject({ url: at('/about'), last_status: 404 });
    expect(await never()).toBe(false);
    await changesAreRecorded();
  });

  it('asks nothing where a full audit was answered at the very address', async () => {
    await audit('/about', '/about');
    site = { '/about/': 200 };
    await w.watch('/about');
    expect((await look()).ids).toEqual(['post', 'result-1']);
    expect(await page()).toMatchObject({ url: at('/about'), last_status: 404 });
  });

  it.each<[string, Record<string, Served>, string[]]>([
    ['a redirect loop', { '/about/': { to: '/x' }, '/x': { to: '/about/' } }, ['/about/', '/x']],
    ['a redirect back to the 404', { '/about/': { to: '/about' } }, ['/about/', '/about']],
    ['another host', { '/about/': { to: 'https://other.example/about/' } }, ['/about/']],
    ['a subdomain', { '/about/': { to: `https://www.${HOST}/about/` } }, ['/about/']],
    ['a 5xx', { '/about/': 503 }, ['/about/']],
  ])('keeps the typed address on %s', async (_what, served, requests) => {
    site = served;
    await w.watch('/about');
    await look();
    expect(asked).toEqual(requests.map(at));
    expect(posted).toHaveLength(1);
    expect(await page()).toMatchObject({ url: at('/about'), last_status: 404 });
  });

  it('takes a spelling that redirects to a page of the host', async () => {
    site = { '/about/': { to: '/company' }, '/company': 200 };
    await w.watch('/about');
    await look();
    expect(asked).toEqual([at('/about/'), at('/company')]);
  });

  it('stores what the spelling answered when the worker does not take the second batch', async () => {
    site = { '/about/': 200 };
    await w.watch('/about');
    post = (batch) => {
      if (batch === 1) throw new WorkerError('busy', 429, 'busy');
    };
    const { row } = await look();
    expect(await page()).toMatchObject({
      url: at('/about/'),
      last_state: { status: 200, words: null, crawlers: {} },
    });
    expect(row).toMatchObject({ outcome: 'unchanged' });
  });

  it('keeps every step’s output under the job’s limit with 25 pages to ask', async () => {
    for (let i = 0; i < 25; i += 1) {
      await w.watch(`/page-${i}`);
      site[`/page-${i}/`] = 200;
    }
    await look();
    expect(
      await w.rows(`select id from public.watched_pages where last_status = 200`),
    ).toHaveLength(25);
  });

  it('reads the database no more than before unless an address may be wrong', async () => {
    await audit('/other', '/other');
    const calls = () => log.map((c) => String(c[0]![1]));
    /** The calls of a look at a page never read before, beside those of a page that answers. */
    const added = async (served: Record<string, Served>, usual: readonly string[]) => {
      site = served;
      await w.rows(
        `update public.watched_pages set url = $1, last_state = null, last_status = null`,
        [at('/about')],
      );
      await look();
      const left = calls();
      for (const c of usual) left.splice(left.indexOf(c), 1);
      return left.sort();
    };
    site = { '/about': 200 };
    await w.watch('/about');
    await look();
    const usual = calls();
    expect(usual).toHaveLength(10);
    expect(usual.filter((c) => /changes|checks|page_results/.test(c))).toEqual([]);
    const evidence = ['accounts', 'changes', 'checks', 'page_results', 'sites', 'watched_pages'];
    expect(await added({}, usual)).toEqual(evidence);
    // And the second batch's: the site, the pages twice more, and the page's own new row.
    expect(await added({ '/about/': 200 }, usual)).toEqual(
      [...evidence, 'accounts', 'sites', 'watched_pages', 'watched_pages', 'watched_pages'].sort(),
    );
  });
});

describe('making the deploy look (issue #763)', () => {
  const OPEN = 'User-agent: *\nDisallow: /cart\n';
  const CLOSED = 'User-agent: *\nDisallow: /\n';
  const AT = '2026-12-01T10:36:00.000Z';
  let robots: { status: number; body?: string };
  let asked: number;
  let sent: unknown[];
  beforeEach(() => {
    robots = { status: 200, body: OPEN };
    asked = 0;
    sent = [];
  });
  const fetch = (async () => {
    asked += 1;
    return { body: '', ...robots };
  }) as unknown as typeof safeFetch;
  const make = (ref: string | null = 'dpl_1', at = AT, over: Partial<DeployLookDeps> = {}) =>
    makeDeployLook(
      {
        ...gate(),
        fetch,
        pages: supabaseWatchedPages(w.sb),
        send: async (e) => void sent.push(e),
        ...over,
      },
      w.siteId,
      ref,
      at,
    );
  const hourly = () =>
    robotsWork({ ...gate(), fetch, send: async () => undefined }).robotsRead(
      w.siteId,
      '2026-12-01T10:00:00.000Z',
    );

  it('reads robots.txt into one row, and records its change as the deploy look’s', async () => {
    await hourly();
    robots = { status: 200, body: CLOSED };
    const out = await make();
    const looks = await w.looks('deploy_look');
    expect(looks).toMatchObject([{ deploy_ref: 'dpl_1', outcome: 'changed', reason: null }]);
    expect(out).toEqual({ lookId: looks[0]!.id });
    expect(await w.changes()).toMatchObject([{ source: 'deploy_look', look_id: looks[0]!.id }]);
    await changesAreRecorded();
    expect(await w.rows(`select id from public.checks`)).toEqual([]);
  });

  it('ends unchanged, or with the reason robots.txt was not read', async () => {
    await make();
    robots = { status: 503 };
    await make(null, '2026-12-01T10:37:00.000Z');
    expect(await w.looks('deploy_look')).toMatchObject([
      { outcome: 'unchanged', reason: null },
      { deploy_ref: null, outcome: 'failed', reason: 'http_503' },
    ]);
  });

  it('asks for the watched pages, which settle the row and record under it', async () => {
    const page = await w.watch('/pricing');
    const state = { status: 200, words: 300, crawlers: {} };
    await supabaseWatchedPages(w.sb).save(page, state, AT, false);
    const { lookId } = (await make()) as { lookId: string };
    expect(sent).toEqual([
      {
        id: `look-pages:${lookId}`,
        name: 'look.pages.requested',
        data: { siteId: w.siteId, lookId },
      },
    ]);
    expect(await w.looks('deploy_look')).toMatchObject([{ reason: 'not_finished' }]);
    let raw_status = 200;
    const worker = {
      pollBatch: async () => ({
        status: 'done',
        result: {
          kind: 'access',
          access_tests: [
            {
              identity_role: 'control',
              ua: null,
              page_url: `https://${HOST}/pricing`,
              verdict: 'allowed',
              raw_status,
              word_count: 300,
            },
          ],
        },
      }),
    } as unknown as WorkerClient;
    const read = () =>
      pagesWork({
        ...gate(),
        pages: supabaseWatchedPages(w.sb),
        worker: () => worker,
        nonce: () => 'n'.repeat(32),
        fetch: asksNothing,
      }).pagesResult(w.siteId, lookId, 'b:0', true);
    await read();
    expect(await w.looks('deploy_look')).toMatchObject([{ outcome: 'unchanged', reason: null }]);
    raw_status = 404;
    await read();
    expect(await w.looks('deploy_look')).toMatchObject([{ outcome: 'changed' }]);
    expect(await w.changes()).toMatchObject([{ source: 'deploy_look', look_id: lookId }]);
  });

  it('goes on with its own row when the step is tried again', async () => {
    await w.watch('/');
    const down = async () => {
      throw new Error('inngest down');
    };
    await expect(make('dpl_1', AT, { send: down })).rejects.toThrow('inngest down');
    const [row] = await w.looks('deploy_look');
    expect(await make()).toEqual({ lookId: row!.id });
    expect(await w.looks('deploy_look')).toHaveLength(1);
  });

  it('looks once at a deploy another event named within ten minutes, and again after', async () => {
    await make('dpl_1');
    await make('dpl_2', '2026-12-01T10:36:30.000Z');
    expect(await make('dpl_1', '2026-12-01T10:46:00.000Z')).toEqual({ skip: 'already_looked' });
    expect(await w.looks('deploy_look')).toHaveLength(2);
    expect(await make('dpl_1', '2026-12-01T10:46:00.001Z')).toMatchObject({
      lookId: expect.any(String),
    });
  });

  it('makes none while off, paused, over the ceiling, or for a site no longer watched', async () => {
    expect(await make('d', AT, { paused: () => true })).toEqual({ skip: 'crawl_paused' });
    expect(await make('d', AT, { on: async () => false })).toEqual({ skip: 'not_watched' });
    expect(await make('d', AT, { global: async () => false })).toEqual({ skip: 'capacity' });
    await w.tier('free');
    expect(await make()).toEqual({ skip: 'not_watched' });
    await w.tier('pro');
    await w.rows(`update public.sites set removed_at = now() where id = $1`, [w.siteId]);
    expect(await make()).toEqual({ skip: 'not_watched' });
    expect(asked).toBe(0);
    expect(await w.looks('deploy_look')).toEqual([]);
  });

  it('is on for an account only where both switches are', async () => {
    const on = (env: Record<string, string>) => deployLookDeps(env, w.sb).on(w.accountId);
    const preview = {
      V2_MONITORING_ENGINE: 'preview',
      V2_WEBHOOKS_AND_DEPLOY_HOOKS: 'preview',
    };
    expect(await on({ V2_MONITORING_ENGINE: '1' })).toBe(false);
    expect(await on({ V2_WEBHOOKS_AND_DEPLOY_HOOKS: '1' })).toBe(false);
    expect(await on({ V2_MONITORING_ENGINE: '1', V2_WEBHOOKS_AND_DEPLOY_HOOKS: '1' })).toBe(true);
    expect(await on(preview)).toBe(false);
    expect(await on({ ...preview, V2_SPRINT_PREVIEW_USERS: 'owner@example.test' })).toBe(false);
    expect(await on({ ...preview, V2_SPRINT_PREVIEW_USERS: w.userId })).toBe(true);
  });
});

describe('the deploy look', () => {
  it('stores one finished look, with its reason only when it failed', async () => {
    const store = supabaseLookStore(w.sb);
    const look = {
      siteId: w.siteId,
      deployRef: 'dpl_1',
      startedAt: '2026-12-01T10:00:00.000Z',
      finishedAt: '2026-12-01T10:01:00.000Z',
    };
    await writeDeployLook(store, { ...look, result: { outcome: 'unchanged' } });
    await writeDeployLook(store, { ...look, result: { outcome: 'failed', reason: 'timeout' } });
    expect(await w.looks('deploy_look')).toMatchObject([
      { deploy_ref: 'dpl_1', day: '2026-12-01', outcome: 'unchanged', reason: null },
      { outcome: 'failed', reason: 'timeout' },
    ]);
    await expect(
      writeDeployLook(store, { ...look, result: { outcome: 'failed', reason: 'Timed out!' } }),
    ).rejects.toThrow('not a reason');
  });

  it('reads looks in the order they were stored when their start and storage times are equal', async () => {
    const insert = (id: string, outcome: string) =>
      w.rows(
        `insert into public.looks (id, site_id, kind, day, started_at, finished_at, outcome, deploy_ref, created_at)
         values ($1, $2, 'deploy_look', '2026-12-01', '2026-12-01T10:00:00Z',
                 '2026-12-01T10:01:00Z', $3, 'dpl_1', '2026-12-01T10:01:00Z')`,
        [id, w.siteId, outcome],
      );
    const first = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const second = '00000000-0000-4000-8000-000000000001';
    await insert(first, 'unchanged');
    await insert(second, 'changed');
    expect((await w.looks('deploy_look')).map((l) => l.id)).toEqual([first, second]);
    await w.rows(`update public.looks set outcome = 'changed' where id = $1`, [first]);
    expect(await w.looks('deploy_look')).toMatchObject([
      { id: first, outcome: 'changed' },
      { id: second, outcome: 'changed' },
    ]);
  });
});

describe('engineOn', () => {
  it('is on for everyone at 1, and in preview for accounts of the named users only', async () => {
    const on = (env: Record<string, string>) => engineOn(env, w.sb, w.accountId);
    expect(await on({})).toBe(false);
    expect(await on({ V2_MONITORING_ENGINE: '1' })).toBe(true);
    expect(await on({ V2_MONITORING_ENGINE: 'preview' })).toBe(false);
    const preview = (users: string) =>
      on({ V2_MONITORING_ENGINE: 'preview', V2_SPRINT_PREVIEW_USERS: users });
    expect(await preview('00000000-0000-4000-8000-000000000001')).toBe(false);
    expect(await preview(`00000000-0000-4000-8000-000000000001, ${w.userId}`)).toBe(true);
    await w.rows(`update public.seats set status = 'removed', removed_at = now()`);
    expect(await preview(w.userId)).toBe(false);
  });
});
