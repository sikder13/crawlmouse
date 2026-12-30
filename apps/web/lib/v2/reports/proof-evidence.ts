/**
 * What a proof report reads besides the account's own records (issue #647): one site's looks, incidents
 * and watch list, each one read, together. They are read with the caller's own client, so row security
 * (`is_member_for_site`) answers nothing for a site their seat does not cover; the caller has already
 * found the site among those its session reads (`proofMonth`).
 *
 * `looks` and `incidents` hold rows only while V2_MONITORING_ENGINE and incident alerts are on.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PAGE_ROWS } from '../monitor/paged';
import type { RecordEnd } from '../view/proof-from-record';
import type { ProofMonth } from './proof-record';

export interface StoredLook {
  kind: string;
  /** A UTC date. */
  day: string;
  started_at: string;
  outcome: string;
  read_count: number;
  failed_count: number;
}

export interface StoredIncident {
  id: string;
  opened_at: string;
  closed_at: string | null;
  close_reason: RecordEnd | null;
  five_part: { what_changed: string } | null;
}

export interface ProofEvidence {
  looks: StoredLook[];
  incidents: StoredIncident[];
  /** Null for a past month: the list is kept as it stands, not as it stood. */
  watchList: number | null;
}

/** A PostgREST answer as supabase-js gives it. */
type Answer = PromiseLike<{ data: unknown; error: { code?: string } | null }>;

/** Every row of an ordered select. One answer holds PAGE_ROWS, so only a full one asks for more. */
async function read<T>(what: string, page: (from: number, to: number) => Answer): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + PAGE_ROWS - 1);
    if (error) throw new Error(`proof report: ${what}: ${error.code ?? 'error'}`);
    const got = (data ?? []) as T[];
    rows.push(...got);
    if (got.length < PAGE_ROWS) return rows;
  }
}

const DAY_MS = 86_400_000;
const utcDate = (at: number) => new Date(at).toISOString().split('T')[0]!;

export async function readProofEvidence(
  session: SupabaseClient,
  { site, period, current }: Pick<ProofMonth, 'site' | 'period' | 'current'>,
): Promise<ProofEvidence> {
  const [looks, incidents, watched] = await Promise.all([
    read<StoredLook>('looks', (from, to) =>
      session
        .from('looks')
        .select('kind, day, started_at, outcome, read_count, failed_count')
        .eq('site_id', site.id)
        .in('kind', ['daily_look', 'hourly_robots_day', 'manual_look', 'deploy_look'])
        .gte('day', utcDate(Date.parse(period.from)))
        .lt('day', utcDate(Date.parse(period.to) + DAY_MS))
        .order('id')
        .range(from, to),
    ),
    read<StoredIncident>('incidents', (from, to) =>
      session
        .from('incidents')
        .select('id, opened_at, closed_at, close_reason, five_part')
        .eq('site_id', site.id)
        .lt('opened_at', period.to)
        .order('id')
        .range(from, to),
    ),
    current
      ? read<{ id: string }>('watched pages', (from, to) =>
          session
            .from('watched_pages')
            .select('id')
            .eq('site_id', site.id)
            .eq('enabled', true)
            .order('id')
            .range(from, to),
        )
      : null,
  ]);
  return { looks, incidents, watchList: watched && watched.length };
}
