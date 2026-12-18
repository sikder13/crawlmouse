/**
 * S-14: the site's fixes that hold a standing proof now: those whose last `verified` or `reopened`
 * event is `verified`, in the order that verification came. A fix reopened since holds none.
 */
import type { Fix, FixEvent } from '@crawlmouse/types/v2';

export function provenNow(
  fixes: readonly Pick<Fix, 'id' | 'site_id' | 'number'>[],
  events: readonly FixEvent[],
  siteId: string,
): string[] {
  const standing: { id: string; at: number; number: number }[] = [];
  for (const f of fixes) {
    if (f.site_id !== siteId) continue;
    let last: FixEvent | null = null;
    for (const e of events) {
      if (e.fix_id !== f.id || (e.kind !== 'verified' && e.kind !== 'reopened')) continue;
      if (last === null || Date.parse(e.at) >= Date.parse(last.at)) last = e;
    }
    if (last?.kind === 'verified')
      standing.push({ id: f.id, at: Date.parse(last.at), number: f.number });
  }
  return standing.sort((a, b) => a.at - b.at || a.number - b.number).map((x) => x.id);
}
