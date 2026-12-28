import { afterEach, describe, expect, it, vi } from 'vitest';
import { NonRetriableError } from 'inngest';
import { inngest } from './client';
import {
  CheckFailure,
  FAILURE_REASONS,
  failureReasonOf,
  type CheckRequested,
} from './check-events';
import { FULL_RENDER_WAIT_S } from './full-render-time';
import {
  CHECK_FN_ID,
  FIRST_ACCEPT_BY_S,
  PACE,
  PERSIST_STEPS_MAX,
  QUEUE_WAIT_MAX_S,
  REPORTED_FAILURES,
  SAVE_WAITS_MAX,
  SAVE_WAIT_S,
  type DiscoverOutput,
  type RunSoFar,
  STEP_OUTPUT_BYTES,
  createCheckCancelledFn,
  createCheckFn,
  runCheck,
  type BatchAt,
  type BuildOutput,
  type CancelledRun,
  type CheckFailureReport,
  type ClaimedSite,
  type CheckStepTools,
  type CheckSteps,
  type FailOutput,
  type PersistOutput,
  type PollOutput,
  type PostOutput,
  type ReadOutput,
} from './check';

const EVENT: CheckRequested = {
  checkId: '11111111-1111-4111-8111-111111111111',
  siteId: '22222222-2222-4222-8222-222222222222',
  accountId: null,
  host: 'example.com',
  homepageUrl: 'https://example.com/',
  trigger: 'manual',
  pageCap: 500,
};
const RELEASE = 'abcdef012345';
/** A site id other than the event's, as the database might hold it. */
const DB_SITE = '33333333-3333-4333-8333-333333333333';
/** The event's site, as a claim reads it back when the database agrees with the event. */
const SITE_OF_EVENT: ClaimedSite = {
  siteId: EVENT.siteId,
  accountId: EVENT.accountId,
  host: EVENT.host,
  homepageUrl: EVENT.homepageUrl,
};
const T0 = Date.UTC(2026, 10, 8, 12, 0, 0);

/** A fake `step`: records every id, `sleep` advances the clock and returns at once. */
function fakeStep(clock: { now: number }) {
  const ids: string[] = [];
  const sleeps: [string, number][] = [];
  const outputs = new Map<string, unknown>();
  const events: { id: string; payload: unknown }[] = [];
  const tools: CheckStepTools = {
    run: async (id, fn) => {
      ids.push(id);
      const out = await fn();
      outputs.set(id, out);
      return out;
    },
    sleep: async (id, ms) => {
      ids.push(id);
      sleeps.push([id, ms]);
      clock.now += ms;
    },
    sendEvent: async (id, payload) => {
      ids.push(id);
      events.push({ id, payload });
    },
  };
  return { ids, sleeps, outputs, events, tools };
}

interface Script {
  crawlBatches?: number;
  stage2?: boolean;
  claims?: ('claimed' | 'site_busy' | 'in_line' | 'gone' | 'paused')[];
  /** The site the claim reads from the database; the event's when unset. */
  site?: ClaimedSite;
  poll?: (at: BatchAt, n: number) => PollOutput['status'] | PollOutput;
  post?: (at: BatchAt, n: number) => PostOutput | undefined;
  read?: (at: BatchAt) => ReadOutput | undefined;
  /** Row 17: whether the check takes a full render; false when unset. */
  fullRender?: boolean;
  /** What `requeue` answers; true when unset. */
  requeued?: boolean;
  /** What `build` answers; finished, with no continuation, when unset. */
  build?: BuildOutput;
  /** False: `defer` finds the check no longer this run's. Deferred until now + resumeInMs when unset. */
  deferred?: false;
  /** What `resume` answers; true when unset. */
  resumed?: boolean;
  /** The release `resume` reads off the earlier runs' batches; left out of its answer when unset. */
  resumeRelease?: string | null;
}

/** Fake step bodies; each returns the clock's time where the real one returns its own. */
function fakeSteps(clock: { now: number }, script: Script = {}) {
  const posts: { at: BatchAt; so: RunSoFar }[] = [];
  const builds: RunSoFar[] = [];
  const failed: string[] = [];
  const requeues: { checkId: string; runId: string }[] = [];
  const defers: { checkId: string; runId: string; resumeInMs: number }[] = [];
  const resumes: string[] = [];
  let claimN = 0;
  let pollN = 0;
  let postN = 0;
  const crawlBatches = script.crawlBatches ?? 2;
  const steps: CheckSteps = {
    claim: async () => {
      const outcome = script.claims?.[claimN++] ?? 'claimed';
      return outcome === 'claimed'
        ? { outcome, at: clock.now, site: script.site ?? SITE_OF_EVENT }
        : { outcome, at: clock.now };
    },
    discover: async () => ({ seeds: 3, sitemap_urls: 2, robots_txt: 'found', at: clock.now }),
    post: async (_e, at, so) => {
      posts.push({ at, so });
      const scripted = script.post?.(at, postN++);
      if (scripted) return scripted;
      const crawlPosted = new Set(posts.filter((p) => p.at.kind === 'crawl').map((p) => p.at.batch))
        .size;
      if (at.kind === 'crawl' && crawlPosted > crawlBatches) return { status: 'none', why: 'done' };
      if (at.stage === 2 && !script.stage2) return { status: 'none', why: 'not_needed' };
      return { status: 'posted', urls: 50, at: clock.now, max_seconds: 240 };
    },
    poll: async (_e, at) => {
      const scripted = script.poll?.(at, pollN++) ?? 'done';
      return typeof scripted === 'string' ? { status: scripted, at: clock.now } : scripted;
    },
    read: async (_e, at) =>
      script.read?.(at) ?? {
        status: 'read',
        pages: at.kind === 'crawl' ? 50 : 0,
        links: at.kind === 'crawl' ? 120 : 0,
        access_tests: at.kind === 'access' ? 200 : 0,
        partial: false,
        release: RELEASE,
      },
    failBatch: async (_e, at) => {
      failed.push(`${at.kind}:${at.batch}`);
      return {};
    },
    render: async () => ({
      rendered: 0,
      not_rendered: 0,
      ...(script.fullRender && { full_render: true }),
    }),
    build: async (_e, so) => {
      builds.push(so);
      return script.build ?? { status: 'finished', pages: 100, fixes: 3 };
    },
    persist: async () => ({ written: true }),
    finalize: async () => ({}),
    fail: async () => ({ failed: true, siteId: EVENT.siteId }),
    requeue: async (e, runId) => {
      requeues.push({ checkId: e.checkId, runId });
      return { requeued: script.requeued ?? true };
    },
    defer: async (e, runId, resumeInMs) => {
      defers.push({ checkId: e.checkId, runId, resumeInMs });
      return script.deferred === false
        ? { deferred: false }
        : { deferred: true, until: clock.now + resumeInMs };
    },
    resume: async (e) => {
      resumes.push(e.checkId);
      const resumed = script.resumed ?? true;
      return script.resumeRelease === undefined
        ? { resumed }
        : { resumed, release: script.resumeRelease };
    },
  };
  return { steps, posts, failed, requeues, defers, resumes, builds };
}

async function drive(script: Script = {}, start = T0, event: CheckRequested = EVENT) {
  const clock = { now: start };
  const step = fakeStep(clock);
  const fake = fakeSteps(clock, script);
  const result = await runCheck(
    { event: { data: event }, step: step.tools, runId: 'run-1' },
    fake.steps,
  );
  return { result, ...step, ...fake, clock };
}

describe('runCheck: the step order', () => {
  it('two crawl batches and one access batch', async () => {
    const { ids, result, posts } = await drive();
    expect(ids).toEqual([
      'claim',
      'discover',
      'crawl-1-post',
      'crawl-1-wait-1',
      'crawl-1-poll-1',
      'crawl-1-read',
      'crawl-2-post',
      'crawl-2-wait-1',
      'crawl-2-poll-1',
      'crawl-2-read',
      'crawl-3-post',
      'access-1-post',
      'access-1-wait-1',
      'access-1-poll-1',
      'access-1-read',
      'access-2-post',
      'render',
      'build',
      'persist',
      'emit',
      'finalize',
    ]);
    expect(result).toEqual({ status: 'finished' });
    // One batch-number sequence per check: access continues after the crawl.
    expect(posts.map((p) => [p.at.kind, p.at.batch, p.at.stage])).toEqual([
      ['crawl', 1, null],
      ['crawl', 2, null],
      ['crawl', 3, null],
      ['access', 3, 1],
      ['access', 4, 2],
    ]);
  });

  it('gives the same ids on a second run', async () => {
    const first = await drive();
    const second = await drive({}, T0 + 3_600_000);
    expect(second.ids).toEqual(first.ids);
  });

  it('emits check.finished with the built status, under an event id of its own (correctness 5)', async () => {
    const { events } = await drive();
    expect(events).toEqual([
      {
        id: 'emit',
        payload: {
          id: `check-finished:${EVENT.checkId}`,
          name: 'check.finished',
          data: {
            checkId: EVENT.checkId,
            siteId: EVENT.siteId,
            accountId: null,
            status: 'finished',
          },
        },
      },
    ]);
  });

  it('posts stage 2 only when its post step finds it needed', async () => {
    const needed = await drive({ stage2: true });
    expect(needed.ids).toContain('access-2-read');
    const notNeeded = await drive({ stage2: false });
    expect(notNeeded.ids.filter((id) => id.startsWith('access-2'))).toEqual(['access-2-post']);
  });
});

describe('runCheck: claim', () => {
  it('ends after claim when the claim finds the check gone', async () => {
    const { ids, result } = await drive({ claims: ['gone'] });
    expect(ids).toEqual(['claim']);
    expect(result).toEqual({ status: 'gone' });
  });

  it('waits 60 s and claims again while the site is busy, then goes on', async () => {
    const { ids, sleeps } = await drive({ claims: ['site_busy', 'site_busy', 'claimed'] });
    expect(ids.slice(0, 6)).toEqual([
      'claim',
      'claim-wait-1',
      'claim-1',
      'claim-wait-2',
      'claim-2',
      'discover',
    ]);
    expect(sleeps.slice(0, 2)).toEqual([
      ['claim-wait-1', 60_000],
      ['claim-wait-2', 60_000],
    ]);
  });

  it('fails the check site_busy after five waits', async () => {
    const { ids, result, events } = await drive({ claims: Array(6).fill('site_busy') });
    expect(ids).toEqual([
      'claim',
      ...[1, 2, 3, 4, 5].flatMap((i) => [`claim-wait-${i}`, `claim-${i}`]),
      'fail',
      'emit-failed',
    ]);
    expect(result).toEqual({ status: 'failed', reason: 'site_busy' });
    expect(events[0]!.payload).toEqual({
      id: `check-failed:${EVENT.checkId}`,
      name: 'check.failed',
      data: { checkId: EVENT.checkId, siteId: EVENT.siteId, reason: 'site_busy' },
    });
  });

  // Issue #575: a big audit waits its turn, and is never failed for having waited.
  describe('in line for a large check’s place', () => {
    const BIG: CheckRequested = { ...EVENT, pageCap: 2000 };
    const ALL_WAITS = [
      'claim',
      ...[1, 2, 3, 4, 5].flatMap((i) => [`claim-wait-${i}`, `claim-${i}`]),
    ];
    const next = (event: CheckRequested, line: number) => [
      {
        id: 'line',
        payload: {
          id: `check-line:${EVENT.checkId}:${line}`,
          name: 'check.requested',
          data: { ...event, line },
        },
      },
    ];

    it('waits 60 s and claims again, then goes on when a place is free', async () => {
      const { ids, sleeps, result } = await drive(
        { claims: ['in_line', 'in_line', 'claimed'] },
        T0,
        BIG,
      );
      expect(ids.slice(0, 6)).toEqual([...ALL_WAITS.slice(0, 5), 'discover']);
      expect(sleeps.slice(0, 2)).toEqual([
        ['claim-wait-1', 60_000],
        ['claim-wait-2', 60_000],
      ]);
      expect(result).toEqual({ status: 'finished' });
    });

    it('after five waits hands over to a fresh run and fails nothing', async () => {
      const { ids, result, events } = await drive({ claims: Array(6).fill('in_line') }, T0, BIG);
      expect(ids).toEqual([...ALL_WAITS, 'line']);
      expect(result).toEqual({ status: 'in_line' });
      expect(events).toEqual(next(BIG, 1));
    });

    it('numbers each hand-over, and carries on what the event says of the check', async () => {
      const event: CheckRequested = {
        ...BIG,
        line: 7,
        continuation: { n: 1, firstBatch: 5 },
      };
      const { events } = await drive({ claims: Array(6).fill('in_line') }, T0, event);
      expect(events).toEqual(next(event, 8));
    });

    it('is not failed site_busy when the site was busy for only some of the waits', async () => {
      const busyLast = [...Array(5).fill('in_line'), 'site_busy'];
      const busyFirst = [...Array(5).fill('site_busy'), 'in_line'];
      for (const claims of [busyLast, busyFirst]) {
        const { ids, events } = await drive({ claims }, T0, BIG);
        expect(ids).toEqual([...ALL_WAITS, 'line']);
        expect(events).toEqual(next(BIG, 1));
      }
    });

    it('ends when the check is cancelled while it waits', async () => {
      const { ids, result } = await drive({ claims: ['in_line', 'gone'] }, T0, BIG);
      expect(ids).toEqual(ALL_WAITS.slice(0, 3));
      expect(result).toEqual({ status: 'gone' });
    });
  });

  it('names in check.failed the site the fail step read from the database', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock, { claims: ['paused'] });
    fake.steps.fail = async () => ({ failed: true, siteId: DB_SITE });
    await runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps);
    expect(step.events.map((e) => e.payload)).toEqual([
      {
        id: `check-failed:${EVENT.checkId}`,
        name: 'check.failed',
        data: { checkId: EVENT.checkId, siteId: DB_SITE, reason: 'paused' },
      },
    ]);
  });

  it('fails the check internal, running nothing else, when its row names another site than the event (security 6)', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock, { site: { ...SITE_OF_EVENT, siteId: DB_SITE } });
    fake.steps.fail = async () => ({ failed: true, siteId: DB_SITE });
    const result = await runCheck(
      { event: { data: EVENT }, step: step.tools, runId: 'r' },
      fake.steps,
    );
    expect(step.ids).toEqual(['claim', 'fail', 'emit-failed']);
    expect(result).toEqual({ status: 'failed', reason: 'internal' });
    expect(step.events[0]!.payload).toMatchObject({ data: { siteId: DB_SITE } });
  });

  it('says in check.failed the word the database stored, when it is not the one asked for', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock, { site: { ...SITE_OF_EVENT, siteId: DB_SITE } });
    fake.steps.fail = async () => ({ failed: true, siteId: DB_SITE, as: 'persist_failed' });
    await runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps);
    expect(step.events[0]!.payload).toMatchObject({ data: { reason: 'persist_failed' } });
  });

  it('gives the steps after the claim the host, account and homepage the database holds (security 6)', async () => {
    const site: ClaimedSite = {
      siteId: EVENT.siteId,
      accountId: '44444444-4444-4444-8444-444444444444',
      host: 'kept.example',
      homepageUrl: 'https://kept.example',
    };
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock, { site });
    const seen: CheckRequested[] = [];
    for (const name of ['discover', 'post', 'poll', 'read', 'render', 'build'] as const) {
      const inner = fake.steps[name] as (e: CheckRequested, ...rest: never[]) => Promise<never>;
      fake.steps[name] = (async (e: CheckRequested, ...rest: never[]) => {
        seen.push(e);
        return inner(e, ...rest);
      }) as never;
    }
    await runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps);
    expect(seen.length).toBeGreaterThan(6);
    // The request named no account, which the claim's account would otherwise hide (issue #627).
    for (const e of seen) expect(e).toEqual({ ...EVENT, ...site, keptLater: true });
    expect(step.events.at(-1)!.payload).toMatchObject({
      name: 'check.finished',
      data: { siteId: EVENT.siteId, accountId: site.accountId },
    });
  });

  it('fails the check paused when the claim reads CRAWL_PAUSED', async () => {
    const { ids, result } = await drive({ claims: ['paused'] });
    expect(ids).toEqual(['claim', 'fail', 'emit-failed']);
    expect(result).toEqual({ status: 'failed', reason: 'paused' });
  });

  it('sends no check.failed when fail finds the check already ended', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock, { claims: ['paused'] });
    fake.steps.fail = async () => ({ failed: false });
    await runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps);
    expect(step.ids).toEqual(['claim', 'fail']);
  });
});

describe('runCheck: polling (D1)', () => {
  it('waits 5 s, doubling to 30 s, between polls', async () => {
    let n = 0;
    const { sleeps } = await drive({
      crawlBatches: 1,
      poll: (at) => (at.kind === 'crawl' && n++ < 7 ? 'running' : 'done'),
    });
    expect(sleeps.filter(([id]) => id.startsWith('crawl-1-wait')).map(([, ms]) => ms)).toEqual([
      5_000, 10_000, 20_000, 30_000, 30_000, 30_000, 30_000, 30_000,
    ]);
  });

  /** A crawl batch posted at T0 with max_seconds 240, whose polls report the given times. */
  async function deadlineCase(pollAts: number[]) {
    let i = 0;
    return drive({
      crawlBatches: 1,
      post: (at) =>
        at.kind === 'crawl' && at.batch === 1
          ? { status: 'posted', urls: 50, at: T0, max_seconds: 240 }
          : undefined,
      poll: (at) =>
        at.kind === 'crawl' && i < pollAts.length
          ? { status: 'running', at: pollAts[i++]! }
          : 'done',
    });
  }
  const DEADLINE = T0 + (240 + 60) * 1000;

  it('polls on while the poll reports a time before max_seconds + 60 s', async () => {
    const { ids, failed } = await deadlineCase([T0 + 1_000, DEADLINE - 1]);
    expect(failed).toEqual([]);
    expect(ids).toContain('crawl-1-poll-3');
    expect(ids).toContain('crawl-1-read');
  });

  it('fails the batch at the deadline, by the poll step’s own time', async () => {
    const { ids, failed } = await deadlineCase([T0 + 1_000, DEADLINE]);
    expect(failed).toEqual(['crawl:1']);
    expect(ids).toContain('crawl-1-fail');
    expect(ids).not.toContain('crawl-1-poll-3');
    // The crawl phase ends with the lost batch; the check goes on with what it read.
    expect(ids).not.toContain('crawl-2-post');
  });

  it('re-posts once when the worker lost the batch', async () => {
    let lost = 0;
    const { ids } = await drive({
      crawlBatches: 1,
      poll: (at) => (at.kind === 'crawl' && lost++ === 0 ? 'not_found' : 'done'),
    });
    expect(ids.slice(2, 8)).toEqual([
      'crawl-1-post',
      'crawl-1-wait-1',
      'crawl-1-poll-1',
      'crawl-1-repost',
      'crawl-1-wait-2',
      'crawl-1-poll-2',
    ]);
    expect(ids).toContain('crawl-1-read-2');
    expect(ids.filter((id) => id.includes('repost'))).toEqual(['crawl-1-repost']);
  });

  it('fails the batch on a second loss', async () => {
    const { ids, failed, result } = await drive({
      poll: (at) => (at.kind === 'crawl' ? 'not_found' : 'done'),
    });
    expect(ids.slice(2, 9)).toEqual([
      'crawl-1-post',
      'crawl-1-wait-1',
      'crawl-1-poll-1',
      'crawl-1-repost',
      'crawl-1-wait-2',
      'crawl-1-poll-2',
      'crawl-1-fail',
    ]);
    expect(failed).toEqual(['crawl:1']);
    // Nothing was crawled: the check fails rather than build from no batch.
    expect(result).toEqual({ status: 'failed', reason: 'worker_unavailable' });
  });

  it('takes a 404 at read as a loss, and re-posts', async () => {
    let reads = 0;
    const { ids } = await drive({
      crawlBatches: 1,
      read: (at) => (at.kind === 'crawl' && reads++ === 0 ? { status: 'not_found' } : undefined),
    });
    expect(ids).toContain('crawl-1-repost');
    expect(ids).toContain('crawl-1-read-2');
  });

  it('fails the batch when the worker reports it failed, without a re-post', async () => {
    const { ids } = await drive({ poll: (at) => (at.batch === 2 ? 'failed' : 'done') });
    expect(ids).toContain('crawl-2-fail');
    expect(ids).not.toContain('crawl-2-repost');
    expect(ids).toContain('access-1-post');
  });

  it('sleeps 30 s and posts again under a new id when the worker is busy', async () => {
    let busy = 0;
    const { ids, sleeps } = await drive({
      crawlBatches: 1,
      post: (at) => (at.kind === 'crawl' && busy++ < 2 ? { status: 'busy', at: T0 } : undefined),
    });
    expect(ids.slice(2, 7)).toEqual([
      'crawl-1-post',
      'crawl-1-post-busy-1',
      'crawl-1-post-1',
      'crawl-1-post-busy-2',
      'crawl-1-post-2',
    ]);
    expect(sleeps[0]).toEqual(['crawl-1-post-busy-1', 30_000]);
  });

  it('a first crawl batch the worker keeps refusing fails the check capacity_wait_exceeded once the wait budget is spent', async () => {
    // Each busy answer comes 30 s after the last (the sleep is the only thing that moves the clock).
    let n = 0;
    const { ids, result, events, sleeps } = await drive({
      // Bounded at 100, past the budget, so a run that wrongly keeps waiting ends and fails here by
      // name rather than looping (the fake post does not read the time, the real one does).
      post: (at) =>
        at.kind === 'crawl' && n < 100
          ? { status: 'busy', at: T0 + PACE.busyWaitS * 1000 * n++ }
          : undefined,
    });
    expect(result).toEqual({ status: 'failed', reason: 'capacity_wait_exceeded' });
    // The first busy answer starts the wait; it is spent at the answer QUEUE_WAIT_MAX_S later.
    expect(sleeps).toHaveLength(QUEUE_WAIT_MAX_S / PACE.busyWaitS);
    expect(ids.slice(-2)).toEqual(['fail', 'emit-failed']);
    expect(ids).not.toContain('crawl-1-wait-1');
    expect(events.at(-1)?.payload).toMatchObject({
      name: 'check.failed',
      data: { reason: 'capacity_wait_exceeded' },
    });
  });

  it('a check whose first batch was taken is not failed for busy answers later: it ends as its window allows', async () => {
    // 40 busy answers to batch 2, past the 30 the budget holds. (The fake post does not read the
    // time; the real one answers `none` once the window has closed.)
    let n = 0;
    const { result, ids } = await drive({
      post: (at) =>
        at.kind === 'crawl' && at.batch === 2 && n < 40
          ? { status: 'busy', at: T0 + PACE.busyWaitS * 1000 * n++ }
          : undefined,
    });
    expect(n).toBe(40);
    expect(ids).toContain('crawl-2-read');
    expect(result).toEqual({ status: 'finished' });
  });

  it('hands each post the run so far: discovery, the wait, the busy time and the crawl clock (CC-42A)', async () => {
    // Batch 1 is answered busy twice, then taken; batch 2 once, then taken. A busy answer carries
    // the scripted time; a taken post carries the clock's, which the sleeps move.
    const busyAt = new Map<number, number>();
    const { posts } = await drive({
      post: (at) => {
        const n = busyAt.get(at.batch) ?? 0;
        const limit = at.kind === 'crawl' ? (at.batch === 1 ? 2 : at.batch === 2 ? 1 : 0) : 0;
        if (n >= limit) return undefined;
        busyAt.set(at.batch, n + 1);
        return { status: 'busy', at: T0 + PACE.busyWaitS * 1000 * (n + (at.batch === 2 ? 3 : 0)) };
      },
    });
    const crawl = (batch: number) =>
      posts.filter((p) => p.at.kind === 'crawl' && p.at.batch === batch);
    // Discovery's findings reach every post, robots.txt included.
    for (const p of posts)
      expect(p.so.discovered).toEqual({ sitemap_urls: 2, robots_txt: 'found' });
    // Batch 1: no crawl clock while waiting; the second busy post is handed the wait's start.
    const [b1a, b1b, b1c] = crawl(1);
    expect([b1a!.so.crawlFrom, b1b!.so.crawlFrom, b1c!.so.crawlFrom]).toEqual([null, null, null]);
    expect(b1b!.so.waitingSince).toBe(T0);
    expect(b1c!.so.busyMs).toBe(PACE.busyWaitS * 1000);
    // Batch 2: the clock started when batch 1 was taken, at T0 + 60 s, and the wait before it
    // (60 s, to the post that was taken) is what the budget paid for it.
    const [b2a, b2b] = crawl(2);
    expect(b2a!.so.crawlFrom).toBe(T0 + 2 * PACE.busyWaitS * 1000);
    expect(b2a!.so.busyBeforeCrawlMs).toBe(2 * PACE.busyWaitS * 1000);
    expect(b2a!.so.waitingSince).toBeNull();
    // Batch 2's one busy answer: the gap to the post that was taken is charged too.
    const b3 = crawl(3)[0]!;
    expect(b2b!.so.busyMs).toBe(2 * PACE.busyWaitS * 1000);
    expect(b3.so.busyMs - b3.so.busyBeforeCrawlMs).toBeGreaterThan(0);
  });

  it('a discover output recorded before robots_txt existed, replayed after the deploy, reads as null', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock);
    // As Inngest replays an output it recorded under the previous release: no robots_txt.
    fake.steps.discover = async () =>
      ({ seeds: 3, sitemap_urls: 2, at: clock.now }) as unknown as DiscoverOutput;
    await runCheck({ event: { data: EVENT }, step: step.tools, runId: 'run-1' }, fake.steps);
    expect(fake.posts[0]!.so.discovered).toEqual({ sitemap_urls: 2, robots_txt: null });
  });

  it('a next post that lands exactly at FIRST_ACCEPT_BY_S is still made: it is the latest first batch with a whole window', async () => {
    // The claim is at T0, so the deadline is T0 + FIRST_ACCEPT_BY_S. One busy answer whose next
    // post (30 s on) lands on it exactly, then the batch is taken.
    let n = 0;
    const { result, sleeps } = await drive({
      post: (at) =>
        at.kind === 'crawl' && at.batch === 1 && n++ === 0
          ? { status: 'busy', at: T0 + (FIRST_ACCEPT_BY_S - PACE.busyWaitS) * 1000 }
          : undefined,
    });
    expect(sleeps[0]).toEqual(['crawl-1-post-busy-1', PACE.busyWaitS * 1000]);
    expect(result).toEqual({ status: 'finished' });
  });

  it('a next post that would land one millisecond past FIRST_ACCEPT_BY_S is not: the check fails capacity_wait_exceeded', async () => {
    let n = 0;
    const { result } = await drive({
      post: (at) =>
        at.kind === 'crawl' && at.batch === 1 && n++ === 0
          ? { status: 'busy', at: T0 + (FIRST_ACCEPT_BY_S - PACE.busyWaitS) * 1000 + 1 }
          : undefined,
    });
    expect(result).toEqual({ status: 'failed', reason: 'capacity_wait_exceeded' });
  });

  it('fails the check paused when the worker answers paused', async () => {
    const { ids, result } = await drive({
      post: (at) => (at.batch === 2 ? { status: 'paused' } : undefined),
    });
    expect(ids.slice(-3)).toEqual(['crawl-2-post', 'fail', 'emit-failed']);
    expect(result).toEqual({ status: 'failed', reason: 'paused' });
  });

  /** A read from a worker release other than the check's first. */
  const fromOtherRelease: ReadOutput = {
    status: 'read',
    pages: 50,
    links: 0,
    access_tests: 0,
    partial: false,
    release: '0123456789ab',
  };

  // F-260: a worker deploy fails every check in flight. A check is retried once, from the start.
  it('retries the check once, from the start, when a crawl batch comes from another release', async () => {
    const { result, ids, events, requeues } = await drive({
      read: (at) => (at.batch === 2 ? fromOtherRelease : undefined),
    });
    expect(result).toEqual({ status: 'retried' });
    expect(ids.slice(-3)).toEqual(['crawl-2-read', 'requeue', 'retry']);
    expect(ids).not.toContain('fail');
    expect(requeues).toEqual([{ checkId: EVENT.checkId, runId: 'run-1' }]);
    expect(events.at(-1)).toEqual({
      id: 'retry',
      payload: {
        id: `check-retry:${EVENT.checkId}`,
        name: 'check.requested',
        // Numbered past every batch the first run posted, which the worker may still hold.
        data: { ...EVENT, retry: { firstBatch: 3 } },
      },
    });
  });

  it('retries the check when an access batch comes from another release', async () => {
    const { result, ids, events } = await drive({
      crawlBatches: 2,
      read: (at) => (at.kind === 'access' ? fromOtherRelease : undefined),
    });
    expect(result).toEqual({ status: 'retried' });
    expect(ids.slice(-3)).toEqual(['access-1-read', 'requeue', 'retry']);
    expect(events.at(-1)).toMatchObject({ payload: { data: { retry: { firstBatch: 4 } } } });
  });

  it('fails the check worker_redeployed when the retried run meets another release', async () => {
    const { result, ids, requeues } = await drive(
      { read: (at) => (at.batch === 8 ? fromOtherRelease : undefined) },
      T0,
      { ...EVENT, retry: { firstBatch: 7 } },
    );
    expect(result).toEqual({ status: 'failed', reason: 'worker_redeployed' });
    expect(ids.slice(-3)).toEqual(['crawl-2-read', 'fail', 'emit-failed']);
    expect(requeues).toEqual([]);
  });

  // QA's gate on #190, F4: a requeue that finds the check another run's, or ended, fails nothing.
  it('ends gone, failing nothing and sending no retry, when the requeue finds the check no longer this run’s', async () => {
    const { result, ids, events } = await drive({
      read: (at) => (at.batch === 2 ? fromOtherRelease : undefined),
      requeued: false,
    });
    expect(result).toEqual({ status: 'gone' });
    expect(ids.slice(-2)).toEqual(['crawl-2-read', 'requeue']);
    expect(ids).not.toContain('fail');
    expect(events.map((e) => e.id)).not.toContain('retry');
  });

  // QA's gate on #190, F5: only a batch from another release retries; every other end fails as before.
  it.each([
    [
      'paused',
      { post: (at: BatchAt) => (at.batch === 2 ? ({ status: 'paused' } as const) : undefined) },
    ],
    ['worker_unavailable', { crawlBatches: 1, poll: () => 'failed' as const }],
    [
      'capacity_wait_exceeded',
      { post: () => ({ status: 'busy', at: T0 + 10 * 3600 * 1000 }) as const },
    ],
  ] as const)(
    'ends %s failed with no requeue: only worker_redeployed is retried',
    async (reason, script) => {
      const { result, ids, requeues } = await drive(script as Script);
      expect(result).toEqual({ status: 'failed', reason });
      expect(ids).not.toContain('requeue');
      expect(requeues).toEqual([]);
    },
  );

  it('numbers a retried run’s batches from firstBatch, crawl then access', async () => {
    const { result, posts } = await drive({ crawlBatches: 2 }, T0, {
      ...EVENT,
      retry: { firstBatch: 7 },
    });
    expect(result).toEqual({ status: 'finished' });
    expect([...new Set(posts.map((p) => `${p.at.kind}:${p.at.batch}`))]).toEqual([
      'crawl:7',
      'crawl:8',
      'crawl:9',
      'access:9',
      'access:10',
    ]);
  });
});

// R1: a check that would end partial pauses and finishes later by itself, at most twice.
describe('runCheck: a partial check that continues later (R1)', () => {
  const HOUR = 3_600_000;
  const DEFER: BuildOutput = {
    status: 'partial',
    pages: 100,
    fixes: 3,
    defer: { continuation: 1, resumeInMs: HOUR },
  };
  const CONTINUATION: CheckRequested = { ...EVENT, continuation: { n: 1, firstBatch: 5 } };

  it('defers the check and sends one continuation at the resume time, persisting, emitting and finalizing nothing', async () => {
    const { result, ids, events, defers, outputs } = await drive({ build: DEFER });
    expect(result).toEqual({ status: 'deferred' });
    expect(ids.slice(-3)).toEqual(['build', 'defer', 'continue']);
    for (const id of ['persist', 'emit', 'finalize', 'fail', 'emit-failed']) {
      expect(ids).not.toContain(id);
    }
    expect(defers).toEqual([{ checkId: EVENT.checkId, runId: 'run-1', resumeInMs: HOUR }]);
    const until = (outputs.get('defer') as { until: number }).until;
    expect(until).toBeGreaterThan(T0 + HOUR);
    expect(events).toEqual([
      {
        id: 'continue',
        payload: {
          id: `check-continue:${EVENT.checkId}:1`,
          name: 'check.requested',
          // The time the defer step chose and recorded, so a replay sends the same.
          ts: until,
          // Numbered past every batch this run posted: crawl 1-2, access 3.
          data: { ...EVENT, continuation: { n: 1, firstBatch: 4 } },
        },
      },
    ]);
  });

  it('persists, emits and finalizes as before when the build does not defer', async () => {
    const { result, ids, events, defers } = await drive({
      build: { status: 'partial', pages: 100, fixes: 3 },
    });
    expect(result).toEqual({ status: 'partial' });
    expect(ids.slice(-4)).toEqual(['build', 'persist', 'emit', 'finalize']);
    expect(ids).not.toContain('defer');
    expect(defers).toEqual([]);
    expect(events.map((e) => e.id)).toEqual(['emit']);
  });

  it('ends gone, sending nothing, when the defer finds the check no longer this run’s', async () => {
    const { result, ids, events } = await drive({ build: DEFER, deferred: false });
    expect(result).toEqual({ status: 'gone' });
    expect(ids.slice(-2)).toEqual(['build', 'defer']);
    expect(events).toEqual([]);
  });

  it('resumes a continuation’s check before it claims, and numbers its batches from firstBatch', async () => {
    const { result, ids, resumes, posts } = await drive({}, T0, CONTINUATION);
    expect(result).toEqual({ status: 'finished' });
    expect(ids.slice(0, 2)).toEqual(['resume', 'claim']);
    expect(resumes).toEqual([EVENT.checkId]);
    expect([...new Set(posts.map((p) => `${p.at.kind}:${p.at.batch}`))]).toEqual([
      'crawl:5',
      'crawl:6',
      'crawl:7',
      'access:7',
      'access:8',
    ]);
  });

  it('ends gone, claiming nothing, when the resume finds the check not deferred', async () => {
    const { result, ids, events } = await drive({ resumed: false }, T0, CONTINUATION);
    expect(result).toEqual({ status: 'gone' });
    expect(ids).toEqual(['resume']);
    expect(events).toEqual([]);
  });

  it('does not resume a first run’s check', async () => {
    const { ids, resumes } = await drive();
    expect(ids[0]).toBe('claim');
    expect(resumes).toEqual([]);
  });

  it('sends the second continuation under its own id, numbered past the first’s batches', async () => {
    const { result, events } = await drive(
      { build: { ...DEFER, defer: { continuation: 2, resumeInMs: HOUR } } },
      T0,
      CONTINUATION,
    );
    expect(result).toEqual({ status: 'deferred' });
    expect(events.at(-1)).toMatchObject({
      payload: {
        id: `check-continue:${EVENT.checkId}:2`,
        data: { ...EVENT, continuation: { n: 2, firstBatch: 8 } },
      },
    });
  });

  // Issue #627: the claim writes the site's account over the request's null, so the event says that no
  // account kept the site when the check was requested, for every run that follows.
  it('says that a site was kept only after its check was requested, and carries it on', async () => {
    const kept: ClaimedSite = { ...SITE_OF_EVENT, accountId: DB_SITE };
    const dataOf = async (event: CheckRequested, site: ClaimedSite) => {
      const { events } = await drive({ build: DEFER, site }, T0, event);
      return (events.at(-1)!.payload as { data: CheckRequested }).data;
    };
    const first = await dataOf(EVENT, kept);
    expect(first).toMatchObject({ accountId: DB_SITE, keptLater: true });
    // The continuation's event names the account, and still says it came later.
    expect((await dataOf(first, kept)).keptLater).toBe(true);

    expect('keptLater' in (await dataOf(EVENT, SITE_OF_EVENT))).toBe(false);
    expect('keptLater' in (await dataOf({ ...EVENT, accountId: DB_SITE }, kept))).toBe(false);
  });

  it('carries a retried run’s check into its continuation without the retry', async () => {
    const { events } = await drive({ build: DEFER }, T0, { ...EVENT, retry: { firstBatch: 7 } });
    const sent = events.at(-1)!.payload as { data: CheckRequested };
    expect(sent.data).toEqual({ ...EVENT, continuation: { n: 1, firstBatch: 10 } });
    expect('retry' in sent.data).toBe(false);
  });

  // Q1's finding (staging 47ce5b59): a worker deploy during a check's pause used to fail the whole
  // check, discarding every batch the earlier runs read. A continuation that meets another release
  // now stops asking for batches and builds what the earlier release read; a requeue would delete
  // the earlier runs' batch rows, so it requeues nothing.
  const OTHER: ReadOutput = {
    status: 'read',
    pages: 50,
    links: 0,
    access_tests: 0,
    partial: false,
    release: '0123456789ab',
  };
  const BUILT_TAIL = ['render', 'build', 'persist', 'emit', 'finalize'];

  it('a continuation that meets another release in its crawl builds what the earlier release read', async () => {
    const { result, ids, requeues, posts, builds } = await drive(
      { read: (at) => (at.batch === 6 ? OTHER : undefined) },
      T0,
      CONTINUATION,
    );
    expect(result).toEqual({ status: 'finished' });
    expect(ids).not.toContain('fail');
    expect(ids.slice(-6)).toEqual(['crawl-2-read', ...BUILT_TAIL]);
    // No batch is asked for after the one from the other release: no crawl 7, no crawler tests.
    expect(posts.map((p) => `${p.at.kind}:${p.at.batch}`)).toEqual(['crawl:5', 'crawl:6']);
    expect(requeues).toEqual([]);
    // The build is told the run ended at a redeploy, and is held to the earlier release.
    expect(builds).toHaveLength(1);
    expect(builds[0]).toMatchObject({ redeployed: true, release: RELEASE });
    // The other release's pages are not counted as the check's.
    expect(builds[0]!.pagesCrawled).toBe(50);
  });

  it('a continuation that meets another release in its crawler tests builds without stage 2', async () => {
    const { result, ids, posts, builds } = await drive(
      { stage2: true, read: (at) => (at.kind === 'access' ? OTHER : undefined) },
      T0,
      CONTINUATION,
    );
    expect(result).toEqual({ status: 'finished' });
    expect(ids).not.toContain('fail');
    expect(ids).not.toContain('access-2-post');
    expect(ids.slice(-6)).toEqual(['access-1-read', ...BUILT_TAIL]);
    expect(posts.filter((p) => p.at.kind === 'access').map((p) => p.at.stage)).toEqual([1]);
    expect(builds[0]).toMatchObject({ redeployed: true, release: RELEASE });
  });

  it('a run that meets no other release tells the build nothing of a redeploy', async () => {
    for (const event of [EVENT, CONTINUATION]) {
      const { builds } = await drive({}, T0, event);
      expect(builds[0]?.redeployed, String(event.continuation?.n)).toBeUndefined();
    }
  });

  // R1 step 5: the earlier runs crawled every URL (the check was left partial by its crawler tests),
  // so the continuation's crawl planner has nothing to ask. It goes on to the crawler tests and the
  // build, which reads the earlier runs' stored batches.
  it('goes on past a crawl the earlier runs finished, to the crawler tests and the build', async () => {
    const { result, ids, posts } = await drive({ crawlBatches: 0 }, T0, CONTINUATION);
    expect(result).toEqual({ status: 'finished' });
    expect(ids).toEqual([
      'resume',
      'claim',
      'discover',
      'crawl-1-post',
      'access-1-post',
      'access-1-wait-1',
      'access-1-poll-1',
      'access-1-read',
      'access-2-post',
      'render',
      'build',
      'persist',
      'emit',
      'finalize',
    ]);
    expect([...new Set(posts.map((p) => `${p.at.kind}:${p.at.batch}`))]).toEqual([
      'crawl:5',
      'access:5',
      'access:6',
    ]);
  });

  // The earlier runs tested stage 1's pages; stage 2 is the continuation's post step to plan.
  it('goes on to stage 2 when stage 1 plans nothing the earlier runs did not test', async () => {
    const stage1Done = (at: BatchAt): PostOutput | undefined =>
      at.kind === 'access' && at.stage === 1 ? { status: 'none', why: 'done' } : undefined;
    const continued = await drive(
      { crawlBatches: 0, stage2: true, post: stage1Done },
      T0,
      CONTINUATION,
    );
    expect(continued.ids).toContain('access-2-read');
    expect(continued.posts.map((p) => `${p.at.kind}:${p.at.batch}:${p.at.stage}`)).toEqual([
      'crawl:5:null',
      'access:5:1',
      'access:5:2',
    ]);
    // A first run's stage 1 that plans nothing ends the crawler tests, as before.
    const first = await drive({ stage2: true, post: stage1Done });
    expect(first.ids.filter((id) => id.startsWith('access-'))).toEqual(['access-1-post']);
  });

  // R1 step 5, the release rule: a check is measured under one worker release. The continuation
  // holds its batches to the release the earlier runs' batches name, which resume reads.
  it('a continuation whose first batch comes from another release than the earlier runs’ builds theirs', async () => {
    const { result, ids, requeues, posts, builds } = await drive(
      { resumeRelease: '0123456789ab' },
      T0,
      CONTINUATION,
    );
    expect(result).toEqual({ status: 'finished' });
    expect(ids.slice(-6)).toEqual(['crawl-1-read', ...BUILT_TAIL]);
    expect(posts.map((p) => p.at.batch)).toEqual([5]);
    expect(requeues).toEqual([]);
    expect(builds[0]).toMatchObject({ redeployed: true, release: '0123456789ab', pagesCrawled: 0 });
  });

  it('goes on when the continuation’s batches name the earlier runs’ release, or when resume names none', async () => {
    for (const resumeRelease of [RELEASE, null, undefined]) {
      const { result } = await drive({ resumeRelease }, T0, CONTINUATION);
      expect(result, String(resumeRelease)).toEqual({ status: 'finished' });
    }
  });

  it('still fails a first run whose crawl read no batch worker_unavailable', async () => {
    const { result } = await drive({ crawlBatches: 0 });
    expect(result).toEqual({ status: 'failed', reason: 'worker_unavailable' });
  });
});

describe('runCheck: step outputs', () => {
  it('every output of a whole run is under 4 KB as JSON', async () => {
    const { outputs } = await drive({ stage2: true });
    for (const [id, out] of outputs) {
      expect(Buffer.byteLength(JSON.stringify(out)), id).toBeLessThan(STEP_OUTPUT_BYTES);
    }
  });

  it('throws inside the step, naming it, when an output is 4 KB or more', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock);
    fake.steps.discover = async () =>
      ({ seeds: 1, sitemap_urls: 1, at: 0, junk: 'x'.repeat(STEP_OUTPUT_BYTES) }) as never;
    await expect(
      runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps),
    ).rejects.toThrow(/step discover returned \d+ bytes/);
  });
});

describe('runCheck: failures in build and persist', () => {
  it('a build step that fails is the check’s build_failed, non-retriably', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock);
    fake.steps.build = async () => {
      throw new Error('boom');
    };
    const run = runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps);
    await expect(run).rejects.toBeInstanceOf(NonRetriableError);
    await expect(run).rejects.toThrow('check failed: build_failed');
  });

  it('a persist step that fails is persist_failed', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock);
    fake.steps.persist = async () => {
      throw new Error('boom');
    };
    await expect(
      runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps),
    ).rejects.toThrow('check failed: persist_failed');
  });

  // F-330: the rows of a check past PIECES_PER_STEP pieces take further persist steps.
  it('a persist that leaves rows runs persist-1, persist-2, … from where it stopped, then emit', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock);
    const froms: (number | undefined)[] = [];
    fake.steps.persist = async (_e, from) => {
      froms.push(from);
      const at = from ?? 0;
      return at < 100 ? { written: false, next: at + 50 } : { written: true, next: null };
    };
    await runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps);
    expect(froms).toEqual([undefined, 50, 100]);
    const at = step.ids.indexOf('persist');
    expect(step.ids.slice(at, at + 4)).toEqual(['persist', 'persist-1', 'persist-2', 'emit']);
  });

  it('a persist that restarts from piece 0 says so, and every later step is told', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock);
    const calls: [number | undefined, boolean | undefined][] = [];
    fake.steps.persist = async (_e, from, restarted) => {
      calls.push([from, restarted]);
      if (calls.length === 1) return { written: false, next: 0, restarted: true };
      if (calls.length === 2) return { written: false, next: 1, restarted: true };
      return { written: true, next: null };
    };
    await runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps);
    expect(calls).toEqual([
      [undefined, undefined],
      [0, true],
      [1, true],
    ]);
  });

  it('a persist output with no `next`, as a release before stored it, ends the persist steps', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock);
    fake.steps.persist = async () => ({ written: true });
    await runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps);
    expect(step.ids.filter((id) => id.startsWith('persist'))).toEqual(['persist']);
  });

  it(`a check whose rows take more than PERSIST_STEPS_MAX further steps is persist_failed`, async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock);
    fake.steps.persist = async (_e, from) => ({ written: false, next: (from ?? 0) + 1 });
    await expect(
      runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps),
    ).rejects.toThrow('check failed: persist_failed');
    expect(step.ids.filter((id) => id.startsWith('persist'))).toHaveLength(1 + PERSIST_STEPS_MAX);
  });

  // Issue #574: a second big save waits while one is writing.
  it('a persist that waits its turn sleeps and asks again from the same piece, and carries its lease on', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock);
    const calls: unknown[][] = [];
    const answers: PersistOutput[] = [
      { written: false, next: 0, restarted: false, waiting: true },
      { written: false, next: 0, restarted: false, waiting: true },
      { written: false, next: 50, restarted: false, lease: 1_234 },
      { written: true, next: null },
    ];
    fake.steps.persist = async (_e, ...rest) => {
      calls.push([clock.now, ...rest]);
      return answers.shift()!;
    };
    await runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps);
    const at = step.ids.indexOf('persist');
    expect(step.ids.slice(at, at + 7)).toEqual([
      ...['persist', 'persist-wait-1', 'persist-1', 'persist-wait-2', 'persist-2'],
      ...['persist-3', 'emit'],
    ]);
    expect(calls.map(([, ...rest]) => rest)).toEqual([
      [],
      [0, false, undefined],
      [0, false, undefined],
      [50, false, 1_234],
    ]);
    const [first, second] = calls.map(([now]) => now as number);
    expect(second! - first!).toBeGreaterThanOrEqual(SAVE_WAIT_S * 1000);
  });

  it('a persist still waiting after SAVE_WAITS_MAX sleeps is persist_failed', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock);
    fake.steps.persist = async () => ({ written: false, next: 0, waiting: true });
    await expect(
      runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps),
    ).rejects.toThrow('check failed: persist_failed');
    expect(step.ids.filter((id) => id.startsWith('persist-wait-'))).toHaveLength(SAVE_WAITS_MAX);
  });

  it('the waits are not counted against PERSIST_STEPS_MAX', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock);
    let n = 0;
    fake.steps.persist = async (_e, from = 0) => {
      n += 1;
      if (n <= SAVE_WAITS_MAX) return { written: false, next: from, waiting: true };
      return from < PERSIST_STEPS_MAX
        ? { written: false, next: from + 1 }
        : { written: true, next: null };
    };
    await runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps);
    expect(n).toBe(SAVE_WAITS_MAX + PERSIST_STEPS_MAX + 1);
    expect(step.ids).toContain('emit');
  });

  it('a CheckFailure keeps its own reason', async () => {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock);
    fake.steps.build = async () => {
      throw new CheckFailure('worker_redeployed');
    };
    await expect(
      runCheck({ event: { data: EVENT }, step: step.tools, runId: 'r' }, fake.steps),
    ).rejects.toThrow('check failed: worker_redeployed');
  });
});

describe('runCheck: replays (Inngest re-runs the function for every step)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * Inngest's model: each invocation runs the function from the top; a step already run returns its
   * recorded output without running, and the first new step runs, is recorded, and ends the
   * invocation. The SDK ends it by never settling that step's promise, not by throwing, so code
   * around a step (a try/catch) sees nothing. Between invocations the system clock moves by `move`
   * ms: code that read it outside a step would branch differently from one invocation to the next.
   * The fakes keep their own clock, moved only by a sleep the first time it runs, so their outputs
   * are the same in every case.
   */
  async function replayed(move: number, extra: Script = {}) {
    vi.useFakeTimers({ toFake: ['Date'] });
    const clock = { now: T0 };
    const memo = new Map<string, unknown>();
    const order: string[] = [];
    const sent: unknown[] = [];
    let i = 0;
    const fake = fakeSteps(clock, {
      stage2: true,
      // Two batches run past their first polls, so the deadline is compared on every replay.
      poll: (at) => (at.batch <= 2 && i++ % 3 < 2 ? 'running' : 'done'),
      ...extra,
    });
    for (let invocation = 0; invocation < 500; invocation++) {
      vi.setSystemTime(T0 + invocation * move);
      let ended!: () => void;
      const newStep = new Promise<'new step'>((resolve) => (ended = () => resolve('new step')));
      const record = (id: string, value: unknown) => {
        memo.set(id, value);
        order.push(id);
        ended();
        return new Promise<never>(() => {});
      };
      const tools: CheckStepTools = {
        run: async (id, fn) =>
          memo.has(id)
            ? (memo.get(id) as never)
            : record(id, JSON.parse(JSON.stringify(await fn()))),
        sleep: async (id, ms) => {
          if (memo.has(id)) return;
          clock.now += ms;
          return record(id, null);
        },
        sendEvent: async (id, payload) => {
          if (memo.has(id)) return;
          sent.push(payload);
          return record(id, null);
        },
      };
      const outcome = await Promise.race([
        runCheck({ event: { data: EVENT }, step: tools, runId: 'r' }, fake.steps),
        newStep,
      ]);
      if (outcome !== 'new step') return { order, result: outcome, memo, sent };
    }
    throw new Error('the run did not end');
  }

  it('gives the same step ids whatever the system clock reads between invocations', async () => {
    const still = await replayed(0);
    const moving = await replayed(3_600_000);
    expect(still.order).toContain('crawl-1-poll-3');
    expect(moving.order).toEqual(still.order);
    expect(moving.result).toEqual({ status: 'finished' });
  });

  // R1: the continuation's time is the defer step's recorded output, not a clock read in the run.
  it('sends the continuation at the defer step’s recorded time whatever the system clock reads', async () => {
    const build: BuildOutput = {
      status: 'partial',
      pages: 100,
      fixes: 3,
      defer: { continuation: 1, resumeInMs: 3_600_000 },
    };
    const still = await replayed(0, { build });
    const moving = await replayed(3_600_000, { build });
    expect(moving.result).toEqual({ status: 'deferred' });
    expect(moving.order).toEqual(still.order);
    expect(moving.order.slice(-2)).toEqual(['defer', 'continue']);
    expect(moving.sent).toEqual(still.sent);
    const until = (moving.memo.get('defer') as { until: number }).until;
    expect(moving.sent).toMatchObject([{ ts: until }]);
  });
});

describe('failureReasonOf', () => {
  it('reads a CheckFailure’s reason from its message, as a step error carries it', () => {
    const thrown = new CheckFailure('worker_redeployed');
    const serialised = Object.assign(new Error(thrown.message), { name: thrown.name });
    expect(failureReasonOf(thrown)).toBe('worker_redeployed');
    expect(failureReasonOf(serialised)).toBe('worker_redeployed');
  });

  it('reads a worker request failure as worker_unavailable, anything else as internal', () => {
    expect(failureReasonOf(Object.assign(new Error('x'), { name: 'WorkerError' }))).toBe(
      'worker_unavailable',
    );
    expect(failureReasonOf(new Error('check failed: not a reason'))).toBe('internal');
    expect(failureReasonOf(new Error('https://example.com/secret broke'))).toBe('internal');
    expect(failureReasonOf('string')).toBe('internal');
  });

  it('a CheckFailure is not retried by Inngest', () => {
    const e = new CheckFailure('paused');
    expect(e).toBeInstanceOf(NonRetriableError);
    expect(e.name).toBe('NonRetriableError');
  });
});

/** What the serve route sends Inngest at sync for a function: the SDK's own config. */
function configOf(fn: unknown) {
  return (
    fn as {
      getConfig(o: { baseUrl: URL; appPrefix: string }): Record<string, unknown>[];
    }
  ).getConfig({
    baseUrl: new URL('https://example.com/api/webhooks/inngest'),
    appPrefix: inngest.id,
  });
}

// Row 17: a check that took a full render asks for it, waits for its end, and builds from it when it
// merged; at the timeout it builds from its sample.
describe('runCheck: a full render (row 17)', () => {
  async function withFullRender(done: { data: { checkId: string; merged: boolean } } | null) {
    const clock = { now: T0 };
    const step = fakeStep(clock);
    const fake = fakeSteps(clock, { fullRender: true });
    const builtWith: RunSoFar[] = [];
    const build = fake.steps.build;
    fake.steps.build = async (e, so) => {
      builtWith.push(so);
      return build(e, so);
    };
    const waits: { id: string; opts: unknown }[] = [];
    const result = await runCheck(
      {
        event: { data: EVENT },
        step: {
          ...step.tools,
          waitForFullRender: async (id, opts) => {
            step.ids.push(id);
            waits.push({ id, opts });
            return done;
          },
        },
        runId: 'run-1',
      },
      fake.steps,
    );
    return { result, ids: step.ids, events: step.events, waits, builtWith };
  }

  it('asks for it after the render step, waits for its end, and builds from it when it merged', async () => {
    const r = await withFullRender({ data: { checkId: EVENT.checkId, merged: true } });
    expect(r.result).toEqual({ status: 'finished' });
    const at = r.ids.indexOf('render');
    expect(r.ids.slice(at, at + 4)).toEqual(['render', 'full-render', 'full-render-done', 'build']);
    expect(r.events.find((e) => e.id === 'full-render')).toEqual({
      id: 'full-render',
      payload: {
        id: `check-render-full:${EVENT.checkId}`,
        name: 'check.render-full.requested',
        data: { ...EVENT, ...SITE_OF_EVENT },
      },
    });
    expect(r.waits).toEqual([
      {
        id: 'full-render-done',
        opts: {
          event: 'check.render-full.done',
          timeout: `${FULL_RENDER_WAIT_S}s`,
          if: 'event.data.checkId == async.data.checkId',
        },
      },
    ]);
    expect(r.builtWith[0]!.fullRendered).toBe(true);
  });

  it('builds from the sample when the full render did not merge, or the wait timed out', async () => {
    for (const done of [{ data: { checkId: EVENT.checkId, merged: false } }, null]) {
      const r = await withFullRender(done);
      expect(r.result).toEqual({ status: 'finished' });
      expect(r.builtWith[0]!.fullRendered).toBe(false);
    }
  });

  // R1 meets row 17: a continuation would decide the full render again, and could take one the first
  // run gave back, or give back one the first run used. So a continuation never carries it: a run
  // that took the full render is not deferred (the build step's rule), and one that did not gave
  // its use back.
  it('a deferred check’s continuation carries no full render', async () => {
    const defer: BuildOutput = {
      status: 'partial',
      pages: 50,
      fixes: 1,
      defer: { continuation: 1, resumeInMs: 3_600_000 },
    };
    const { events } = await drive({ build: defer }, T0, { ...EVENT, fullRender: true });
    const sent = events.at(-1)!.payload as { data: CheckRequested };
    expect(sent.data.continuation).toEqual({ n: 1, firstBatch: 4 });
    expect('fullRender' in sent.data).toBe(false);
  });

  it('asks for none when the render step did not take one', async () => {
    const { ids } = await drive();
    expect(ids).not.toContain('full-render');
  });
});

describe('createCheckFn (D3)', () => {
  const noSteps = () => fakeSteps({ now: T0 }).steps;
  const noFail = async () => ({ failed: false }) as const;

  it('declares the D3 options', () => {
    const [main] = configOf(createCheckFn(noSteps, noFail, {}));
    expect(main).toMatchObject({
      id: `${inngest.id}-${CHECK_FN_ID}`,
      triggers: [{ event: 'check.requested' }],
      concurrency: [{ key: 'event.data.siteId', limit: 1 }, { limit: 16 }],
      timeouts: { finish: '7420s' },
      cancel: [{ event: 'check.cancel.requested', if: 'event.data.checkId == async.data.checkId' }],
    });
    expect(PACE.finishS).toBe(7420);
    // F-260: no function idempotency, so a check's retry run can start (one event id a retry).
    expect(main!.idempotency).toBeUndefined();
    expect(main!.rateLimit).toBeUndefined();
    expect((main!.steps as Record<string, { retries: unknown }>).step!.retries).toEqual({
      attempts: 2,
    });
  });

  it('reads the account-wide limit from INNGEST_CHECK_CONCURRENCY under the plan cap', () => {
    const limitOf = (v: string) =>
      (
        configOf(createCheckFn(noSteps, noFail, { INNGEST_CHECK_CONCURRENCY: v }))[0]!
          .concurrency as {
          limit: number;
        }[]
      )[1]!.limit;
    expect(limitOf('1')).toBe(1);
    expect(limitOf('50')).toBe(50);
    expect(limitOf('500')).toBe(100);
  });

  it('onFailure fails the check with the error’s reason through `fail` alone, and sends check.failed', async () => {
    const calls: unknown[] = [];
    // onFailure builds no step bodies (correctness 1): `steps` throws if it is called.
    const fn = createCheckFn(
      () => {
        throw new Error('onFailure built the step bodies');
      },
      async (checkId, reason) => {
        calls.push([checkId, reason]);
        return { failed: true, siteId: DB_SITE };
      },
      {},
    ) as unknown as {
      onFailureFn: (ctx: unknown) => Promise<void>;
    };
    const step = fakeStep({ now: T0 });
    await fn.onFailureFn({
      event: { data: { event: { data: EVENT } } },
      error: Object.assign(new Error('check failed: worker_redeployed'), {
        name: 'NonRetriableError',
      }),
      step: step.tools,
    });
    expect(calls).toEqual([[EVENT.checkId, 'worker_redeployed']]);
    expect(step.events).toEqual([
      {
        id: 'emit-failed',
        payload: {
          id: `check-failed:${EVENT.checkId}`,
          name: 'check.failed',
          data: { checkId: EVENT.checkId, siteId: DB_SITE, reason: 'worker_redeployed' },
        },
      },
    ]);
  });
});

describe('createCheckFn: a failure of ours reaches the error tracker (note 084)', () => {
  async function failWith(
    error: Error,
    failed: FailOutput = { failed: true, siteId: DB_SITE },
    withReport = true,
    runId: string | null = 'run-cc39',
  ) {
    const reports: CheckFailureReport[] = [];
    const fn = createCheckFn(
      () => {
        throw new Error('onFailure built the step bodies');
      },
      async () => failed,
      {},
      withReport ? async (r) => void reports.push(r) : undefined,
    ) as unknown as { onFailureFn: (ctx: unknown) => Promise<void> };
    const step = fakeStep({ now: T0 });
    await fn.onFailureFn({
      event: { data: { event: { data: EVENT }, ...(runId === null ? {} : { run_id: runId }) } },
      error,
      step: step.tools,
    });
    return { reports, ids: step.ids };
  }

  // the error the 2,000-page check's build step ended on, three times (staging, cc39c3dd)
  const timeout = () => new Error('HTTP 504 FUNCTION_INVOCATION_TIMEOUT');

  it('reports an internal failure, in a step of its own, after the check is failed', async () => {
    const { reports, ids } = await failWith(timeout());
    expect(reports).toEqual([
      {
        checkId: EVENT.checkId,
        runId: 'run-cc39',
        reason: 'internal',
        error: { name: 'Error', message: 'HTTP 504 FUNCTION_INVOCATION_TIMEOUT' },
      },
    ]);
    expect(ids).toEqual(['fail', 'report-failure', 'emit-failed']);
  });

  // the failure event names the run, not the step: the run's trace in Inngest names the step
  it('reports the failed run, by which its trace names the step that failed', async () => {
    const { reports } = await failWith(timeout(), undefined, true, 'run-0b0e');
    expect(reports.map((r) => r.runId)).toEqual(['run-0b0e']);
  });

  it('reports a null run when the failure event names none', async () => {
    const { reports } = await failWith(timeout(), undefined, true, null);
    expect(reports.map((r) => r.runId)).toEqual([null]);
  });

  for (const reason of REPORTED_FAILURES) {
    it(`reports ${reason}`, async () => {
      const { reports } = await failWith(new CheckFailure(reason));
      expect(reports.map((r) => r.reason)).toEqual([reason]);
    });
  }

  const unreported = FAILURE_REASONS.filter((r) => !REPORTED_FAILURES.includes(r));
  it('leaves out the failures that are the site’s or the queue’s, not the pipeline’s', () => {
    expect([...REPORTED_FAILURES].sort()).toEqual(['build_failed', 'internal', 'persist_failed']);
    expect(unreported.length).toBe(FAILURE_REASONS.length - 3);
  });
  for (const reason of unreported) {
    it(`does not report ${reason}`, async () => {
      const { reports, ids } = await failWith(new CheckFailure(reason));
      expect(reports).toEqual([]);
      expect(ids).not.toContain('report-failure');
    });
  }

  it('reports nothing for a check that was no longer running', async () => {
    const { reports } = await failWith(timeout(), { failed: false });
    expect(reports).toEqual([]);
  });

  it('runs as before with no reporter given', async () => {
    const { reports, ids } = await failWith(timeout(), undefined, false);
    expect(reports).toEqual([]);
    expect(ids).toEqual(['fail', 'emit-failed']);
  });
});

describe('createCheckCancelledFn (finding 4)', () => {
  it('triggers on the function_id the SDK gives checkFn, as its own onFailure handler does', () => {
    // The SDK builds checkFn's failure handler with a trigger on inngest/function.failed filtered to
    // checkFn's function_id; inngest/function.cancelled carries the same function_id.
    const [, failure] = configOf(
      createCheckFn(
        () => fakeSteps({ now: T0 }).steps,
        async () => ({ failed: false }) as const,
        {},
      ),
    );
    const sdkFilter = (failure!.triggers as { expression: string }[])[0]!.expression;
    const [cancelled] = configOf(createCheckCancelledFn(async () => null));
    expect(cancelled!.triggers).toEqual([
      { event: 'inngest/function.cancelled', expression: sdkFilter },
    ]);
    expect(sdkFilter).toBe(`event.data.function_id == '${inngest.id}-${CHECK_FN_ID}'`);
  });

  async function cancel(
    failed: { checkId: string; siteId: string } | null,
    data: Record<string, unknown> = { run_id: 'run-9', function_id: 'x' },
  ) {
    const runs: CancelledRun[] = [];
    const fn = createCheckCancelledFn(async (run) => {
      runs.push(run);
      return failed;
    }) as unknown as { fn: (ctx: unknown) => Promise<unknown> };
    const step = fakeStep({ now: T0 });
    const out = await fn.fn({ event: { data }, step: step.tools });
    return { runs, out, events: step.events };
  }

  it('fails the run’s check canceled and sends check.failed', async () => {
    const { events } = await cancel({ checkId: EVENT.checkId, siteId: EVENT.siteId });
    expect(events.map((e) => e.payload)).toEqual([
      {
        id: `check-failed:${EVENT.checkId}`,
        name: 'check.failed',
        data: { checkId: EVENT.checkId, siteId: EVENT.siteId, reason: 'canceled' },
      },
    ]);
  });

  it('names the check by the triggering event’s checkId when the payload carries it (correctness 2)', async () => {
    // Inngest's system-event reference documents `data.event`, the event that triggered the run; the
    // SDK's type for inngest/function.cancelled leaves it out.
    const { runs } = await cancel(null, {
      run_id: 'run-9',
      function_id: 'x',
      event: { name: 'check.requested', data: EVENT },
    });
    expect(runs).toEqual([{ checkId: EVENT.checkId, runId: 'run-9' }]);
  });

  it('falls back to the run id when the payload has no check id it can read as a uuid', async () => {
    const shapes: Record<string, unknown>[] = [
      { run_id: 'run-9', function_id: 'x' },
      { run_id: 'run-9', function_id: 'x', event: null },
      { run_id: 'run-9', function_id: 'x', event: 'check.requested' },
      { run_id: 'run-9', function_id: 'x', event: { data: null } },
      { run_id: 'run-9', function_id: 'x', event: { data: { checkId: 42 } } },
      { run_id: 'run-9', function_id: 'x', event: { data: { checkId: 'not-a-uuid' } } },
      {
        run_id: 'run-9',
        function_id: 'x',
        event: { data: { checkId: `${EVENT.checkId}' or true` } },
      },
    ];
    for (const data of shapes) {
      const { runs } = await cancel(null, data);
      expect(runs, JSON.stringify(data)).toEqual([{ checkId: null, runId: 'run-9' }]);
    }
  });

  it('sends nothing when no check moved', async () => {
    const { events, out } = await cancel(null);
    expect(events).toEqual([]);
    expect(out).toEqual({ failed: false });
  });
});
