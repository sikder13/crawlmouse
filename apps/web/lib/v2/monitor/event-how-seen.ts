/**
 * How an event was seen, in plain words (issue #657): what `howSeen` says of its source or, for an event
 * with no source, what the look it names says. `changes.source` has no value for a manual look, so its
 * events are written with none, and the look's kind says it.
 *
 * Null means there is nothing to say, and the caller leaves "How it was seen" out. It decides no access:
 * a caller passes an event its viewer may read.
 */
import type { Change } from '@crawlmouse/types/v2';
import { howSeen, MANUAL_LOOK_SEEN } from './five-parts';
import type { LookStore } from './look-store';

export async function eventHowSeen(
  looks: Pick<LookStore, 'look'>,
  event: Pick<Change, 'source' | 'look_id'>,
): Promise<string | null> {
  const labelled = howSeen(event);
  // A source with no label stays unsaid: only a missing one is read from the look.
  if (labelled !== null || event.source != null || !event.look_id) return labelled;
  const look = await looks.look(event.look_id);
  return look?.kind === 'manual_look' ? MANUAL_LOOK_SEEN : null;
}
