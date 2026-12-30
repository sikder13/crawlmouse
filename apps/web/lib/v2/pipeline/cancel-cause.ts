/**
 * What a check failed `canceled` can say of why it stopped (issue #586). The row stores one word for a
 * cancel and for the run's finish timeout (inngest/check.ts, createCheckCancelledFn), so the word does
 * not tell them apart. Its times can rule the timeout out: a run is stopped by its limit only after
 * PACE.finishS, and a check that stopped well before that was cancelled.
 *
 * The reverse does not hold. A person can cancel late, and a check cancelled while it was paused keeps
 * the start time of the run before the pause, so a long time says nothing of which it was.
 */
import { PACE } from '../../../../../inngest/full-render-time';

/**
 * A check stopped sooner than this after its start was cancelled: half the finish timeout. The run's
 * limit counts from the run's start and the row's `started_at` is its claim, which comes after up to
 * PACE.claimWaits waits (five minutes); the other half of the limit is far more than those take.
 */
export const CANCELLED_UNDER_S = PACE.finishS / 2;

/**
 * Whether the row's times rule out the time limit. A check cancelled before a run claimed it has one
 * time for both (`fail_check`), and reads as cancelled. False when either time is missing.
 */
export function timeLimitRuledOut(startedAt: string | null, finishedAt: string | null): boolean {
  if (startedAt === null || finishedAt === null) return false;
  const ranMs = Date.parse(finishedAt) - Date.parse(startedAt);
  return ranMs >= 0 && ranMs < CANCELLED_UNDER_S * 1000;
}
