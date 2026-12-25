import type { Clock } from '../clock.js';
import { MAX_BODY_BYTES, MAX_REQUEST_MS, type FetchLimits } from '../fetch/fetcher.js';

/**
 * A batch's request, byte and time budgets, all three required in the request body. A request is
 * taken from the budget before it is sent; once any budget is spent no further request starts, and
 * the batch says which one ran out. A request is given no more bytes than remain. Bytes are the decoded
 * body bytes received, counted as they arrive, so a response cut off at its limit is charged for what
 * it delivered, which can pass the limit by part of one chunk. The time budget cuts no request: one in
 * flight when it ends keeps its own ceiling (MAX_REQUEST_MS) and its answer is kept, which the caller's
 * grace after `max_seconds` allows for (inngest/check.ts PACE.pollGraceS).
 */

export interface BudgetLimits {
  max_requests: number;
  max_bytes: number;
  max_seconds: number;
}

export type BudgetKind = 'requests' | 'bytes' | 'seconds';

export class Budget {
  private requests = 0;
  private bytes = 0;
  private spent: BudgetKind | null = null;
  private readonly startedAt: number;

  constructor(
    private readonly limits: BudgetLimits,
    private readonly clock: Clock,
  ) {
    this.startedAt = clock.now();
  }

  /** Takes one request from the budget. Null on success; otherwise the budget that is spent. */
  take(): BudgetKind | null {
    if (this.spent) return this.spent;
    if (this.clock.now() - this.startedAt >= this.limits.max_seconds * 1000) this.spent = 'seconds';
    else if (this.requests >= this.limits.max_requests) this.spent = 'requests';
    else if (this.bytes >= this.limits.max_bytes) this.spent = 'bytes';
    if (this.spent) return this.spent;
    this.requests++;
    return null;
  }

  addBytes(n: number): void {
    this.bytes += n;
  }

  /** When the batch's time ends, on its clock. */
  endsAt(): number {
    return this.startedAt + this.limits.max_seconds * 1000;
  }

  /** A request could not start before the batch's time ends: the seconds budget is spent. */
  outOfTime(): void {
    this.spent ??= 'seconds';
  }

  /** A response was cut off by the bytes the batch had left: the byte budget is spent. */
  cutByBytes(): void {
    this.spent ??= 'bytes';
  }

  /** What one request may use: the bytes left, up to the per-request ceiling, and its whole time. */
  requestLimits(): FetchLimits {
    return {
      maxBytes: Math.max(1, Math.min(MAX_BODY_BYTES, this.limits.max_bytes - this.bytes)),
      deadlineMs: MAX_REQUEST_MS,
    };
  }

  get exhausted(): BudgetKind | null {
    return this.spent;
  }

  get used(): { requests: number; bytes: number } {
    return { requests: this.requests, bytes: this.bytes };
  }
}
