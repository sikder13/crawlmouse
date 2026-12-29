/**
 * The new event door's writer (issue #641, docs/ops/new-event-door.md): a change a look found, written
 * to `public.changes` with the look it came from and no check. New features write events here and
 * nowhere else; a check's own changes are still persist.ts's until they move.
 *
 * Written once: the row's id is made from the look and what the change is about, and
 * `changes_look_idempotency_uq` holds the same key, so a retried step records nothing twice. A
 * robots.txt event's id is made from the transition instead (`robots`, issue #657), so two looks that
 * see the same one on one UTC day record it once, under the look that recorded it first.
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
  /** For a robots.txt event: the hashes of the text as it was and as it is now. */
  robots?: { from: string; to: string };
}

/** The row's id: a robots.txt event's transition on its UTC day, or else the look's own event. */
const eventId = (e: LookEvent): string =>
  e.robots
    ? stableId(
        'robots_event',
        e.siteId,
        e.ua ?? '',
        e.robots.from,
        e.robots.to,
        utcDay(e.detectedAt),
      )
    : stableId('look_event', e.lookId, e.subject, e.ua ?? '', e.where);

/** Records one event; false when it was already recorded. */
export async function recordEvent(sb: SupabaseClient, e: LookEvent): Promise<boolean> {
  const row = {
    id: eventId(e),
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
