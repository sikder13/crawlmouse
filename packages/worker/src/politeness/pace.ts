import type { FetchOutcome } from '../fetch/fetcher.js';

/**
 * What one answer says about how fast its site can be asked (E-3). `Sites.recordPace` acts on it; a
 * 429 goes to `Sites.record429`, which slows the site and counts towards a stop.
 *
 * - `struggling`: a 503, a connection that failed (a reset among them: the fetcher does not tell them
 *   apart), a timeout, or a first byte later than SLOW_TTFB_MS, whatever the status.
 * - `fast`: a 2xx whose first byte came within FAST_TTFB_MS.
 * - `none`: a redirect, which points on rather than answering, so the run of fast answers goes on
 *   through it. A slow one is still `struggling`.
 * - `other`: anything else. It ends the run of fast answers and does not slow the site.
 */
export type PaceSignal = 'fast' | 'struggling' | 'none' | 'other';

export const FAST_TTFB_MS = 500;
/**
 * Later than this is a struggling site. Between the two a site keeps the pace it has: an uncached page
 * that takes a second or two is ordinary, and slowing for it would cost the check pages.
 */
export const SLOW_TTFB_MS = 3_000;

export function paceSignalOf(
  f: Pick<FetchOutcome, 'status' | 'error' | 'timing'>,
  /** How long the request was given. */
  deadlineMs: number,
): PaceSignal {
  // Cut off by the little time its batch had left: that says nothing about the site.
  if (f.error === 'timeout') return deadlineMs >= SLOW_TTFB_MS ? 'struggling' : 'none';
  if (f.error === 'network' || f.status === 503) return 'struggling';
  const ttfb = f.timing.ttfb_ms;
  if (ttfb !== null && ttfb > SLOW_TTFB_MS) return 'struggling';
  if (f.status === null) return 'other';
  if (f.status >= 300 && f.status < 400) return 'none';
  const ok = f.status >= 200 && f.status < 300;
  return ok && ttfb !== null && ttfb <= FAST_TTFB_MS ? 'fast' : 'other';
}
