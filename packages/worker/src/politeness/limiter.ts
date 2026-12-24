import type { Clock } from '../clock.js';

/**
 * Request pacing for one site (one `Sites.keyOf` key: its registrable domain, or on a worker with
 * LAB_HOST_POLITENESS one lab host), shared by every batch in the process.
 *
 * - Request STARTS are at least `gapMs()` apart, measured start to start, never from a response.
 * - The gap adapts to the site (E-3). It starts at START_GAP_MS, 2 requests per second. Each
 *   FAST_RUN `wentWell` calls in a row shorten it by GAP_STEP_MS, down to MIN_GAP_MS, 5 per second.
 *   Each `struggled` call doubles it, up to MAX_BACKOFF_GAP_MS. `Sites.recordPace` makes the calls.
 * - A Crawl-delay raises the gap and the least it may come down to (`raiseGapMs`). That least is not
 *   lowered while the limiter lives, so two origins of one site that declare different delays get the
 *   larger one, however well the site answers.
 * - One request in flight, except under the slow-host rule: when the median latency of the last 20
 *   responses exceeds 500 ms and the gap is at most START_GAP_MS, two may be in flight. A start made
 *   while another request is in flight is at least START_GAP_MS after the last, so a slow host gets no
 *   more than 2 per second.
 * - A queued task whose signal aborts before it starts is dropped without using a start.
 */

/** The gap a site starts at. */
export const START_GAP_MS = 500;
/** The shortest gap a site that answers well comes down to. */
export const MIN_GAP_MS = 200;
export const GAP_STEP_MS = 50;
/** Fast, successful responses in a row that shorten the gap by one step. */
export const FAST_RUN = 5;
/** The longest gap a struggling site is brought to; a longer Crawl-delay is kept. */
export const MAX_BACKOFF_GAP_MS = 5_000;
export const SLOW_MEDIAN_MS = 500;
export const SLOW_WINDOW = 20;

export function medianOf(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export type Scheduled<T> = { ran: true; value: T } | { ran: false };

interface Waiting {
  start: () => void;
  /** The latest moment this task may start; past it, it is dropped rather than waited for. */
  latestAt?: number;
  drop: () => void;
}

export class SiteLimiter {
  private gap = START_GAP_MS;
  /** The least the gap may come down to: MIN_GAP_MS, or what `raiseGapMs` was last raised to. */
  private leastGap = MIN_GAP_MS;
  private fastRun = 0;
  private nextStartAt = 0;
  private lastStartAt: number | null = null;
  private inFlight = 0;
  private startedCount = 0;
  private maxInFlightSeen = 0;
  private latencies: number[] = [];
  private slow = false;
  private pumping = false;
  private readonly queue: Waiting[] = [];
  private lastActivityAt: number;

  constructor(private readonly clock: Clock) {
    this.lastActivityAt = clock.now();
  }

  gapMs(): number {
    return this.gap;
  }

  /**
   * Holds the gap at `ms` or more from now on: a Crawl-delay, or a continuation's pace. Raises the gap
   * if it is shorter, and `wentWell` does not bring it below `ms`. A smaller `ms` changes nothing.
   */
  raiseGapMs(ms: number): void {
    if (!Number.isFinite(ms)) return;
    this.leastGap = Math.max(this.leastGap, ms);
    this.widenTo(ms);
  }

  /** The site gave a fast, successful response. */
  wentWell(): void {
    if (++this.fastRun < FAST_RUN) return;
    this.fastRun = 0;
    // A start already scheduled keeps its time; the shorter gap holds from the start after it.
    this.gap = Math.max(this.leastGap, this.gap - GAP_STEP_MS);
  }

  /** The site gave a response that is neither fast and successful nor a sign of struggling. */
  endFastRun(): void {
    this.fastRun = 0;
  }

  /** The site struggled, or asked us to slow down. */
  struggled(): void {
    this.fastRun = 0;
    this.widenTo(Math.min(MAX_BACKOFF_GAP_MS, this.gap * 2));
  }

  /** Raises the gap to `ms` if larger. A start already scheduled is pushed out from the last start. */
  private widenTo(ms: number): void {
    if (ms <= this.gap) return;
    this.gap = ms;
    if (this.lastStartAt !== null) {
      this.nextStartAt = Math.max(this.nextStartAt, this.lastStartAt + this.gap);
    }
  }

  /** Holds the next start until `at`, a moment on this limiter's clock. Never brings it forward. */
  pauseUntil(at: number): void {
    if (Number.isFinite(at)) this.nextStartAt = Math.max(this.nextStartAt, at);
    // A task queued for another batch may now be unable to start before its deadline.
    this.dropLate();
  }

  /** The earliest a queued task could start now. */
  private startAt(): number {
    return Math.max(this.nextStartAt, this.clock.now());
  }

  /**
   * Drops every queued task that cannot start by its `latestAt`. Called by `pauseUntil` and in the
   * pump; `schedule` checks a new task the same way before queueing it. The pump may be asleep
   * through a long pause, and a task queued meanwhile must not wait for it to wake. A start moved
   * later by `raiseGapMs` is not checked at once: the pump, waking at the earlier start, drops the
   * task then, which is still before its deadline.
   */
  private dropLate(): void {
    const startAt = this.startAt();
    const late = this.queue.filter((w) => w.latestAt !== undefined && w.latestAt < startAt);
    for (const w of late) this.queue.splice(this.queue.indexOf(w), 1);
    for (const w of late) w.drop();
  }

  get started(): number {
    return this.startedCount;
  }

  get maxInFlight(): number {
    return this.maxInFlightSeen;
  }

  /** True when nothing is queued or running and the last activity is older than `ms`. */
  idleFor(ms: number): boolean {
    return (
      this.queue.length === 0 && this.inFlight === 0 && this.clock.now() - this.lastActivityAt >= ms
    );
  }

  /**
   * `latestAt`: a task that could not start by then (a pause or the gap holds the site past it) is
   * dropped, answering `{ ran: false }`, instead of being waited for: when it is queued, when a pause
   * makes it late, and when the pump reaches it. A batch passes its own deadline, so a long wait asked
   * by the site, for this batch or another one on the same site, does not run it past its time.
   */
  schedule<T>(
    task: () => Promise<T>,
    signal?: AbortSignal,
    latestAt?: number,
  ): Promise<Scheduled<T>> {
    if (signal?.aborted) return Promise.resolve({ ran: false });
    return new Promise<Scheduled<T>>((resolve, reject) => {
      const onAbort = () => {
        const i = this.queue.indexOf(waiting);
        if (i >= 0) {
          this.queue.splice(i, 1);
          resolve({ ran: false });
        }
      };
      const waiting: Waiting = {
        start: () => {
          signal?.removeEventListener('abort', onAbort);
          this.run(task).then((value) => resolve({ ran: true, value }), reject);
        },
        ...(latestAt !== undefined && { latestAt }),
        drop: () => {
          signal?.removeEventListener('abort', onAbort);
          resolve({ ran: false });
        },
      };
      if (latestAt !== undefined && latestAt < this.startAt()) return resolve({ ran: false });
      signal?.addEventListener('abort', onAbort, { once: true });
      this.queue.push(waiting);
      void this.pump();
    });
  }

  private maxConcurrent(): number {
    return this.slow && this.gap <= START_GAP_MS ? 2 : 1;
  }

  /** When the next task may start: a start beside a request in flight keeps START_GAP_MS. */
  private nextAt(): number {
    return this.inFlight > 0 && this.lastStartAt !== null
      ? Math.max(this.nextStartAt, this.lastStartAt + START_GAP_MS)
      : this.nextStartAt;
  }

  private async run<T>(task: () => Promise<T>): Promise<T> {
    const t0 = this.clock.now();
    try {
      return await task();
    } finally {
      this.inFlight--;
      this.recordLatency(this.clock.now() - t0);
      this.lastActivityAt = this.clock.now();
      void this.pump();
    }
  }

  private recordLatency(ms: number): void {
    this.latencies.push(ms);
    if (this.latencies.length > SLOW_WINDOW) this.latencies.shift();
    this.slow = this.latencies.length >= SLOW_WINDOW && medianOf(this.latencies) > SLOW_MEDIAN_MS;
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.length > 0 && this.inFlight < this.maxConcurrent()) {
        const before = this.queue.length;
        this.dropLate();
        if (this.queue.length !== before) continue;
        const wait = this.nextAt() - this.clock.now();
        if (wait > 0) {
          await this.clock.sleep(wait);
          continue;
        }
        const next = this.queue.shift()!;
        const now = this.clock.now();
        this.lastStartAt = now;
        this.nextStartAt = now + this.gap;
        this.inFlight++;
        this.startedCount++;
        this.maxInFlightSeen = Math.max(this.maxInFlightSeen, this.inFlight);
        this.lastActivityAt = now;
        next.start();
      }
    } finally {
      this.pumping = false;
    }
  }
}
