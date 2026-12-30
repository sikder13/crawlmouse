/**
 * The new event door's writer (issue #641, docs/ops/new-event-door.md): a change a look found, written
 * to `public.changes` with the look it came from and no check. New features write events here and
 * nowhere else; a check's own changes are still persist.ts's until they move.
 *
 * Written once: the row's id is made from the look and what the change is about, and
 * `changes_look_idempotency_uq` holds the same key, so a retried step records nothing twice. A
 * robots.txt event's id is made from the transition and the event before it instead (`robotsEventId`,
 * issue #657), so two looks that see the same one on one UTC day record it once, under the look that
 * recorded it first, and a rule that changes, changes back and changes again is three events.
 *
 * `evidence` says what the change rests on, and `before` and `after` hold the lines that differ. They
 * quote the site, so a caller cuts them to what ChangeSchema reads, with `evidenceAt` and `quotedLines`.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { stableId } from '@crawlmouse/engine/v2/pipeline';
import { toPersistableText } from '@crawlmouse/engine/text-safety';
import { ChangeSchema, type Change, type EvidenceClass } from '@crawlmouse/types/v2';
import { utcDay } from '../monitor/look-store';

/** `changes.source`, for the looks that have one. */
export type LookSource = 'daily_look' | 'hourly_robots_read' | 'deploy_look' | 'rival_look';

/** The most lines ChangeSchema lets a row quote of one side. */
export const QUOTED_LINES = 50;
/** The most bytes it lets one quoted line, or a pointer, hold. */
const QUOTED_BYTES = 500;

/** Lines as a row may quote them: the first QUOTED_LINES, each cut to its bytes. */
export const quotedLines = (lines: readonly string[]): string[] =>
  lines.filter((_, i) => i < QUOTED_LINES).map((l) => toPersistableText(l, QUOTED_BYTES));

/** Evidence of a class, read at `pointer`: a file, a page's path or a page template. */
export const evidenceAt = (
  evidenceClass: EvidenceClass,
  pointer: string,
): NonNullable<Change['evidence']> => ({
  class: evidenceClass,
  pointer: toPersistableText(pointer, QUOTED_BYTES),
});

export interface LookEvent {
  siteId: string;
  lookId: string;
  /** Null for a manual look, which `changes.source` has no value for; `look_id` names it. */
  source: LookSource | null;
  detectedAt: string;
  subject: Extract<Change['subject'], 'crawler_access' | 'text_without_js' | 'page_state'>;
  summary: string;
  where: string;
  /** Pages the look saw it on; 0 when the look reads a file and no page. */
  pagesAffected: number;
  ua: string | null;
  cause: Change['cause'];
  /** What the change rests on; null or absent when the look has none to give. */
  evidence?: Change['evidence'];
  /** The lines that differ, as they were and as they are now; null or absent when there are none to quote. */
  before?: Change['before'];
  after?: Change['after'];
  /** For a robots.txt event, whose `where` starts with `robots.txt`: the change of the text. */
  robots?: RobotsTransition;
}

export interface RobotsTransition {
  /** The hashes of the text as it was and as it is now. */
  from: string;
  to: string;
  /** When the text as it was was last read; null when that is not known. */
  readAt: string | null;
}

/** How many of a crawler's last robots.txt events are read to find the one the last came after. */
const RECENT_EVENTS = 10;

/**
 * A robots.txt event's id: the site, the crawler, both texts, the UTC day and the crawler's last
 * robots.txt event. Looks that read the same last event make the same id, so of two that race one writes.
 *
 * A look can also come after the event it would write: a manual look leaves the hourly baseline where it
 * was, and a retried step starts again. The last event is then this very transition, and its own id is
 * the answer. It is this transition when its id is made from it, on this UTC day, and nothing says the
 * rules changed back since: neither a read of the old text after it, nor a later event that speaks of
 * this crawler under the other `ua` (null is every crawler). A step that runs again past midnight is
 * held by `changes_look_idempotency_uq`: its look and its `where` are the same.
 */
async function robotsEventId(
  sb: SupabaseClient,
  e: LookEvent,
  { from, to, readAt }: RobotsTransition,
): Promise<string> {
  const idAfter = (at: string, last: string) =>
    stableId('robots_event', e.siteId, e.ua ?? '', from, to, utcDay(at), last);
  const events = () =>
    sb
      .from('changes')
      .select('id, detected_at')
      .eq('site_id', e.siteId)
      .is('check_id', null)
      .eq('subject', 'crawler_access')
      .like('where', 'robots.txt%');
  const read = async (query: ReturnType<typeof events>, limit: number) => {
    // The id settles events of one instant, so that every look finds the same last one.
    const { data, error } = await query
      .order('detected_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit);
    if (error) throw new Error(`reading the last robots.txt event: ${error.code ?? 'error'}`);
    return data as { id: string; detected_at: string }[];
  };

  const own = e.ua === null ? events().is('ua', null) : events().eq('ua', e.ua);
  const [last, ...earlier] = await read(own, RECENT_EVENTS);
  if (!last) return idAfter(e.detectedAt, '');
  const recorded =
    ['', ...earlier.map((c) => c.id)].some((id) => idAfter(last.detected_at, id) === last.id) &&
    utcDay(last.detected_at) === utcDay(e.detectedAt) &&
    (readAt === null || Date.parse(last.detected_at) >= Date.parse(readAt));
  if (recorded) {
    const since = events().gt('detected_at', last.detected_at);
    const other = e.ua === null ? since.not('ua', 'is', null) : since.is('ua', null);
    if ((await read(other, 1)).length === 0) return last.id;
  }
  return idAfter(e.detectedAt, last.id);
}

/** Records one event; false when it was already recorded. */
export async function recordEvent(sb: SupabaseClient, e: LookEvent): Promise<boolean> {
  const row = {
    id: e.robots
      ? await robotsEventId(sb, e, e.robots)
      : stableId('look_event', e.lookId, e.subject, e.ua ?? '', e.where),
    site_id: e.siteId,
    check_id: null,
    previous_check_id: null,
    detected_at: e.detectedAt,
    // Not `opened` or `resolved`: those carry a severity, and what a look's change is worth is decided
    // by the incident engine (piece 1b).
    kind: 'changed',
    severity: null,
    subject: e.subject,
    summary: e.summary,
    where: e.where,
    pages_affected: e.pagesAffected,
    ua: e.ua,
    cause: e.cause,
    fix_id: null,
    source: e.source,
    evidence: e.evidence ?? null,
    before: e.before ?? null,
    after: e.after ?? null,
    look_id: e.lookId,
  };
  // A row the readers would refuse is refused here, before it is stored.
  ChangeSchema.parse({ ...row, grade_deltas: [], notified: null });
  const { error } = await sb.from('changes').insert(row);
  if (error?.code === '23505') return false;
  if (error) throw new Error(`recording an event: ${error.code ?? 'error'}`);
  return true;
}
