import type { WrittenStopReason } from '@crawlmouse/types/v2';
import type { Clock } from '../clock.js';
import { MAX_BACKOFF_GAP_MS, SiteLimiter } from './limiter.js';
import type { PaceSignal } from './pace.js';
import { retryAfterMs } from '../fetch/retry-after.js';
import { politenessKeyOf } from './site-key.js';

/**
 * Per-site state shared by every batch in the process: the limiter, how a 429 slows it, and the rule
 * that stops all requests to a site after STOP_AFTER_429S answers of 429 in a row or four consecutive
 * challenged pages. A stop lasts STOP_COOLDOWN_MS; each batch that meets it records it as a finding.
 *
 * A 429 is a request to slow down, not a refusal (inbox 048). The site's next request waits for its
 * Retry-After, or for a back-off that doubles with each 429 in a row when it sends none, at most
 * MAX_WAIT_MS either way. The gap between requests then doubles, up to MAX_BACKOFF_GAP_MS.
 * Any other answer but a redirect ends the run of 429s; the gap does not come back down with it.
 *
 * The gap follows how the site answers (E-3, `recordPace`, pace.ts): other signs of struggling double
 * it too, and it comes down a step at a time while the site answers fast and well. The worker keeps
 * the gap for as long as it holds the site (it forgets a site idle for SITE_IDLE_FORGET_MS that no
 * running batch can have used; see `sweep`).
 * A continuation's batch may raise the gap too, with its `pace` (`pace`); that also only raises it.
 *
 * What counts as a challenged page is decided by the caller: in a crawl batch it is a page whose
 * fetch was a challenge; in an access batch it is a page whose browser control was challenged.
 *
 * The runs of 429s, the run of challenged pages and the stop are kept per StopClass: our crawl, and
 * the crawler tests (e1 note 031, Q1's break R3b). A stop the crawler tests earned does not stop the
 * crawl, of this check or of the next one within STOP_COOLDOWN_MS, and the other way round. The
 * limiter and its pace stay the site's: a 429 to either still slows every request to it.
 */

/** 429 answers in a row, each waited out and each at a slower pace, before the site is stopped. */
export const STOP_AFTER_429S = 6;
/** The wait after a 429 that sends no Retry-After; it doubles with each 429 in a row. */
export const BACKOFF_FIRST_MS = 2_000;
/** The longest a 429 makes the site wait, whatever its Retry-After asks. */
export const MAX_WAIT_MS = 60_000;
/** How many more times a page that answered 429 is asked for, after its wait. */
export const RETRIES_ON_429 = 2;
export const STOP_AFTER_CHALLENGED_PAGES = 4;
export const STOP_COOLDOWN_MS = 10 * 60_000;
/**
 * A site with nothing queued or running for this long is forgotten (and its limiter with it), unless
 * a batch still running may have used it (`Sites.sweep`).
 */
export const SITE_IDLE_FORGET_MS = 60_000;

/** The contract's names for the two stops: STOP_AFTER_429S and STOP_AFTER_CHALLENGED_PAGES in a row. */
export type StopReason = WrittenStopReason;

/** Who a stop applies to: our crawl (its pages and robots.txt), or the crawler tests. */
export type StopClass = 'crawl' | 'tests';
export const STOP_CLASSES: readonly StopClass[] = ['crawl', 'tests'];

/** The class of a request by who sent it: our crawl identity, or any identity of the crawler tests. */
export const stopClassOf = (role: 'crawl' | 'control' | 'crawler' | 'canary'): StopClass =>
  role === 'crawl' ? 'crawl' : 'tests';

export interface SiteStop {
  reason: StopReason;
  at: number;
  until: number;
}

/** One class's runs and stop at one site. */
class Runs {
  responses429 = 0;
  challengedRun = 0;
  stop: SiteStop | null = null;
}

class Site {
  readonly limiter: SiteLimiter;
  readonly runs: Record<StopClass, Runs> = { crawl: new Runs(), tests: new Runs() };
  /** When a batch last asked for this site's limiter, or recorded a 429 or a page against it. */
  touchedAt = 0;

  constructor(clock: Clock) {
    this.limiter = new SiteLimiter(clock);
  }
}

export class Sites {
  private readonly sites = new Map<string, Site>();

  constructor(
    private readonly clock: Clock,
    /** LAB_HOST_POLITENESS: each lab host is a site of its own (politenessKeyOf). */
    private readonly perLabHost: boolean = false,
  ) {}

  /** The key this process's limiter and stop rules hold a URL's site under. */
  keyOf(url: string | URL): string {
    return politenessKeyOf(url, this.perLabHost);
  }

  private site(key: string): Site {
    let s = this.sites.get(key);
    if (!s) {
      s = new Site(this.clock);
      this.sites.set(key, s);
    }
    s.touchedAt = this.clock.now();
    return s;
  }

  limiter(key: string): SiteLimiter {
    return this.site(key).limiter;
  }

  /**
   * R1, owner choice (a): a continuation's batch asks its site more gently than the check's first
   * run did. Raises the site's gap to `minGapMs`, held at MAX_BACKOFF_GAP_MS, and keeps it from coming
   * below that however well the site answers. It only raises (`SiteLimiter.raiseGapMs`), so a larger
   * Crawl-delay or 429 back-off is kept; it does not move a start a 429's wait holds, and it does not
   * touch a stop.
   */
  pace(key: string, minGapMs: number): void {
    this.site(key).limiter.raiseGapMs(Math.min(MAX_BACKOFF_GAP_MS, minGapMs));
  }

  /** The stop in force for this class at this site, or null. An expired stop is cleared with its counters. */
  stopOf(key: string, cls: StopClass): SiteStop | null {
    const r = this.sites.get(key)?.runs[cls];
    if (!r?.stop) return null;
    if (this.clock.now() < r.stop.until) return r.stop;
    r.stop = null;
    r.responses429 = 0;
    r.challengedRun = 0;
    return null;
  }

  /**
   * A 429 to a request that counts: waits the site out for its Retry-After (`retryAfter`, the header
   * as sent; undefined when there was none), slows it, and stops it after STOP_AFTER_429S in a row.
   */
  record429(key: string, cls: StopClass, retryAfter?: string): void {
    const s = this.site(key);
    const r = s.runs[cls];
    r.responses429++;
    const backoff = BACKOFF_FIRST_MS * 2 ** (r.responses429 - 1);
    const asked = retryAfterMs(retryAfter, this.clock.now());
    const wait = Math.min(MAX_WAIT_MS, Math.max(0, asked ?? backoff));
    s.limiter.pauseUntil(this.clock.now() + wait);
    s.limiter.struggled();
    if (r.responses429 >= STOP_AFTER_429S) this.stop(r, 'six_consecutive_429_responses');
  }

  /**
   * What an answer other than a 429 says about the site's pace (pace.ts). A struggling site is also
   * waited out for its Retry-After when it sent one, at most MAX_WAIT_MS; without one, the doubled gap
   * is the whole of the slowdown.
   */
  recordPace(key: string, signal: PaceSignal, retryAfter?: string): void {
    const { limiter } = this.site(key);
    if (signal === 'fast') limiter.wentWell();
    else if (signal === 'other') limiter.endFastRun();
    else if (signal === 'struggling') {
      const asked = retryAfterMs(retryAfter, this.clock.now());
      if (asked !== null) limiter.pauseUntil(this.clock.now() + Math.min(MAX_WAIT_MS, asked));
      limiter.struggled();
    }
  }

  /** Any answer but a 429 to a request of this class that counts ends the class's run of 429s. */
  recordAnswer(key: string, cls: StopClass): void {
    const r = this.sites.get(key)?.runs[cls];
    if (r) r.responses429 = 0;
  }

  /** One page's outcome for the consecutive-challenge rule; a page that was not challenged resets it. */
  recordPage(key: string, cls: StopClass, challenged: boolean): void {
    const r = this.site(key).runs[cls];
    r.challengedRun = challenged ? r.challengedRun + 1 : 0;
    if (r.challengedRun >= STOP_AFTER_CHALLENGED_PAGES) {
      this.stop(r, 'four_consecutive_challenged_pages');
    }
  }

  private stop(r: Runs, reason: StopReason): void {
    if (r.stop && this.clock.now() < r.stop.until) return;
    const at = this.clock.now();
    r.stop = { reason, at, until: at + STOP_COOLDOWN_MS };
  }

  /**
   * Forgets sites that are not stopped and have been idle for at least max(SITE_IDLE_FORGET_MS, gap).
   * Pacing survives this: a site is only forgotten once its next start would be allowed anyway.
   *
   * `oldestBatchStart`: when the oldest batch still running began, null with none running. A site
   * touched since then may belong to a running batch, which applies a Crawl-delay once, when it reads
   * robots.txt; forgetting the site under it would drop the delay, so the site is held.
   */
  sweep(oldestBatchStart: number | null): void {
    for (const [key, s] of this.sites) {
      if (oldestBatchStart !== null && s.touchedAt >= oldestBatchStart) continue;
      const idleMs = Math.max(SITE_IDLE_FORGET_MS, s.limiter.gapMs());
      const stopped = STOP_CLASSES.some((cls) => this.stopOf(key, cls) !== null);
      if (!stopped && s.limiter.idleFor(idleMs)) this.sites.delete(key);
    }
  }

  /** Requests started per site, for the sites currently held. */
  requestsPerSite(): Record<string, number> {
    return Object.fromEntries([...this.sites].map(([key, s]) => [key, s.limiter.started]));
  }
}
