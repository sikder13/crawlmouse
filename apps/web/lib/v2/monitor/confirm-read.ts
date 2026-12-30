/**
 * The 2-minute confirm read (S-645), as decisions only: it takes no read and sets no timer. Called by
 * nothing yet. It is separate from confirm.ts, the 10-minute second read of the alerts sent today.
 *
 * The first look that sees an urgent condition is recorded as a sighting, with one read of the same
 * thing due `CONFIRM_READ_DELAY_MS` later. Only that read, seeing the same condition, opens the
 * incident, at the time of the read. A read that got no usable answer (a timeout, a 5xx, no response)
 * is a failed look with its reason: it opens nothing, leaves the sighting as it was, and is not a
 * block, whatever the caller made of the response.
 */
import { onConfirmed, type Cause, type Incident, type SightingAnswer } from './incidents';

export const CONFIRM_READ_DELAY_MS = 2 * 60 * 1000;

/** An urgent condition seen once, waiting for its confirm read. */
export interface Sighting {
  cause: Cause;
  /** What the look read (a page as one crawler, say): the confirm read reads the same. */
  target: string;
  seen_at: string;
  /** When the confirm read is due. */
  confirm_at: string;
}

export function recordSighting(cause: Cause, target: string, seenAt: string): Sighting {
  if (cause.level !== 'urgent') throw new RangeError('only an urgent cause is confirmed');
  return {
    cause,
    target,
    seen_at: seenAt,
    confirm_at: new Date(Date.parse(seenAt) + CONFIRM_READ_DELAY_MS).toISOString(),
  };
}

/** The confirm read as it came back. */
export interface ConfirmRead {
  at: string;
  timed_out: boolean;
  /** The HTTP status; null when there was no response. */
  status: number | null;
  /** Whether the response shows the sighting's condition. Not read when the read failed. */
  sees_condition: boolean;
}

export type FailedLookReason = 'timeout' | 'no_response' | `http_${number}`;

/** Why the read is a failed look, or null when it answered. */
export function failedLookReason(
  read: Pick<ConfirmRead, 'timed_out' | 'status'>,
): FailedLookReason | null {
  if (read.timed_out) return 'timeout';
  if (read.status === null) return 'no_response';
  return read.status >= 500 && read.status <= 599 ? `http_${read.status}` : null;
}

export type ConfirmAnswer =
  /** Seen again: the state machine's answer, `open` unless it opened or was accepted meanwhile. */
  | { outcome: 'confirmed'; answer: Exclude<SightingAnswer, { step: 'confirm' }> }
  /** Not seen again: no incident, and the sighting is done with. */
  | { outcome: 'not_confirmed' }
  /** The read failed: no incident, and the sighting stands as it was. */
  | { outcome: 'failed_look'; reason: FailedLookReason; sighting: Sighting }
  /** Taken before it was due, so it is not the confirm read: no incident, and the sighting stands. */
  | { outcome: 'too_early'; sighting: Sighting };

/** What the confirm read decides. `id` names the incident if one opens. */
export function decideConfirm(
  sighting: Sighting,
  read: ConfirmRead,
  incidents: readonly Incident[],
  id: string,
): ConfirmAnswer {
  if (Date.parse(read.at) < Date.parse(sighting.confirm_at)) {
    return { outcome: 'too_early', sighting };
  }
  const reason = failedLookReason(read);
  if (reason !== null) return { outcome: 'failed_look', reason, sighting };
  if (!read.sees_condition) return { outcome: 'not_confirmed' };
  return { outcome: 'confirmed', answer: onConfirmed(incidents, sighting.cause, read.at, id) };
}
