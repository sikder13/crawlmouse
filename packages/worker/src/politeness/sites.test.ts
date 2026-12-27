import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { systemClock } from '../clock.js';
import { MAX_BACKOFF_GAP_MS, START_GAP_MS } from './limiter.js';
import type { PaceSignal } from './pace.js';
import { MAX_WAIT_MS, STOP_AFTER_429S, STOP_COOLDOWN_MS, Sites, type StopClass } from './sites.js';

beforeEach(() => vi.useFakeTimers({ now: 5_000_000 }));
afterEach(() => vi.useRealTimers());

describe('Sites: stop rules', () => {
  it('stops a site on its STOP_AFTER_429S-th 429 in a row, not the one before', () => {
    const sites = new Sites(systemClock);
    for (let i = 1; i < STOP_AFTER_429S; i++) sites.record429('example.com', 'crawl');
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
    sites.record429('example.com', 'crawl');
    expect(sites.stopOf('example.com', 'crawl')).toMatchObject({
      reason: 'six_consecutive_429_responses',
    });
  });

  it('ends the run of 429s on any other answer', () => {
    const sites = new Sites(systemClock);
    for (let i = 1; i < STOP_AFTER_429S; i++) sites.record429('example.com', 'crawl');
    sites.recordAnswer('example.com', 'crawl');
    for (let i = 1; i < STOP_AFTER_429S; i++) sites.record429('example.com', 'crawl');
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
  });

  it('slows the site on each 429, to at most MAX_BACKOFF_GAP_MS, and keeps it slowed', () => {
    const sites = new Sites(systemClock);
    const gaps = [];
    for (let i = 1; i < STOP_AFTER_429S; i++) {
      sites.record429('example.com', 'crawl');
      gaps.push(sites.limiter('example.com').gapMs());
    }
    expect(gaps).toEqual([1_000, 2_000, 4_000, 5_000, 5_000].slice(0, STOP_AFTER_429S - 1));
    expect(Math.max(...gaps)).toBe(MAX_BACKOFF_GAP_MS);
    sites.recordAnswer('example.com', 'crawl');
    expect(sites.limiter('example.com').gapMs()).toBe(MAX_BACKOFF_GAP_MS);
  });

  it('stops on four consecutive challenged pages, and a served page resets the run', () => {
    const sites = new Sites(systemClock);
    for (const challenged of [true, true, true, false, true, true, true]) {
      sites.recordPage('example.com', 'crawl', challenged);
    }
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
    sites.recordPage('example.com', 'crawl', true);
    expect(sites.stopOf('example.com', 'crawl')).toMatchObject({
      reason: 'four_consecutive_challenged_pages',
    });
  });

  it('keeps sites apart: a stop on one does not touch another', () => {
    const sites = new Sites(systemClock);
    for (let i = 0; i < STOP_AFTER_429S; i++) sites.record429('a.example', 'crawl');
    expect(sites.stopOf('b.example', 'crawl')).toBeNull();
  });

  it('lifts a stop after the cooldown and starts the counts again', () => {
    const sites = new Sites(systemClock);
    for (let i = 0; i < STOP_AFTER_429S; i++) sites.record429('example.com', 'crawl');
    vi.advanceTimersByTime(STOP_COOLDOWN_MS - 1);
    expect(sites.stopOf('example.com', 'crawl')).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
    sites.record429('example.com', 'crawl');
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
  });
});

describe('Sites: memory', () => {
  it('forgets an idle site, but never a stopped one', () => {
    const sites = new Sites(systemClock);
    sites.limiter('idle.example');
    for (let i = 0; i < STOP_AFTER_429S; i++) sites.record429('stopped.example', 'crawl');
    vi.advanceTimersByTime(61_000);
    sites.sweep(null);
    expect(Object.keys(sites.requestsPerSite())).toEqual(['stopped.example']);
  });

  it('holds a site with a long gap until that gap has passed, so pacing survives forgetting', () => {
    const sites = new Sites(systemClock);
    sites.limiter('slow.example').raiseGapMs(90_000);
    vi.advanceTimersByTime(61_000);
    sites.sweep(null);
    expect(Object.keys(sites.requestsPerSite())).toEqual(['slow.example']);
    vi.advanceTimersByTime(29_000);
    sites.sweep(null);
    expect(Object.keys(sites.requestsPerSite())).toEqual([]);
  });

  it('holds a site a running batch has used, however idle, and forgets it once that batch is over', () => {
    const sites = new Sites(systemClock);
    const batchStart = Date.now();
    sites.limiter('read.example').raiseGapMs(5_000);
    vi.advanceTimersByTime(61_000);
    sites.sweep(batchStart);
    expect(sites.limiter('read.example').gapMs()).toBe(5_000);
    vi.advanceTimersByTime(61_000);
    sites.sweep(null);
    expect(Object.keys(sites.requestsPerSite())).toEqual([]);
  });

  it('holds a site a second batch uses again, though an earlier one made it', () => {
    const sites = new Sites(systemClock);
    sites.limiter('again.example').raiseGapMs(5_000);
    vi.advanceTimersByTime(1_000);
    const secondBatch = Date.now();
    sites.limiter('again.example');
    vi.advanceTimersByTime(61_000);
    sites.sweep(secondBatch);
    expect(Object.keys(sites.requestsPerSite())).toEqual(['again.example']);
  });

  it('forgets a site last used before the oldest running batch began', () => {
    const sites = new Sites(systemClock);
    sites.limiter('before.example');
    vi.advanceTimersByTime(1);
    const batchStart = Date.now();
    vi.advanceTimersByTime(61_000);
    sites.sweep(batchStart);
    expect(Object.keys(sites.requestsPerSite())).toEqual([]);
  });
});

describe('Sites: a stop is kept per class (R3b, e1 note 031)', () => {
  it('the crawler tests’ stop does not stop our crawl, nor the crawl’s the tests', () => {
    const sites = new Sites(systemClock);
    for (let i = 0; i < STOP_AFTER_429S; i++) sites.record429('example.com', 'tests', '0');
    expect(sites.stopOf('example.com', 'tests')).toMatchObject({
      reason: 'six_consecutive_429_responses',
    });
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
    const other = new Sites(systemClock);
    for (let i = 0; i < STOP_AFTER_429S; i++) other.record429('example.com', 'crawl', '0');
    expect(other.stopOf('example.com', 'crawl')).not.toBeNull();
    expect(other.stopOf('example.com', 'tests')).toBeNull();
  });

  it('each class keeps its own run: an answer to one does not end the other’s, and challenged pages too', () => {
    const sites = new Sites(systemClock);
    for (let i = 1; i < STOP_AFTER_429S; i++) sites.record429('example.com', 'tests', '0');
    sites.recordAnswer('example.com', 'crawl');
    sites.record429('example.com', 'tests', '0');
    expect(sites.stopOf('example.com', 'tests')).not.toBeNull();
    for (let i = 0; i < 4; i++) sites.recordPage('example.com', 'tests', true);
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
  });

  it('the pace is the site’s: a 429 to the tests still slows our crawl', () => {
    const sites = new Sites(systemClock);
    const before = sites.limiter('example.com').gapMs();
    sites.record429('example.com', 'tests', '0');
    expect(sites.limiter('example.com').gapMs()).toBeGreaterThan(before);
  });
});

/** Schedules `n` instant requests at a site, runs the clock out, and returns their start times. */
async function startsAt(sites: Sites, key: string, n: number): Promise<number[]> {
  const starts: number[] = [];
  const done = Array.from({ length: n }, () =>
    sites.limiter(key).schedule(async () => void starts.push(Date.now())),
  );
  await vi.runAllTimersAsync();
  await Promise.all(done);
  return starts;
}
const gaps = (starts: number[]) => starts.slice(1).map((t, i) => t - starts[i]!);

describe('Sites: the pace follows how the site answers (E-3)', () => {
  const record = (sites: Sites, key: string, signal: PaceSignal, n = 1) => {
    for (let i = 0; i < n; i++) sites.recordPace(key, signal);
  };

  it('waits a struggling site out for its Retry-After, then goes on at twice the gap', async () => {
    const sites = new Sites(systemClock);
    const t0 = Date.now();
    sites.recordPace('example.com', 'struggling', '30');
    const [first, second] = await startsAt(sites, 'example.com', 2);
    expect(first).toBe(t0 + 30_000);
    expect(second! - first!).toBe(2 * START_GAP_MS);
  });

  it('waits no longer than MAX_WAIT_MS, and not at all without a Retry-After', async () => {
    const long = new Sites(systemClock);
    const t0 = Date.now();
    long.recordPace('example.com', 'struggling', '3600');
    expect((await startsAt(long, 'example.com', 1))[0]).toBe(t0 + MAX_WAIT_MS);
    const none = new Sites(systemClock);
    const t1 = Date.now();
    none.recordPace('example.com', 'struggling');
    expect((await startsAt(none, 'example.com', 1))[0]).toBe(t1);
  });

  it('a struggling site does not slow another', () => {
    const sites = new Sites(systemClock);
    record(sites, 'well.example', 'fast', 100);
    record(sites, 'bad.example', 'struggling', 4);
    sites.record429('bad.example', 'crawl', '30');
    expect(sites.limiter('bad.example').gapMs()).toBe(MAX_BACKOFF_GAP_MS);
    expect(sites.limiter('well.example').gapMs()).toBe(200);
    expect(sites.limiter('new.example').gapMs()).toBe(START_GAP_MS);
  });

  it('a redirect neither counts towards the run of fast answers nor ends it; another answer ends it', () => {
    const sites = new Sites(systemClock);
    record(sites, 'example.com', 'fast', 4);
    record(sites, 'example.com', 'none');
    expect(sites.limiter('example.com').gapMs()).toBe(START_GAP_MS);
    record(sites, 'example.com', 'fast');
    expect(sites.limiter('example.com').gapMs()).toBe(450);
    record(sites, 'example.com', 'fast', 4);
    record(sites, 'example.com', 'other');
    record(sites, 'example.com', 'fast');
    expect(sites.limiter('example.com').gapMs()).toBe(450);
  });

  it('does not count towards a stop: a site that only struggles is slowed, not stopped', () => {
    const sites = new Sites(systemClock);
    record(sites, 'example.com', 'struggling', 3 * STOP_AFTER_429S);
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
  });
});

describe('Sites: a continuation’s pace (R1, owner choice (a))', () => {
  it('holds however well the site answers', () => {
    const sites = new Sites(systemClock);
    sites.pace('example.com', 850);
    for (let i = 0; i < 100; i++) sites.recordPace('example.com', 'fast');
    expect(sites.limiter('example.com').gapMs()).toBe(850);
  });

  it('starts a site posted with a pace at that gap between request starts', async () => {
    const sites = new Sites(systemClock);
    sites.pace('example.com', 2_000);
    expect(gaps(await startsAt(sites, 'example.com', 4))).toEqual([2_000, 2_000, 2_000]);
  });

  it('a site posted without one starts at the floor, as before', async () => {
    const sites = new Sites(systemClock);
    expect(gaps(await startsAt(sites, 'example.com', 4))).toEqual([
      START_GAP_MS,
      START_GAP_MS,
      START_GAP_MS,
    ]);
  });

  it('paces only the site it names', async () => {
    const sites = new Sites(systemClock);
    sites.pace('a.example', 2_000);
    expect(sites.limiter('b.example').gapMs()).toBe(START_GAP_MS);
  });

  it('never lowers a larger gap: a Crawl-delay or a 429 back-off wins, before or after it', () => {
    const delayFirst = new Sites(systemClock);
    delayFirst.limiter('example.com').raiseGapMs(5_000);
    delayFirst.pace('example.com', 1_000);
    expect(delayFirst.limiter('example.com').gapMs()).toBe(5_000);

    const delayAfter = new Sites(systemClock);
    delayAfter.pace('example.com', 1_000);
    delayAfter.limiter('example.com').raiseGapMs(5_000);
    expect(delayAfter.limiter('example.com').gapMs()).toBe(5_000);

    const backedOff = new Sites(systemClock);
    for (let i = 0; i < 4; i++) backedOff.record429('example.com', 'crawl', '0');
    backedOff.pace('example.com', 1_000);
    expect(backedOff.limiter('example.com').gapMs()).toBe(MAX_BACKOFF_GAP_MS);

    // A 429 after the pace slows the site from the paced gap, not from the floor.
    const pacedThen429 = new Sites(systemClock);
    pacedThen429.pace('example.com', 1_000);
    pacedThen429.record429('example.com', 'crawl', '0');
    expect(pacedThen429.limiter('example.com').gapMs()).toBe(2_000);
  });

  it('never brings a 429’s wait forward: the next start still waits for its Retry-After', async () => {
    const sites = new Sites(systemClock);
    const t0 = Date.now();
    sites.record429('example.com', 'crawl', '30');
    sites.pace('example.com', 2_000);
    const [first, second] = await startsAt(sites, 'example.com', 2);
    expect(first).toBe(t0 + 30_000);
    expect(second! - first!).toBe(2_000);
  });

  it('leaves a stop in force', () => {
    const sites = new Sites(systemClock);
    for (let i = 0; i < STOP_AFTER_429S; i++) sites.record429('example.com', 'crawl', '0');
    sites.pace('example.com', 1_000);
    expect(sites.stopOf('example.com', 'crawl')).toMatchObject({
      reason: 'six_consecutive_429_responses',
    });
  });

  it('is held at the slowest pace a run of 429s reaches, MAX_BACKOFF_GAP_MS', () => {
    const sites = new Sites(systemClock);
    sites.pace('example.com', 60_000);
    expect(sites.limiter('example.com').gapMs()).toBe(MAX_BACKOFF_GAP_MS);
  });

  it('property: whatever else the site did, and whenever the pace came, the gap is never smaller with it', () => {
    type Op =
      | { kind: '429'; cls: StopClass; retryAfter: string | undefined }
      | { kind: 'answer'; cls: StopClass }
      | { kind: 'signal'; signal: PaceSignal; times: number }
      | { kind: 'delay'; ms: number };
    const op: fc.Arbitrary<Op> = fc.oneof(
      fc.record({
        kind: fc.constant('429' as const),
        cls: fc.constantFrom<StopClass>('crawl', 'tests'),
        retryAfter: fc.option(fc.integer({ min: 0, max: 120 }).map(String), { nil: undefined }),
      }),
      fc.record({
        kind: fc.constant('answer' as const),
        cls: fc.constantFrom<StopClass>('crawl', 'tests'),
      }),
      fc.record({
        kind: fc.constant('signal' as const),
        signal: fc.constantFrom<PaceSignal>('fast', 'struggling', 'none', 'other'),
        times: fc.integer({ min: 1, max: 40 }),
      }),
      fc.record({ kind: fc.constant('delay' as const), ms: fc.integer({ min: 0, max: 30_000 }) }),
    );
    const apply = (sites: Sites, o: Op) => {
      if (o.kind === '429') sites.record429('example.com', o.cls, o.retryAfter);
      else if (o.kind === 'answer') sites.recordAnswer('example.com', o.cls);
      else if (o.kind === 'signal')
        for (let i = 0; i < o.times; i++) sites.recordPace('example.com', o.signal);
      else sites.limiter('example.com').raiseGapMs(o.ms);
    };
    fc.assert(
      fc.property(
        fc.array(op, { maxLength: 12 }),
        fc.nat(),
        fc.integer({ min: 1, max: 20_000 }),
        (ops, at, pace) => {
          const cut = at % (ops.length + 1);
          const without = new Sites(systemClock);
          const withPace = new Sites(systemClock);
          ops.forEach((o, i) => {
            if (i === cut) withPace.pace('example.com', pace);
            apply(without, o);
            apply(withPace, o);
          });
          if (cut === ops.length) withPace.pace('example.com', pace);
          const gap = withPace.limiter('example.com').gapMs();
          expect(gap).toBeGreaterThanOrEqual(without.limiter('example.com').gapMs());
          expect(gap).toBeGreaterThanOrEqual(Math.min(pace, MAX_BACKOFF_GAP_MS));
        },
      ),
    );
  });
});
