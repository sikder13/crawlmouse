import { describe, expect, it } from 'vitest';
import type { FetchError, FetchOutcome } from '../fetch/fetcher.js';
import { FAST_TTFB_MS, paceSignalOf, SLOW_TTFB_MS } from './pace.js';

const answer = (
  status: number,
  ttfb_ms: number,
): Pick<FetchOutcome, 'status' | 'error' | 'timing'> => ({
  status,
  error: null,
  timing: { dns_ms: null, connect_ms: null, ttfb_ms, total_ms: ttfb_ms + 5 },
});
const failed = (error: FetchError): Pick<FetchOutcome, 'status' | 'error' | 'timing'> => ({
  status: null,
  error,
  timing: { dns_ms: null, connect_ms: null, ttfb_ms: null, total_ms: 5 },
});
const ROOMY = 30_000;

describe('paceSignalOf (E-3)', () => {
  it.each([
    ['a fast 200', answer(200, 50), 'fast'],
    ['a 200 at the fast limit', answer(200, FAST_TTFB_MS), 'fast'],
    ['a 200 just past it', answer(200, FAST_TTFB_MS + 1), 'other'],
    ['a 200 at the slow limit', answer(200, SLOW_TTFB_MS), 'other'],
    ['a slow 200', answer(200, SLOW_TTFB_MS + 1), 'struggling'],
    ['a slow 404', answer(404, SLOW_TTFB_MS + 1), 'struggling'],
    ['a slow redirect', answer(301, SLOW_TTFB_MS + 1), 'struggling'],
    ['a fast 503', answer(503, 5), 'struggling'],
    ['a connection that failed', failed('network'), 'struggling'],
    ['a timeout', failed('timeout'), 'struggling'],
    ['a fast redirect', answer(302, 5), 'none'],
    ['a fast 404', answer(404, 5), 'other'],
    ['a fast 403', answer(403, 5), 'other'],
    ['a fast 500', answer(500, 5), 'other'],
    ['a name that did not resolve', failed('dns_failed'), 'other'],
    ['an address the SSRF guard refused', failed('ssrf_refused'), 'other'],
    ['a body past its cap', failed('too_large'), 'other'],
  ] as const)('reads %s', (_name, outcome, signal) => {
    expect(paceSignalOf(outcome, ROOMY)).toBe(signal);
  });

  it('does not blame the site for a timeout its batch had too little time left for', () => {
    expect(paceSignalOf(failed('timeout'), SLOW_TTFB_MS - 1)).toBe('none');
    expect(paceSignalOf(failed('timeout'), SLOW_TTFB_MS)).toBe('struggling');
  });
});
