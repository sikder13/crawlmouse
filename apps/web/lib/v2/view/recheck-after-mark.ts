import type { Check, FixEvent } from '@crawlmouse/types/v2';

export type RecheckAfterMark = { id: string; status: Check['status']; queued_at: string };

/**
 * The site's re-check queued at or after the fix's last mark (journey 6c, note 021), from the site's
 * check rows as stored, or null: no mark, or no `fix_recheck` since it. The latest one wins.
 */
export function recheckAfterMark(
  rows: readonly Record<string, unknown>[],
  events: readonly FixEvent[],
  fixId: string,
): RecheckAfterMark | null {
  const marks = events
    .filter((e) => e.fix_id === fixId && e.kind === 'marked_done')
    .map((e) => Date.parse(e.at));
  if (!marks.length) return null;
  const since = Math.max(...marks);
  const found = rows
    .filter(
      (r) =>
        r.trigger === 'fix_recheck' &&
        typeof r.id === 'string' &&
        typeof r.status === 'string' &&
        typeof r.queued_at === 'string' &&
        Date.parse(r.queued_at) >= since,
    )
    .sort((a, b) => Date.parse(b.queued_at as string) - Date.parse(a.queued_at as string))[0];
  return found
    ? {
        id: found.id as string,
        status: found.status as Check['status'],
        queued_at: found.queued_at as string,
      }
    : null;
}
