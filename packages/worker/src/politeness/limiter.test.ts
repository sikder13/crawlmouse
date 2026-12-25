import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { systemClock } from '../clock.js';
import {
  FAST_RUN,
  MAX_BACKOFF_GAP_MS,
  MIN_GAP_MS,
  START_GAP_MS,
  SLOW_MEDIAN_MS,
  SLOW_WINDOW,
  SiteLimiter,
  medianOf,
} from './limiter.js';

// Fake timers drive the production clock (Date.now and setTimeout), so the limiter under test is
// the one that ships, with no test-only setting.

beforeEach(() => vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => vi.useRealTimers());

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Schedules `n` tasks that each take `durationMs`, runs the clock out, returns the start times. */
async function runTasks(
  limiter: SiteLimiter,
  n: number,
  durationMs: number | ((i: number) => number),
) {
  const starts: number[] = [];
  const done = Array.from({ length: n }, (_, i) =>
    limiter.schedule(async () => {
      starts.push(Date.now());
      await wait(typeof durationMs === 'number' ? durationMs : durationMs(i));
    }),
  );
  await vi.runAllTimersAsync();
  await Promise.all(done);
  return starts;
}

const gaps = (starts: number[]) => starts.slice(1).map((t, i) => t - starts[i]!);

describe('medianOf', () => {
  it('takes the middle, and the mean of the middle two for an even count', () => {
    expect(medianOf([3, 1, 2])).toBe(2);
    expect(medianOf([4, 1, 3, 2])).toBe(2.5);
    expect(medianOf([])).toBe(0);
  });
});

describe('SiteLimiter: the pace adapts to the site (E-3)', () => {
  const well = (limiter: SiteLimiter, n: number) => {
    for (let i = 0; i < n; i++) limiter.wentWell();
  };

  it('starts at 500 ms, and five fast answers in a row take 50 ms off, down to 200 ms', () => {
    const limiter = new SiteLimiter(systemClock);
    const seen = [limiter.gapMs()];
    for (let i = 0; i < 8; i++) {
      well(limiter, 4);
      expect(limiter.gapMs()).toBe(seen.at(-1));
      well(limiter, 1);
      seen.push(limiter.gapMs());
    }
    expect(seen).toEqual([500, 450, 400, 350, 300, 250, 200, 200, 200]);
  });

  it('starts a healthy site’s requests no faster than 5 in any second', async () => {
    const limiter = new SiteLimiter(systemClock);
    const starts: number[] = [];
    const done = Array.from({ length: 80 }, () =>
      limiter.schedule(async () => {
        starts.push(Date.now());
        limiter.wentWell();
      }),
    );
    await vi.runAllTimersAsync();
    await Promise.all(done);
    expect(gaps(starts)[0]).toBe(500);
    expect(Math.min(...gaps(starts))).toBe(200);
    for (let i = 5; i < starts.length; i++)
      expect(starts[i]! - starts[i - 5]!).toBeGreaterThanOrEqual(1000);
  });

  it('needs the five in a row: another answer between them starts the count again', () => {
    const limiter = new SiteLimiter(systemClock);
    well(limiter, FAST_RUN - 1);
    limiter.endFastRun();
    well(limiter, FAST_RUN - 1);
    expect(limiter.gapMs()).toBe(START_GAP_MS);
    limiter.struggled();
    well(limiter, FAST_RUN - 1);
    expect(limiter.gapMs()).toBe(2 * START_GAP_MS);
  });

  it('doubles the gap on each sign of struggling, up to 5 s, and comes back down a step at a time', () => {
    const limiter = new SiteLimiter(systemClock);
    const seen = Array.from({ length: 5 }, () => (limiter.struggled(), limiter.gapMs()));
    expect(seen).toEqual([1_000, 2_000, 4_000, 5_000, 5_000]);
    well(limiter, FAST_RUN);
    expect(limiter.gapMs()).toBe(4_950);
  });

  it('pushes the next start out from the last one when the site struggles', async () => {
    const limiter = new SiteLimiter(systemClock);
    const starts: number[] = [];
    const first = limiter.schedule(async () => {
      starts.push(Date.now());
      limiter.struggled();
    });
    const second = limiter.schedule(async () => void starts.push(Date.now()));
    await vi.runAllTimersAsync();
    await Promise.all([first, second]);
    expect(gaps(starts)).toEqual([1_000]);
  });

  it('never comes below a Crawl-delay, one shorter than the starting gap included', () => {
    for (const [delay, settles] of [
      [300, 300],
      [1_500, 1_500],
      [12_000, 12_000],
      [100, MIN_GAP_MS],
    ] as const) {
      const limiter = new SiteLimiter(systemClock);
      limiter.raiseGapMs(delay);
      expect(limiter.gapMs()).toBe(Math.max(START_GAP_MS, delay));
      well(limiter, 500);
      expect(limiter.gapMs()).toBe(settles);
    }
  });

  it('keeps a Crawl-delay past 5 s when the site struggles: neither doubled nor cut', () => {
    const limiter = new SiteLimiter(systemClock);
    limiter.raiseGapMs(12_000);
    limiter.struggled();
    expect(limiter.gapMs()).toBe(12_000);
  });

  it('property: whatever the site answers, the gap stays within its bounds', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('well', 'well', 'well', 'well', 'other', 'struggled'), {
          maxLength: 300,
        }),
        fc.integer({ min: 0, max: 30_000 }),
        (answers, delay) => {
          const limiter = new SiteLimiter(systemClock);
          limiter.raiseGapMs(delay);
          for (const a of answers) {
            if (a === 'well') limiter.wentWell();
            else if (a === 'other') limiter.endFastRun();
            else limiter.struggled();
            expect(limiter.gapMs()).toBeGreaterThanOrEqual(Math.max(200, delay));
            expect(limiter.gapMs()).toBeLessThanOrEqual(Math.max(MAX_BACKOFF_GAP_MS, delay));
          }
        },
      ),
    );
  });

  it('starts beside a request in flight 500 ms apart, on a site it had sped up that turned slow', async () => {
    const limiter = new SiteLimiter(systemClock);
    well(limiter, 100);
    expect(limiter.gapMs()).toBe(MIN_GAP_MS);
    const starts = await runTasks(limiter, SLOW_WINDOW + 10, 1_200);
    expect(limiter.maxInFlight).toBe(2);
    expect(Math.min(...gaps(starts))).toBeGreaterThanOrEqual(500);
  });
});

describe('SiteLimiter: 2 requests per second until the site has answered, measured between starts', () => {
  it('starts requests at least 500 ms apart when responses are instant', async () => {
    const starts = await runTasks(new SiteLimiter(systemClock), 10, 0);
    expect(Math.min(...gaps(starts))).toBe(START_GAP_MS);
  });

  it('spaces starts from the previous start, not from the previous response', async () => {
    // Each response takes 300 ms. Measured from the response the next start would be 800 ms later.
    const starts = await runTasks(new SiteLimiter(systemClock), 5, 300);
    expect(gaps(starts)).toEqual([500, 500, 500, 500]);
  });

  it('never starts more than 2 in any 1000 ms window, for any task durations (property)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 0, max: 2000 }), { minLength: 2, maxLength: 40 }),
        async (durations) => {
          const starts = await runTasks(
            new SiteLimiter(systemClock),
            durations.length,
            (i) => durations[i]!,
          );
          for (const g of gaps(starts)) expect(g).toBeGreaterThanOrEqual(START_GAP_MS);
          for (let i = 2; i < starts.length; i++)
            expect(starts[i]! - starts[i - 2]!).toBeGreaterThanOrEqual(1000);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('keeps one request in flight on a fast host', async () => {
    const limiter = new SiteLimiter(systemClock);
    await runTasks(limiter, 30, 100);
    expect(limiter.maxInFlight).toBe(1);
  });

  it('drops a queued task whose signal aborts, without using a start', async () => {
    const limiter = new SiteLimiter(systemClock);
    const controller = new AbortController();
    const ran: number[] = [];
    const a = limiter.schedule(async () => ran.push(1));
    const b = limiter.schedule(async () => ran.push(2), controller.signal);
    const c = limiter.schedule(async () => ran.push(3));
    controller.abort();
    await vi.runAllTimersAsync();
    expect(await b).toEqual({ ran: false });
    await Promise.all([a, c]);
    expect(ran).toEqual([1, 3]);
    expect(limiter.started).toBe(2);
  });
});

describe('SiteLimiter: a task with a deadline (review of the back-off, B1)', () => {
  /** Whether `p` has settled, without waiting on it. */
  const settled = (p: Promise<unknown>) => {
    let done = false;
    void p.then(() => (done = true));
    return () => done;
  };

  it('drops a task at once when another batch’s pause already holds the site past its deadline', async () => {
    const limiter = new SiteLimiter(systemClock);
    // Batch A: a request, then the site asks for 60 s, and A's retry waits for it.
    await limiter.schedule(async () => undefined);
    limiter.pauseUntil(Date.now() + 60_000);
    const retry = limiter.schedule(async () => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    // Batch B, with 10 s of its own time left, while the pump sleeps through A's pause.
    const b = limiter.schedule(async () => 'ran', undefined, Date.now() + 10_000);
    const bDone = settled(b);
    await vi.advanceTimersByTimeAsync(0);
    expect(bDone()).toBe(true);
    expect(await b).toEqual({ ran: false });
    await vi.runAllTimersAsync();
    expect(await retry).toEqual({ ran: true, value: undefined });
  });

  it('drops a queued task when a later pause makes it late, not when the pump wakes', async () => {
    const limiter = new SiteLimiter(systemClock);
    await limiter.schedule(async () => undefined);
    const keep = limiter.schedule(async () => 'kept');
    const late = limiter.schedule(async () => 'late', undefined, Date.now() + 30_000);
    const lateDone = settled(late);
    limiter.pauseUntil(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(lateDone()).toBe(true);
    expect(await late).toEqual({ ran: false });
    await vi.runAllTimersAsync();
    expect(await keep).toEqual({ ran: true, value: 'kept' });
  });

  it('still runs a task whose deadline the pause leaves room for', async () => {
    const limiter = new SiteLimiter(systemClock);
    await limiter.schedule(async () => undefined);
    limiter.pauseUntil(Date.now() + 5_000);
    const t = limiter.schedule(async () => 'ran', undefined, Date.now() + 10_000);
    await vi.runAllTimersAsync();
    expect(await t).toEqual({ ran: true, value: 'ran' });
  });
});

describe('SiteLimiter: Crawl-delay', () => {
  it('uses a raised gap between starts', async () => {
    const limiter = new SiteLimiter(systemClock);
    limiter.raiseGapMs(3000);
    expect(gaps(await runTasks(limiter, 4, 0))).toEqual([3000, 3000, 3000]);
  });

  it('never lowers the gap: 10 s stays 10 s after a smaller delay is applied', async () => {
    const limiter = new SiteLimiter(systemClock);
    limiter.raiseGapMs(10_000);
    limiter.raiseGapMs(1_000);
    limiter.raiseGapMs(Number.NaN);
    expect(limiter.gapMs()).toBe(10_000);
    expect(gaps(await runTasks(limiter, 3, 0))).toEqual([10_000, 10_000]);
  });

  it('a delay learned after the first start spaces the next start from that first start', async () => {
    const limiter = new SiteLimiter(systemClock);
    const starts: number[] = [];
    const first = limiter.schedule(async () => {
      starts.push(Date.now());
      limiter.raiseGapMs(5000);
    });
    const second = limiter.schedule(async () => void starts.push(Date.now()));
    await vi.runAllTimersAsync();
    await Promise.all([first, second]);
    expect(gaps(starts)).toEqual([5000]);
  });

  it('keeps one in flight whenever the gap is above the floor, even on a slow host', async () => {
    const limiter = new SiteLimiter(systemClock);
    limiter.raiseGapMs(600);
    await runTasks(limiter, SLOW_WINDOW + 10, 2000);
    expect(limiter.maxInFlight).toBe(1);
  });
});

describe('SiteLimiter: slow-host rule', () => {
  it('allows a second request in flight once the median of the last 20 exceeds 500 ms', async () => {
    const limiter = new SiteLimiter(systemClock);
    const starts = await runTasks(limiter, SLOW_WINDOW + 10, 2000);
    expect(limiter.maxInFlight).toBe(2);
    expect(Math.min(...gaps(starts))).toBeGreaterThanOrEqual(START_GAP_MS);
  });

  it('does not fire on a median of exactly 500 ms', async () => {
    const limiter = new SiteLimiter(systemClock);
    await runTasks(limiter, SLOW_WINDOW + 10, SLOW_MEDIAN_MS);
    expect(limiter.maxInFlight).toBe(1);
  });

  it('does not fire on fewer than 20 samples', async () => {
    const limiter = new SiteLimiter(systemClock);
    await runTasks(limiter, SLOW_WINDOW - 1, 5000);
    expect(limiter.maxInFlight).toBe(1);
  });
});

describe('SiteLimiter: idleness', () => {
  it('is idle only with nothing queued or running and no activity for the given time', async () => {
    const limiter = new SiteLimiter(systemClock);
    await runTasks(limiter, 1, 0);
    expect(limiter.idleFor(60_000)).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(limiter.idleFor(60_000)).toBe(true);
  });
});
