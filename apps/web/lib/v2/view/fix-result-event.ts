/**
 * The `fix_events` record that holds a fix's last re-check result (issue #617). The fix page's
 * status line (`fixStateLine` and the resolved line, ./fix) and its proof card (`fixProofCard`,
 * ./fix-proof-card) both take their outcome and date from the event this returns.
 */
import type { Check, Fix, FixEvent } from '@crawlmouse/types/v2';
import { instant } from '@crawlmouse/types/v2';

export type FixResultEvent = Extract<
  FixEvent,
  { kind: 'verified' | 'reopened' | 'unable_to_verify' }
>;

/**
 * What a fix says when its re-check found it again: the fix page's status line and its proof card
 * share this phrase.
 */
export const foundAgainLine = (at: string): string =>
  `Still open: the re-check of ${at} found it again.`;

/** The event each status was set by. A status not named here was set by no re-check's result. */
const EVENT_OF: Partial<Record<Fix['status'], FixResultEvent['kind']>> = {
  verified_resolved: 'verified',
  reopened: 'reopened',
  unable_to_verify: 'unable_to_verify',
};

/** `events` of the fix, oldest first; ties keep the order they were recorded in. */
export const eventsOf = (events: readonly FixEvent[], fixId: string): FixEvent[] =>
  events
    .filter((e) => e.fix_id === fixId)
    .map((e, i) => ({ e, i }))
    .sort((a, b) => instant(a.e.at) - instant(b.e.at) || a.i - b.i)
    .map(({ e }) => e);

/**
 * The event of the fix's last result, or null when no re-check has answered it.
 *
 * A fix page is the page of one check, and a re-check often finishes after that check. So the event
 * is the one the fix's status now names, whenever it came. The exception is the page of a check the
 * fix was resolved at, given as `shown`: that page says what verified it, whatever came since. A fix
 * marked done again keeps the last result it had.
 */
export function fixResultEvent(
  fix: Pick<Fix, 'id' | 'status'>,
  events: readonly FixEvent[],
  shown: Pick<Check, 'finished_at'> | null = null,
): FixResultEvent | null {
  const results = eventsOf(events, fix.id).filter(
    (e): e is FixResultEvent => e.kind !== 'marked_done',
  );
  if (shown?.finished_at) {
    const end = instant(shown.finished_at);
    const standing = results
      .filter((e) => e.kind !== 'unable_to_verify' && instant(e.at) <= end)
      .at(-1);
    if (standing?.kind === 'verified') return standing;
  }
  const kind = EVENT_OF[fix.status];
  return (kind ? results.filter((e) => e.kind === kind) : results).at(-1) ?? null;
}

/** Whether `event` came after `shown` finished, so another check's page rows hold what it measured. */
export const cameAfter = (event: FixResultEvent, shown: Pick<Check, 'id' | 'finished_at'>) =>
  event.check_id !== shown.id &&
  shown.finished_at !== null &&
  instant(event.at) > instant(shown.finished_at);
