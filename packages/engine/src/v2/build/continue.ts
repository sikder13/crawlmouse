/**
 * R1: when a check would end `partial`, whether to persist it now or to defer it and finish it later
 * by itself. The owner's choices (2 Dec 2026, "approve step 4"):
 *   (b) a refusal is tried once more, and no more;
 *   (c) at most MAX_CONTINUATIONS continuations, each at least MIN_RESUME_MS after the run before;
 * and the CTO's bound: a site whose Retry-After asks for more than RETRY_AFTER_LIMIT_MS is not
 * waited for, and the check ends partial now, naming the site's own figure.
 *
 * CONTINUE_RULE sorts each partial reason: `later` (out of time, or the site asked to slow down; a later
 * run can do what this one could not), `refusal` (the site or our guard refused; worth one more try),
 * `final` (a later run would meet it again, or it does not make the check partial). `site_stopped` is
 * `later` for a stop on challenged pages; a run the six-429 stop ended is persisted before the rule is
 * read (`StatusDecision.refused`, S-610).
 */
import type { BatchPartialReason } from '@crawlmouse/types/v2';
import type { StatusDecision } from './status.js';

export const MAX_CONTINUATIONS = 2;
export const MIN_RESUME_MS = 3_600_000;
/**
 * Six hours. Two continuations at most this far apart end within a day, before the next daily check;
 * a site asking for longer is not one this check can finish.
 */
export const RETRY_AFTER_LIMIT_MS = 6 * 3_600_000;

export type ContinueKind = 'later' | 'refusal' | 'final';

export const CONTINUE_RULE: Readonly<Record<BatchPartialReason, ContinueKind>> = {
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
};

export type ContinueDecision =
  | { action: 'defer'; continuation: number; resumeInMs: number }
  | {
      action: 'persist';
      why: 'finished' | 'not_continuable' | 'continuations_spent' | 'refusal_retried';
    }
  | { action: 'persist'; why: 'retry_after_over_limit'; retryAfterMs: number };

/**
 * @param continuation how many continuations this run already is (0 for the first run)
 * @param retryAfterMs the longest Retry-After a site asked for in this run, null when none did
 */
export function decideContinue(
  decision: StatusDecision,
  continuation: number,
  retryAfterMs: number | null,
): ContinueDecision {
  if (decision.status === 'finished') return { action: 'persist', why: 'finished' };
  // S-610: six 429s in a row ended the run. The check is saved with what it read, whatever else is left.
  if (decision.refused) return { action: 'persist', why: 'not_continuable' };
  const kinds = new Set<ContinueKind>(decision.reasons.map((r) => CONTINUE_RULE[r]));
  // A crawl the planner did not finish, or sampled pages with no crawler test: out of time.
  if (decision.unfinished.length > 0) kinds.add('later');
  // A crawl that stopped at its page cap adds no kind: a later run would stop at the same page.
  if (!kinds.has('later') && !kinds.has('refusal')) {
    return { action: 'persist', why: 'not_continuable' };
  }
  if (continuation >= MAX_CONTINUATIONS) return { action: 'persist', why: 'continuations_spent' };
  if (kinds.has('refusal') && continuation >= 1)
    return { action: 'persist', why: 'refusal_retried' };
  if (retryAfterMs !== null && retryAfterMs > RETRY_AFTER_LIMIT_MS) {
    return { action: 'persist', why: 'retry_after_over_limit', retryAfterMs };
  }
  return {
    action: 'defer',
    continuation: continuation + 1,
    resumeInMs: Math.max(MIN_RESUME_MS, retryAfterMs ?? 0),
  };
}
