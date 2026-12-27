import type { BatchPartialReason } from '@crawlmouse/types/v2';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CONTINUE_RULE,
  MAX_CONTINUATIONS,
  MIN_RESUME_MS,
  RETRY_AFTER_LIMIT_MS,
  decideContinue,
} from './continue.js';
import { PARTIAL_RULE, type StatusDecision } from './status.js';

const HOUR = 3_600_000;
const partial = (reasons: BatchPartialReason[], unfinished: StatusDecision['unfinished'] = []) =>
  ({
    status: 'partial',
    reasons,
    crawl_partial: true,
    unfinished,
    capped: false,
    refused: false,
    jobs: { crawl: false, crawler_tests: true },
  }) satisfies StatusDecision;
const finished: StatusDecision = {
  status: 'finished',
  reasons: [],
  crawl_partial: false,
  unfinished: [],
  capped: false,
  refused: false,
  jobs: { crawl: true, crawler_tests: true },
};

describe('the owner’s choices, written down', () => {
  it('at most 2 continuations, at least 1 h apart, and Retry-After bounded at 6 h', () => {
    expect(MAX_CONTINUATIONS).toBe(2);
    expect(MIN_RESUME_MS).toBe(HOUR);
    expect(RETRY_AFTER_LIMIT_MS).toBe(6 * HOUR);
  });

  it('every partial reason has a rule, and only partial reasons continue', () => {
    for (const r of Object.keys(PARTIAL_RULE) as BatchPartialReason[]) {
      expect(CONTINUE_RULE[r], r).toBeDefined();
      if (!PARTIAL_RULE[r].partial) expect(CONTINUE_RULE[r], r).toBe('final');
    }
  });

  it('sorts the reasons as R1 does: out of time continues, a refusal is retried once', () => {
    expect(CONTINUE_RULE).toMatchObject({
      budget_requests: 'later',
      budget_bytes: 'later',
      budget_seconds: 'later',
      site_stopped: 'later',
      robots_unreachable: 'refusal',
      robots_too_large: 'refusal',
      site_refused: 'refusal',
      crawl_delay_over_limit: 'refusal',
      result_size: 'final',
      crawl_delay_10s_or_more: 'final',
    });
  });
});

describe('decideContinue', () => {
  it('persists a finished check', () => {
    expect(decideContinue(finished, 0, null)).toEqual({ action: 'persist', why: 'finished' });
  });

  it('defers a check that ran out of time, an hour out, as continuation 1 then 2, then persists', () => {
    const d = partial(['budget_seconds']);
    expect(decideContinue(d, 0, null)).toEqual({
      action: 'defer',
      continuation: 1,
      resumeInMs: HOUR,
    });
    expect(decideContinue(d, 1, null)).toMatchObject({ action: 'defer', continuation: 2 });
    expect(decideContinue(d, 2, null)).toEqual({ action: 'persist', why: 'continuations_spent' });
  });

  it('continues a crawl the planner did not finish, or a sample with pages untested', () => {
    expect(decideContinue(partial([], ['crawl']), 0, null)).toMatchObject({ action: 'defer' });
    expect(decideContinue(partial([], ['sample']), 0, null)).toMatchObject({ action: 'defer' });
  });

  it('retries a refusal once, then persists it', () => {
    const d = partial(['robots_unreachable']);
    expect(decideContinue(d, 0, null)).toMatchObject({ action: 'defer', continuation: 1 });
    expect(decideContinue(d, 1, null)).toEqual({ action: 'persist', why: 'refusal_retried' });
  });

  it('persists a reason a later run would meet again', () => {
    expect(decideContinue(partial(['result_size']), 0, null)).toEqual({
      action: 'persist',
      why: 'not_continuable',
    });
  });

  it('persists a crawl that stopped at its page cap: a later run would stop at the same page (S-511)', () => {
    const capped: StatusDecision = { ...finished, status: 'partial', capped: true };
    expect(decideContinue(capped, 0, null)).toEqual({ action: 'persist', why: 'not_continuable' });
    // Out of time as well, it continues for the time.
    expect(decideContinue({ ...partial(['budget_seconds']), capped: true }, 0, null)).toMatchObject(
      { action: 'defer' },
    );
  });

  it('persists a run the six-429 stop ended, whatever else is left; another stop still continues (S-610)', () => {
    const stopped = partial(['budget_seconds', 'site_stopped'], ['crawl', 'sample']);
    for (const n of [0, 1])
      expect(decideContinue({ ...stopped, refused: true }, n, null)).toEqual({
        action: 'persist',
        why: 'not_continuable',
      });
    expect(decideContinue(stopped, 0, null)).toMatchObject({ action: 'defer' });
  });

  it('a refusal with an out-of-time reason is retried once, not twice', () => {
    const d = partial(['budget_seconds', 'site_refused']);
    expect(decideContinue(d, 0, null)).toMatchObject({ action: 'defer', continuation: 1 });
    expect(decideContinue(d, 1, null)).toEqual({ action: 'persist', why: 'refusal_retried' });
  });

  it('waits out the site’s Retry-After when it is longer than an hour', () => {
    expect(decideContinue(partial(['site_stopped']), 0, 2 * HOUR)).toEqual({
      action: 'defer',
      continuation: 1,
      resumeInMs: 2 * HOUR,
    });
  });

  it('resumes at the bound itself, and ends partial now one second over it, naming the figure', () => {
    const d = partial(['site_stopped']);
    expect(decideContinue(d, 0, 6 * HOUR)).toMatchObject({
      action: 'defer',
      resumeInMs: 6 * HOUR,
    });
    expect(decideContinue(d, 0, 6 * HOUR + 1_000)).toEqual({
      action: 'persist',
      why: 'retry_after_over_limit',
      retryAfterMs: 6 * HOUR + 1_000,
    });
    expect(decideContinue(d, 0, 2 * 24 * HOUR)).toMatchObject({
      why: 'retry_after_over_limit',
      retryAfterMs: 2 * 24 * HOUR,
    });
  });
});

describe('decideContinue, over any reasons, continuation and Retry-After', () => {
  const reasons = fc.uniqueArray(
    fc.constantFrom(...(Object.keys(PARTIAL_RULE) as BatchPartialReason[])),
  );
  const unfinished = fc.subarray(['crawl', 'sample'] as const);
  const retryAfter = fc.option(fc.integer({ min: 0, max: 3 * 24 * HOUR }), { nil: null });

  it('never goes past 2 continuations, never resumes sooner than 1 h or later than 6 h, retries a refusal at most once', () => {
    fc.assert(
      fc.property(
        reasons,
        unfinished,
        fc.integer({ min: 0, max: 4 }),
        retryAfter,
        (rs, un, n, ra) => {
          const d = rs.length + un.length > 0 ? partial(rs, [...un]) : finished;
          const out = decideContinue(d, n, ra);
          if (out.action === 'defer') {
            expect(out.continuation).toBe(n + 1);
            expect(out.continuation).toBeLessThanOrEqual(MAX_CONTINUATIONS);
            expect(out.resumeInMs).toBeGreaterThanOrEqual(MIN_RESUME_MS);
            expect(out.resumeInMs).toBeLessThanOrEqual(RETRY_AFTER_LIMIT_MS);
            if (rs.some((r) => CONTINUE_RULE[r] === 'refusal')) expect(n).toBe(0);
            expect(d.status).toBe('partial');
          }
        },
      ),
    );
  });
});
