/**
 * What a screen may say about a re-check (journey rows 6a and 6b, note 016).
 *
 * Where Mark done is: the places that draw the control. A sentence that tells the reader where to
 * mark a fix done names its place from here, and __tests__/v2/journey-6.test.tsx renders each place
 * and finds the control in it, so a sentence cannot point at a page without the button.
 *
 * How long a re-check takes: never a fixed figure. A re-check crawls the site again, so it takes about
 * as long as the check it repeats: the minutes come from a finished check's own times, and with none
 * the sentence states no time (a 2,000-page site took 23 minutes against a promised two).
 */
import type { Check } from '@crawlmouse/types/v2';
import { plural } from './words';

export const MARK_DONE_AT = { fix: 'each fix page', site: 'the site page' } as const;

/** A finished check's run in whole minutes (at least 1), from its start, else its queueing; or null. */
export function recheckMinutes(
  c: Pick<Check, 'queued_at' | 'started_at' | 'finished_at'> | undefined | null,
): number | null {
  if (!c?.finished_at) return null;
  const ms = Date.parse(c.finished_at) - Date.parse(c.started_at ?? c.queued_at);
  if (!(ms > 0)) return null;
  return Math.max(1, Math.round(ms / 60_000));
}

/** "about 23 minutes". */
export const aboutMinutes = (n: number): string => `about ${n} ${plural(n, 'minute', 'minutes')}`;
