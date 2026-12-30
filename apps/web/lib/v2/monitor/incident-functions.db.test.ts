/**
 * Issue #678: the engine's work over the shipped stores, against a PostgREST stand-in over PGlite with the
 * incident tables. The looks are the real ones. The site is a local answer, the worker and Inngest are
 * fakes, and no request leaves this process.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { safeFetch } from '@crawlmouse/engine/v2/pipeline';
import type { Verdict } from '@crawlmouse/types/v2';
import type { Call } from '../../../__tests__/helpers/postgrest-pglite';
import type { BatchPost, PollResult, WorkerClient } from '../../worker-client/types';
import { WorkerError } from '../../worker-client/types';
import { recordEvent } from '../record/record-event';
import { FIVE_PARTS, howSeen } from './five-parts';
import { readCauseKey } from './incident-engine';
import {
  incidentDeps,
  incidentWork,
  NO_DELIVERY,
  type ConfirmRequested,
  type IncidentDeps,
} from './incident-functions';
import { incidentStore } from './incidents-store';
import { supabaseLookStore } from './look-store';
import { engineOn, pagesDeps, robotsDeps } from './look-wiring';
import { startManualLook } from './manual-look';
import { robotsWork } from './robots-functions';
import { supabaseSentinelStore } from './sentinel-store';
import { incidentsWorld, type IncidentsWorld } from './test-support/incidents-world';
import { HOST } from './test-support/looks-world';
import { supabaseWatchedPages, type PageTest } from './watched-pages-look';

const ON = { V2_MONITORING_ENGINE: '1', V2_INCIDENT_ALERTS: '1' };
const OPEN = 'User-agent: *\nDisallow: /cart\n';
const shutTo = (ua: string) => `${OPEN}\nUser-agent: ${ua}\nDisallow: /\n`;

let w: IncidentsWorld;
let clock: number;
let env: Record<string, string | undefined>;
let sent: ConfirmRequested[];
/** What the site answers for robots.txt, and each address asked for. */
let site: { status: number; body?: string } | Error;
let asked: string[];
let posted: BatchPost[];
let poll: PollResult;
let postError: Error | null;

beforeAll(async () => {
  w = await incidentsWorld();
}, 120_000);
beforeEach(async () => {
  await w.reset();
  await w.rows(`delete from public.looks`);
  await w.rows(`delete from public.watched_pages`);
  clock = Date.parse('2026-12-01T10:37:00.000Z');
  env = { ...ON };
  sent = [];
  site = { status: 200, body: OPEN };
  asked = [];
  posted = [];
  poll = { status: 'running', progress: null };
  postError = null;
});
afterAll(async () => {
  await w?.db.close();
});

const fetch = (async (url: string) => {
  asked.push(url);
  if (site instanceof Error) throw site;
  return { body: '', ...site };
}) as unknown as typeof safeFetch;
const worker = {
  postBatch: async (b: BatchPost) => {
    if (postError) throw postError;
    posted.push(b);
    return { batch_id: `${b.check_id}:0`, signals: false };
  },
  pollBatch: async () => poll,
} as unknown as WorkerClient;

const deps = (over: Partial<IncidentDeps> = {}, sb = w.sb): IncidentDeps => ({
  ...incidentDeps(env, sb, { engineOn, robotsDeps, pagesDeps }),
  paused: () => false,
  now: () => clock,
  fetch,
  global: async () => true,
  worker: () => worker,
  nonce: () => 'n'.repeat(32),
  // As Inngest does, an event id already taken is dropped.
  send: async (e) => {
    if (!sent.some((had) => had.id === e.id)) sent.push(e);
  },
  ...over,
});
const work = (over: Partial<IncidentDeps> = {}) => incidentWork(deps(over));
const store = (accountId = w.accountId) => incidentStore({ env: ON, engineOn }, w.sb, accountId);
const incidents = async () => (await store().incidents({ siteIds: [w.siteId] })).incidents;

const lookDeps = () => ({
  on: async () => true,
  paused: () => false,
  now: () => clock,
  sites: supabaseSentinelStore(w.sb),
  looks: supabaseLookStore(w.sb),
  global: async () => true,
  record: (e: Parameters<typeof recordEvent>[1]) => recordEvent(w.sb, e),
  fetch,
  send: async () => undefined,
});

/** The hourly read at an hour of 1 December, then the engine over it. */
async function hourly(hour: number, evaluate = work()) {
  clock = Date.parse(`2026-12-01T${String(hour).padStart(2, '0')}:37:00.000Z`);
  const start = new Date(clock - 37 * 60_000).toISOString();
  const read = await robotsWork(lookDeps()).robotsRead(w.siteId, start);
  if ('skip' in read) throw new Error(read.skip);
  const lookId = (await w.looks('hourly_robots_day'))[0]!.id as string;
  const trigger = { siteId: w.siteId, lookId, outcome: read.outcome as 'changed' };
  return { trigger, answer: await evaluate.evaluate(trigger) };
}
/** Moves the clock to when an event is due, and takes its confirm read. */
async function confirm(event = sent.at(-1)!, over: Partial<IncidentDeps> = {}) {
  clock = event.ts;
  return work(over).confirm(event.data);
}

/** A manual look of the watched pages that ended, with one change per page. */
async function pagesLook(moves: { path: string; before: string[]; after: string[] }[]) {
  const at = new Date(clock).toISOString();
  const looks = supabaseLookStore(w.sb);
  const lookId = await looks.openManual(w.siteId, at);
  for (const m of moves) {
    await recordEvent(w.sb, {
      siteId: w.siteId,
      lookId,
      source: null,
      detectedAt: at,
      subject: 'page_state',
      summary: `${m.path} changed`,
      where: m.path,
      pagesAffected: 1,
      ua: null,
      cause: null,
      before: m.before,
      after: m.after,
    });
  }
  await looks.settle(lookId, { outcome: moves.length > 0 ? 'changed' : 'unchanged' }, at);
  return { siteId: w.siteId, lookId };
}
const savePage = (id: string, words: number, crawlers: Record<string, 'allowed' | 'blocked'>) =>
  supabaseWatchedPages(w.sb).save(
    id,
    { status: 200, words, crawlers },
    new Date(clock).toISOString(),
    true,
  );
const test = (over: Partial<PageTest>): PageTest => ({
  identity_role: 'crawler',
  ua: 'OAI-SearchBot',
  page_url: `https://${HOST}/pricing`,
  verdict: 'allowed',
  raw_status: 200,
  word_count: 300,
  ...over,
});
const control = (over: Partial<PageTest> = {}) =>
  test({ identity_role: 'control', ua: null, ...over });
const done = (...access_tests: PageTest[]): PollResult => ({
  status: 'done',
  result: { kind: 'access', access_tests },
});

describe('an urgent change in robots.txt', () => {
  beforeEach(async () => {
    await hourly(10);
    site = { status: 200, body: shutTo('Googlebot') };
  });

  it('schedules one confirm read, two minutes later, and stores nothing yet', async () => {
    const { trigger, answer } = await hourly(11);
    expect(answer).toEqual({ opened: 0, confirming: 1, recovered: 0 });
    expect(sent).toHaveLength(1);
    const [{ name, ts, data }] = sent as [ConfirmRequested];
    expect(name).toBe('incident.confirm.requested');
    expect(new Date(ts).toISOString()).toBe('2026-12-01T11:39:00.000Z');
    expect(data).toMatchObject({
      accountId: w.accountId,
      siteId: w.siteId,
      lookId: trigger.lookId,
      sighting: { seen_at: '2026-12-01T11:37:00.000Z', cause: { level: 'urgent' } },
      condition: { kind: 'blocked', via: 'robots', uas: ['Googlebot'], paths: ['/'] },
    });
    expect(await incidents()).toEqual([]);
    // The step again is the same event.
    await work().evaluate(trigger);
    expect(sent).toHaveLength(1);
  });

  it('opens one urgent incident at the confirm time when the read agrees', async () => {
    const { trigger } = await hourly(11);
    expect(await confirm()).toEqual({ outcome: 'opened' });
    const [i, ...more] = await incidents();
    expect(more).toEqual([]);
    expect(i).toMatchObject({ level: 'urgent', opened_at: '2026-12-01T11:39:00.000Z' });
    const [row] = await w.rows(`select five_part from public.incidents`);
    expect(Object.keys(row!.five_part as object).sort()).toEqual([...FIVE_PARTS].sort());
    // Both events again, and the evaluation again.
    expect(await confirm(sent[0])).toEqual({ outcome: 'still_open' });
    expect(await work().evaluate(trigger)).toEqual({ opened: 0, confirming: 0, recovered: 0 });
    expect(await incidents()).toHaveLength(1);
  });

  it('opens nothing when the read disagrees', async () => {
    await hourly(11);
    site = { status: 200, body: OPEN };
    expect(await confirm()).toEqual({ outcome: 'not_confirmed' });
    expect(await incidents()).toEqual([]);
  });

  it.each<[string, typeof site, string]>([
    ['times out', new Error('Request timed out after 10000ms'), 'timeout'],
    ['answers 5xx', { status: 503 }, 'http_503'],
    ['gets no response', new Error('socket hang up'), 'request_failed'],
    ['is refused', { status: 403 }, 'http_403'],
  ])('stores a failed look and opens nothing when the read %s', async (_what, bad, reason) => {
    const { trigger } = await hourly(11);
    const good = site;
    const [before] = await w.looks('hourly_robots_day');
    site = bad;
    expect(await confirm()).toEqual({ outcome: 'failed_look', reason });
    expect(await incidents()).toEqual([]);
    expect(sent).toHaveLength(1);
    const [after] = await w.looks('hourly_robots_day');
    expect(after).toEqual({ ...before, read_count: 3, failed_count: 1 });
    // A look with no result of its own keeps the reason.
    await w.rows(`update public.looks set outcome = 'failed', reason = 'not_finished'`);
    await confirm();
    expect((await w.looks('hourly_robots_day'))[0]).toMatchObject({
      id: trigger.lookId,
      outcome: 'failed',
      reason,
    });
    // The next look decides: still blocked, so it is read again.
    site = good;
    await w.rows(`update public.looks set outcome = 'changed', reason = null`);
    expect((await hourly(12)).answer).toMatchObject({ confirming: 1 });
    expect(sent.map((e) => new Date(e.ts).toISOString())).toEqual([
      '2026-12-01T11:39:00.000Z',
      '2026-12-01T12:39:00.000Z',
    ]);
    expect(await confirm()).toEqual({ outcome: 'opened' });
  });

  it('is not read again by a later look that failed', async () => {
    await hourly(11);
    site = { status: 503 };
    expect((await hourly(12)).answer).toEqual({ skip: 'failed_look' });
    expect(sent).toHaveLength(1);
  });

  it('recovers on a successful read without the rule, and not on a failed one', async () => {
    await hourly(11);
    await confirm();
    site = { status: 503 };
    expect((await hourly(12)).answer).toEqual({ skip: 'failed_look' });
    expect(await incidents()).toMatchObject([{ closed_at: null }]);
    site = { status: 200, body: OPEN };
    const { trigger, answer } = await hourly(13);
    expect(answer).toEqual({ opened: 0, confirming: 0, recovered: 1 });
    const ended = await incidents();
    expect(ended).toMatchObject([
      { close_reason: 'recovered', closed_at: '2026-12-01T13:37:00.000Z' },
    ]);
    await work().evaluate(trigger);
    expect(await incidents()).toEqual(ended);
  });

  it('is found by Check now, and ended by the hourly read that no longer sees it', async () => {
    const started = await startManualLook(
      { ...lookDeps(), pages: supabaseWatchedPages(w.sb) },
      w.siteId,
    );
    if (!started.started) throw new Error(started.why);
    const trigger = { siteId: w.siteId, lookId: started.lookId };
    expect(await work().evaluate(trigger)).toMatchObject({ confirming: 1 });
    expect(await confirm()).toEqual({ outcome: 'opened' });
    // Put back before the hour: the hourly read finds no difference from the last one.
    site = { status: 200, body: OPEN };
    expect((await hourly(11)).answer).toMatchObject({ recovered: 1 });
    expect(await w.changes()).toHaveLength(1);
  });

  it('waits for its time, for the crawl pause and for the ceiling, and asks nothing', async () => {
    await hourly(11);
    const [event] = sent;
    asked = [];
    expect(await work().confirm(event!.data)).toEqual({ outcome: 'too_early' });
    expect(await confirm(event, { paused: () => true })).toEqual({ skip: 'crawl_paused' });
    expect(await confirm(event, { global: async () => false })).toEqual({ skip: 'capacity' });
    expect(asked).toEqual([]);
    expect(await incidents()).toEqual([]);
  });

  it("is refused for another account's site, and for one that was removed", async () => {
    await hourly(11);
    const [event] = sent;
    asked = [];
    const theirs = { ...event!, data: { ...event!.data, accountId: w.other.accountId } };
    expect(await confirm(theirs)).toEqual({ skip: 'not_watched' });
    const { lookId } = event!.data;
    const wrong = { siteId: w.other.siteId, lookId: lookId! };
    await w.rows(
      `update public.accounts set tier = 'pro', state = 'pro', trial_variant = null,
         trial_ends_at = null, current_subscription_id = 'sub_other',
         state_history = state_history || jsonb_build_object('state', 'pro') where id = $1`,
      [w.other.accountId],
    );
    expect(await work().evaluate(wrong)).toEqual({ skip: 'no_look' });
    await w.rows(`update public.sites set removed_at = now() where id = $1`, [w.siteId]);
    expect(await confirm(event)).toEqual({ skip: 'not_watched' });
    expect(asked).toEqual([]);
  });
});

describe('how an incident was first seen (issue #705)', () => {
  const GPT = { path: '/pricing', before: ['GPTBot allowed'], after: ['GPTBot blocked'] };

  it('is daily_look for one a daily look found, by its change or by its kind', async () => {
    await w.watch('/pricing');
    const looks = supabaseLookStore(w.sb);
    for (const [day, source] of [
      ['2026-12-01', 'daily_look'],
      ['2026-12-02', null],
    ] as const) {
      clock = Date.parse(`${day}T06:00:00.000Z`);
      const at = new Date(clock).toISOString();
      const lookId = await looks.openDaily(w.siteId, day, at);
      await recordEvent(w.sb, {
        siteId: w.siteId,
        lookId,
        source,
        detectedAt: at,
        subject: 'page_state',
        summary: '/pricing changed',
        where: '/pricing',
        pagesAffected: 1,
        ua: null,
        cause: null,
        before: GPT.before,
        after: [source === null ? 'GPTBot challenged' : 'GPTBot blocked'],
      });
      await looks.settle(lookId, { outcome: 'changed' }, at);
      expect(await work().evaluate({ siteId: w.siteId, lookId })).toMatchObject({ opened: 1 });
    }
    expect((await incidents()).map((i) => i.seen_source)).toEqual(['daily_look', 'daily_look']);
  });

  it('is manual_look for one Check now found, told as "You pressed Check now"', async () => {
    await w.watch('/pricing');
    expect(await work().evaluate(await pagesLook([GPT]))).toMatchObject({ opened: 1 });
    const [i] = await incidents();
    expect(i!.seen_source).toBe('manual_look');
    expect(howSeen({ source: i!.seen_source })).toBe('You pressed Check now');
  });

  it('is carried by the confirm event of an urgent one, and stored when it opens', async () => {
    await hourly(10);
    site = { status: 200, body: shutTo('Googlebot') };
    await hourly(11);
    expect(sent[0]!.data.seenSource).toBe('hourly_robots_read');
    await confirm();
    expect(await incidents()).toMatchObject([{ seen_source: 'hourly_robots_read' }]);
    // Let in again: the recovery keeps it.
    site = { status: 200, body: OPEN };
    await hourly(12);
    expect(await incidents()).toMatchObject([
      { close_reason: 'recovered', seen_source: 'hourly_robots_read' },
    ]);
  });

  it('is the first look’s when a later look of another kind has it confirmed', async () => {
    await hourly(10);
    site = { status: 200, body: shutTo('Googlebot') };
    const started = await startManualLook(
      { ...lookDeps(), pages: supabaseWatchedPages(w.sb) },
      w.siteId,
    );
    if (!started.started) throw new Error(started.why);
    await work().evaluate({ siteId: w.siteId, lookId: started.lookId });
    // Its confirm read gets no answer, so the hourly read asks for another.
    site = new Error('socket hang up');
    expect(await confirm()).toMatchObject({ outcome: 'failed_look' });
    site = { status: 200, body: shutTo('Googlebot') };
    const { trigger, answer } = await hourly(11);
    expect(answer).toMatchObject({ confirming: 1 });
    expect(sent.at(-1)!.data).toMatchObject({ lookId: trigger.lookId, seenSource: 'manual_look' });
    expect(await confirm()).toEqual({ outcome: 'opened' });
    expect(await incidents()).toMatchObject([{ seen_source: 'manual_look' }]);
  });

  it('is null for an event sent before it was carried, which still opens its incident', async () => {
    await hourly(10);
    site = { status: 200, body: shutTo('Googlebot') };
    await hourly(11);
    const data = { ...sent[0]!.data };
    delete data.seenSource;
    expect(await confirm({ ...sent[0]!, data })).toEqual({ outcome: 'opened' });
    expect(await incidents()).toMatchObject([{ level: 'urgent', seen_source: null }]);
  });
});

describe('the switch', () => {
  it.each<[string, Record<string, string>]>([
    ['unset', {}],
    ['on for looks alone', { V2_MONITORING_ENGINE: '1' }],
    ['on for incidents alone', { V2_INCIDENT_ALERTS: '1' }],
    [
      'in preview for somebody else',
      {
        ...ON,
        V2_INCIDENT_ALERTS: 'preview',
        V2_SPRINT_PREVIEW_USERS: '00000000-0000-4000-8000-000000000001',
      },
    ],
  ])('%s: nothing is read, written or scheduled', async (_what, off) => {
    await hourly(10);
    site = { status: 200, body: shutTo('Googlebot') };
    const { trigger } = await hourly(11);
    const [event] = sent;
    const before = await w.looks('hourly_robots_day');
    env = off;
    asked = [];
    sent = [];
    expect(await work().evaluate(trigger)).toHaveProperty('skip');
    expect(await confirm(event)).toHaveProperty('skip');
    expect(await work().confirmResult(event!.data, 'b:0', true)).toHaveProperty('skip');
    expect([asked, sent, posted]).toEqual([[], [], []]);
    expect(await incidents()).toEqual([]);
    expect(await w.looks('hourly_robots_day')).toEqual(before);
  });

  it('asks nothing of the database when it is off for everyone', async () => {
    const log: Call[][] = [];
    env = {};
    const off = incidentWork(deps({}, w.client({ log })));
    expect(await off.evaluate({ siteId: w.siteId, lookId: w.siteId })).toEqual({ skip: 'off' });
    expect(log).toEqual([]);
  });

  it('turned off under way: no event is sent, and no failed look is counted', async () => {
    await hourly(10);
    site = { status: 200, body: shutTo('Googlebot') };
    let asks = 0;
    // On at the entry, off when it comes to the event.
    const off = work({ on: async () => (asks += 1) === 1 });
    expect((await hourly(11, off)).answer).toEqual({ skip: 'off' });
    expect(sent).toEqual([]);

    const { trigger } = await hourly(12);
    expect(trigger.lookId).toBeTruthy();
    const before = await w.looks('hourly_robots_day');
    site = { status: 503 };
    asks = 0;
    const answer = await confirm(sent[0], { on: async () => (asks += 1) === 1 });
    expect(answer).toEqual({ skip: 'off' });
    expect(await w.looks('hourly_robots_day')).toEqual(before);
  });

  it('is on in preview for the accounts of the users named', async () => {
    env = {
      V2_MONITORING_ENGINE: 'preview',
      V2_INCIDENT_ALERTS: 'preview',
      V2_SPRINT_PREVIEW_USERS: w.userId,
    };
    await hourly(10);
    site = { status: 200, body: shutTo('Googlebot') };
    expect((await hourly(11)).answer).toMatchObject({ confirming: 1 });
  });
});

describe('watched pages', () => {
  let id: string;
  const blocked = {
    path: '/pricing',
    before: ['OAI-SearchBot allowed'],
    after: ['OAI-SearchBot blocked'],
  };
  beforeEach(async () => {
    id = await w.watch('/pricing');
  });
  /** The engine over a look that found the crawler blocked, then its confirm read posted. */
  async function postedConfirm() {
    await savePage(id, 300, { 'OAI-SearchBot': 'blocked' });
    await work().evaluate(await pagesLook([blocked]));
    const answer = await confirm();
    if (!('batchId' in answer)) throw new Error('not posted');
    return (tests: PollResult, last = false) => {
      poll = tests;
      return work().confirmResult(sent[0]!.data, answer.batchId, last);
    };
  }

  it('are read again through the worker, as one batch of the pages alone', async () => {
    const result = await postedConfirm();
    expect(asked).toEqual([]);
    expect(posted).toMatchObject([
      {
        kind: 'access',
        site_id: w.siteId,
        site_host: HOST,
        pages: [{ url: `https://${HOST}/pricing` }],
      },
    ]);
    expect(await result(poll)).toEqual({ status: 'running' });
    const seen = done(control(), test({ verdict: 'blocked_by_ua_rule', raw_status: 403 }));
    expect(await result(seen)).toEqual({ outcome: 'opened' });
    expect(await result(seen)).toEqual({ outcome: 'still_open' });
    const [i, ...more] = await incidents();
    expect(more).toEqual([]);
    expect(readCauseKey(i!.cause_key)).toEqual(['blocked', 'page', ['OAI-SearchBot']]);
  });

  it.each<[string, PollResult, object]>([
    ['the crawler is let in', done(control(), test({})), { outcome: 'not_confirmed' }],
    [
      'robots.txt is what blocks it',
      done(control(), test({ verdict: 'disallowed_by_robots', raw_status: null })),
      { outcome: 'not_confirmed' },
    ],
    [
      'the crawler met a 5xx, which is no block',
      done(control(), test({ verdict: 'blocked_by_ua_rule', raw_status: 503 })),
      { outcome: 'failed_look', reason: 'http_503' },
    ],
    [
      'the crawler got no answer',
      done(control(), test({ verdict: 'not_measured', raw_status: null })),
      { outcome: 'failed_look', reason: 'no_answer' },
    ],
    [
      'our own requests were slowed',
      done(control(), test({ verdict: 'rate_limited' as Verdict, raw_status: 429 })),
      { outcome: 'failed_look', reason: 'http_429' },
    ],
    [
      'the worker failed',
      { status: 'failed' },
      { outcome: 'failed_look', reason: 'worker_failed' },
    ],
  ])('open nothing when %s', async (_what, answer, expected) => {
    const result = await postedConfirm();
    expect(await result(answer)).toEqual(expected);
    expect(await incidents()).toEqual([]);
    const [look] = await w.looks('manual_look');
    expect(look!.failed_count).toBe('reason' in expected ? 1 : 0);
  });

  it('open nothing when the batch never ends, or the worker is busy', async () => {
    const result = await postedConfirm();
    expect(await result({ status: 'running', progress: null }, true)).toEqual({
      outcome: 'failed_look',
      reason: 'timeout',
    });
    postError = new WorkerError('busy', 429, 'busy');
    expect(await confirm()).toEqual({ outcome: 'failed_look', reason: 'worker_busy' });
    postError = new WorkerError('batch_exists', 409, 'batch_exists');
    expect(await confirm()).toHaveProperty('batchId');
    expect(await incidents()).toEqual([]);
  });

  it('open an incident for text that is gone, and recover it when the text is back', async () => {
    await savePage(id, 40, {});
    await work().evaluate(
      await pagesLook([{ path: '/pricing', before: ['words 300'], after: ['words 40'] }]),
    );
    const answer = await confirm();
    if (!('batchId' in answer)) throw new Error('not posted');
    poll = done(control({ word_count: 40 }));
    expect(await work().confirmResult(sent[0]!.data, answer.batchId, false)).toEqual({
      outcome: 'opened',
    });
    clock += 86_400_000;
    // A look that failed left the page as it was last read.
    const failed = await pagesLook([]);
    await w.rows(`update public.looks set outcome = 'failed', reason = 'http_502' where id = $1`, [
      failed.lookId,
    ]);
    expect(await work().evaluate(failed)).toEqual({ skip: 'failed_look' });
    expect(await incidents()).toMatchObject([{ closed_at: null }]);
    await savePage(id, 290, {});
    const back = await pagesLook([
      { path: '/pricing', before: ['words 40'], after: ['words 290'] },
    ]);
    expect(await work().evaluate(back)).toMatchObject({ recovered: 1, opened: 0 });
  });

  it('more than three urgent incidents in one UTC day are all created and listed', async () => {
    const paths = ['/a', '/b', '/c', '/d', '/e'];
    for (const path of paths) await savePage(await w.watch(path), 10, {});
    await work().evaluate(
      await pagesLook(paths.map((path) => ({ path, before: ['words 300'], after: ['words 10'] }))),
    );
    expect(sent).toHaveLength(5);
    for (const event of [...sent]) {
      const answer = await confirm(event);
      if (!('batchId' in answer)) throw new Error('not posted');
      const path = event.data.sighting.target;
      poll = done(control({ page_url: `https://${HOST}${path}`, word_count: 10 }));
      await work().confirmResult(event.data, answer.batchId, false);
    }
    const all = await incidents();
    expect(all.map((i) => readCauseKey(i.cause_key)![3]).sort()).toEqual(paths);
    expect(new Set(all.map((i) => `${i.level} ${i.opened_at.split('T')[0]}`))).toEqual(
      new Set(['urgent 2026-12-01']),
    );
  });
});

describe('a check that finished', () => {
  const NOW = '00000000-0000-4000-8000-0000000000c2';
  const BEFORE = '00000000-0000-4000-8000-0000000000c1';
  const FIX = '00000000-0000-4000-8000-0000000000f1';
  /** A stored check, as far as the engine reads one: its end and its crawlers' verdicts. */
  const check = (id: string, day: number, crawlers: Record<string, Verdict>) =>
    w.rows(
      `insert into public.checks (id, site_id, status, trigger, grade_version, started_at, finished_at,
         failure_reason, crawlers) values ($1, $2, 'failed', 'manual', '2.0.0', $3, $3, 'internal', $4)`,
      [
        id,
        w.siteId,
        `2026-11-${day}T09:00:00.000Z`,
        JSON.stringify(Object.entries(crawlers).map(([ua, verdict]) => ({ ua, verdict }))),
      ],
    );
  const change = (row: Record<string, unknown>) => {
    const full = {
      site_id: w.siteId,
      check_id: NOW,
      previous_check_id: BEFORE,
      detected_at: '2026-11-30T09:00:00.000Z',
      kind: 'changed',
      severity: null,
      subject: 'grade',
      summary: 'A change',
      where: 'all pages',
      pages_affected: 12,
      grade_deltas: '[]',
      ...row,
    };
    const columns = Object.keys(full);
    return w.rows(
      `insert into public.changes (${columns.map((c) => `"${c}"`).join(', ')})
       values (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(full),
    );
  };
  const trigger = () => ({ siteId: w.siteId, checkId: NOW });
  beforeEach(async () => {
    await w.rows(`delete from public.site_fixes`);
    await w.rows(`delete from public.checks`);
    await check(BEFORE, 29, { 'OAI-SearchBot': 'allowed', GPTBot: 'allowed' });
    await check(NOW, 30, { 'OAI-SearchBot': 'blocked_by_ua_rule', GPTBot: 'blocked_by_ua_rule' });
  });

  it('opens what is worth knowing and what is for the record at once, and once', async () => {
    const delta = { from_score: 85, to_score: 70, from_grade: 'B', to_grade: 'C' };
    await change({ grade_deltas: JSON.stringify([{ grade: 'ai_readability', ...delta }]) });
    await change({ subject: 'crawler_access', kind: 'opened', severity: 'warn', ua: 'GPTBot' });
    await change({ subject: 'orphans', kind: 'opened', severity: 'warn' });
    expect(await work().evaluate(trigger())).toEqual({ opened: 2, confirming: 0, recovered: 0 });
    expect((await incidents()).map((i) => i.level).sort()).toEqual([
      'for_the_record',
      'worth_knowing',
    ]);
    expect(await work().evaluate(trigger())).toMatchObject({ opened: 0 });
    expect(await incidents()).toHaveLength(2);
    expect(sent).toEqual([]);
  });

  it('stores the source its change names, and none for a change that names none', async () => {
    const access = { subject: 'crawler_access', kind: 'opened', severity: 'warn', ua: 'GPTBot' };
    const delta = { from_score: 85, to_score: 70, from_grade: 'B', to_grade: 'C' };
    await change({ ...access, source: 'fix_retest' });
    await change({ grade_deltas: JSON.stringify([{ grade: 'ai_readability', ...delta }]) });
    expect(await work().evaluate(trigger())).toMatchObject({ opened: 2 });
    const sources = (await incidents()).map((i) => [i.level, i.seen_source]).sort();
    expect(sources).toEqual([
      ['for_the_record', 'fix_retest'],
      ['worth_knowing', null],
    ]);
  });

  it('confirms a blocked search crawler, and keeps no look for a read that failed', async () => {
    await change({
      subject: 'crawler_access',
      kind: 'opened',
      severity: 'bad',
      ua: 'OAI-SearchBot',
    });
    expect(await work().evaluate(trigger())).toMatchObject({ opened: 0, confirming: 1 });
    expect(sent[0]!.data).toMatchObject({ lookId: null, condition: { via: 'page' } });
    const answer = await confirm();
    if (!('batchId' in answer)) throw new Error('not posted');
    poll = { status: 'failed' };
    expect(await work().confirmResult(sent[0]!.data, answer.batchId, false)).toEqual({
      outcome: 'failed_look',
      reason: 'worker_failed',
    });
    expect(await incidents()).toEqual([]);
  });

  it.each([
    ['verified', { opened: 1 }],
    ['unable_to_verify', { opened: 0 }],
  ])('a fix reopened after %s', async (kind, expected) => {
    await w.rows(
      `insert into public.site_fixes (id, site_id, fingerprint, number, type, section, title,
         recommendation_class, status, last_state, last_measured_check_id, first_seen_check_id,
         confidence, affected_pages, rank, effect)
       values ($1, $2, 'f', 1, 'deep_pages', 'structure', 'Deep pages', 'best_practice', 'reopened',
         'detected', $3, $3, 'confirmed', 4, 1, '{"ai_readability": 1, "technical_seo": 1}')`,
      [FIX, w.siteId, NOW],
    );
    for (const [k, id, day] of [
      [kind, BEFORE, 29],
      ['reopened', NOW, 30],
    ]) {
      await w.rows(
        `insert into public.fix_events (fix_id, at, kind, check_id) values ($1, $2, $3, $4)`,
        [FIX, `2026-11-${day}T09:00:00.000Z`, k, id],
      );
    }
    await change({ subject: 'structure', kind: 'opened', severity: 'warn', fix_id: FIX });
    expect(await work().evaluate(trigger())).toMatchObject(expected);
  });
});

it('sends nothing: the delivery ports are not called, and by default find nobody', async () => {
  const delivery = { resolveDestinations: vi.fn(), sendWebhook: vi.fn() };
  const mine = work({ delivery });
  await hourly(10, mine);
  site = { status: 200, body: shutTo('Googlebot') };
  await hourly(11, mine);
  await confirm(sent[0], { delivery });
  expect(await incidents()).toHaveLength(1);
  expect(delivery.resolveDestinations).not.toHaveBeenCalled();
  expect(delivery.sendWebhook).not.toHaveBeenCalled();
  expect(await NO_DELIVERY.resolveDestinations(w.accountId, w.siteId)).toEqual([]);
  expect(await w.rows(`select id from public.incident_deliveries`)).toEqual([]);
});

it('end to end on shop.lab.crawlmouse.com: blocked, confirmed, still blocked, let in again', async () => {
  expect(HOST).toBe('shop.lab.crawlmouse.com');
  await w.watch('/products/tent');
  expect((await hourly(9)).answer).toEqual({ opened: 0, confirming: 0, recovered: 0 });
  site = { status: 200, body: 'User-agent: *\nDisallow: /products/\n' };
  expect((await hourly(10)).answer).toMatchObject({ confirming: 1 });
  expect(await confirm()).toEqual({ outcome: 'opened' });
  expect((await hourly(11)).answer).toEqual({ opened: 0, confirming: 0, recovered: 0 });
  site = { status: 200, body: OPEN };
  expect((await hourly(12)).answer).toMatchObject({ recovered: 1 });

  const all = await incidents();
  expect(all).toMatchObject([
    {
      site_id: w.siteId,
      level: 'urgent',
      opened_at: '2026-12-01T10:39:00.000Z',
      last_seen_at: '2026-12-01T11:37:00.000Z',
      closed_at: '2026-12-01T12:37:00.000Z',
      close_reason: 'recovered',
      five_part: {
        where: '/products/tent',
        likely_cause: expect.stringContaining('Disallow: /products/'),
      },
    },
  ]);
  expect((await store(w.other.accountId).incidents()).incidents).toEqual([]);
  // The one address asked for is the lab site's robots.txt, answered here.
  expect(new Set(asked)).toEqual(new Set([`https://${HOST}/robots.txt`]));
});
