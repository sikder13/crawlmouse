/**
 * How an event with no `source` was seen, in plain words (issue #657). `changes.source` has no value for
 * a manual look, so its events are written with none, and the kind of the look they name says it.
 *
 * Null means there is nothing to say, and the caller leaves "How it was seen" out. An event that has a
 * source is not this reader's, and gets null too. It decides no access: a caller passes an event its
 * viewer may read.
 */
import type { Change } from '@crawlmouse/types/v2';
import type { LookStore } from '../monitor/look-store';

export async function unlabelledSourceWords(
  looks: Pick<LookStore, 'look'>,
  event: Pick<Change, 'source' | 'look_id'>,
): Promise<string | null> {
  if (event.source || !event.look_id) return null;
  const look = await looks.look(event.look_id);
  return look?.kind === 'manual_look' ? 'You pressed Check now' : null;
}
