/**
 * The repair history's two tables (issue #627), read and written by the check's steps only while
 * V2_REPAIR_HISTORY is on (steps/history.ts). `fix_originals` holds the pages a fix was first found on,
 * one row per generation, never changed; `fix_rechecks` holds what later checks said of them, one row
 * per result that differed from the one before.
 *
 * It runs on the service-role client the other pipeline stores hold. Every read names its rows by key
 * first and reads the address lists of the rows it needs alone, a few rows a request; every write goes
 * in pieces bounded by rows and bytes. Each call takes the signal that ends it, so the history cannot
 * hold a step past the time the step gives it.
 *
 * `test-support/memory-history.ts` is the same interface in memory, with the tables' rules.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { originalsList } from '@crawlmouse/engine/v2/pipeline';
import { FixTypeSchema } from '@crawlmouse/types/v2';
import { rowPieces } from './persist';
import { inLists, PAGE_ROWS } from './store';

const UrlsSchema = z.array(z.string().min(1));

const OriginalsRowSchema = z.object({
  fix_id: z.uuid(),
  generation: z.int().min(1),
  fingerprint: z.string().min(1),
  rule_id: FixTypeSchema,
  rule_version: z.int().min(1),
  // A list this code could not have stored is refused here, before a build reads it.
  urls: UrlsSchema.refine((urls) => originalsList(urls)?.length === urls.length, {
    message: 'not a list of originals',
  }),
});
/** One generation of a fix's originals. */
export type OriginalsRow = z.infer<typeof OriginalsRowSchema>;

export type BaselineKind = 'first_seen' | 'first_check_after_switch' | 'rule_version_change';

/** A `fix_originals` row to insert; the database dates it. */
export type NewOriginals = OriginalsRow & {
  baseline_check_id: string;
  baseline_kind: BaselineKind;
};

const RecheckRowSchema = z.object({
  id: z.uuid(),
  fix_id: z.uuid(),
  generation: z.int().min(1),
  check_id: z.uuid(),
  last_confirmed_check_id: z.uuid(),
  confirmed_count: z.int().min(1),
  failed_urls: UrlsSchema,
  unknown_urls: UrlsSchema,
  retired_urls: UrlsSchema,
  not_rechecked_urls: UrlsSchema,
  new_failures: z.int().min(0),
  rule_version: z.int().min(1),
});
export type RecheckRow = z.infer<typeof RecheckRowSchema>;

/** A `fix_rechecks` row to insert: the database gives its id, its date and a count of 1. */
export type NewRecheck = Omit<RecheckRow, 'id' | 'confirmed_count'>;

/** A fix's generation, by fix id. */
export type Generations = ReadonlyMap<string, number>;

export interface RepairHistoryStore {
  /** The latest generation of each of `fixIds` that has originals. */
  generations(fixIds: readonly string[], signal: AbortSignal): Promise<Map<string, number>>;
  /** The originals of each generation named. */
  originals(of: Generations, signal: AbortSignal): Promise<OriginalsRow[]>;
  /** The newest re-check of each generation named that has one. */
  latestRechecks(of: Generations, signal: AbortSignal): Promise<RecheckRow[]>;
  /** Inserts the rows; one whose key exists is left as it is. */
  freeze(rows: readonly NewOriginals[], signal: AbortSignal): Promise<void>;
  /** Inserts the rows; one whose key exists is left as it is. */
  record(rows: readonly NewRecheck[], signal: AbortSignal): Promise<void>;
  /**
   * Marks each row as confirmed by `checkId` and adds 1 to its count, only while the row still names
   * the check and the count given here, so of two saves that read the same row one applies.
   */
  confirm(rows: readonly RecheckRow[], checkId: string, signal: AbortSignal): Promise<void>;
}

/** Rows with address lists read per request. A list is at most 2,000 addresses, most a few. */
const LISTS_PER_READ = 25;
/** Rows written per request, at most; persist.ts's CHUNK_BYTES bounds their bytes. */
const ROWS_PER_WRITE = 100;

const ORIGINALS_COLUMNS = Object.keys(OriginalsRowSchema.shape).join(', ');
const RECHECK_COLUMNS = Object.keys(RecheckRowSchema.shape).join(', ');

type Row = Record<string, unknown>;
type Result = { data: unknown; error: { message: string } | null };

function rowsOf(what: string, { data, error }: Result): Row[] {
  if (error) throw new Error(`repair history: ${what}: ${error.message}`);
  return (data ?? []) as Row[];
}

/** Every row of a query: each page starts where the rows so far end, and an empty page ends it. */
async function paged(
  what: string,
  page: (from: number, to: number) => PromiseLike<Result>,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const got = rowsOf(what, await page(rows.length, rows.length + PAGE_ROWS - 1));
    if (got.length === 0) return rows;
    rows.push(...got);
  }
}

export function supabaseRepairHistoryStore(sb: SupabaseClient): RepairHistoryStore {
  return {
    async generations(fixIds, signal) {
      const latest = new Map<string, number>();
      for (const ids of inLists(fixIds)) {
        const rows = await paged('generations', (from, to) =>
          sb
            .from('fix_originals')
            .select('fix_id, generation')
            .in('fix_id', ids)
            .order('fix_id')
            .order('generation')
            .range(from, to)
            .abortSignal(signal),
        );
        for (const r of rows) {
          const id = String(r.fix_id);
          latest.set(id, Math.max(latest.get(id) ?? 0, Number(r.generation)));
        }
      }
      return latest;
    },

    async originals(of, signal) {
      const out: OriginalsRow[] = [];
      for (const generation of new Set(of.values())) {
        const ids = [...of].filter(([, g]) => g === generation).map(([id]) => id);
        for (const some of inLists(ids, LISTS_PER_READ)) {
          const rows = rowsOf(
            'originals',
            await sb
              .from('fix_originals')
              .select(ORIGINALS_COLUMNS)
              .eq('generation', generation)
              .in('fix_id', some)
              .abortSignal(signal),
          );
          out.push(...rows.map((r) => OriginalsRowSchema.parse(r)));
        }
      }
      return out;
    },

    async latestRechecks(of, signal) {
      const newest = new Map<string, string>();
      for (const ids of inLists([...of.keys()])) {
        const rows = await paged('re-checks', (from, to) =>
          sb
            .from('fix_rechecks')
            .select('id, fix_id, generation')
            .in('fix_id', ids)
            .order('recorded_at')
            .order('id')
            .range(from, to)
            .abortSignal(signal),
        );
        // Oldest first, so the last one seen of a fix's generation is its newest.
        for (const r of rows) {
          const id = String(r.fix_id);
          if (of.get(id) === Number(r.generation)) newest.set(id, String(r.id));
        }
      }
      const out: RecheckRow[] = [];
      for (const some of inLists([...newest.values()], LISTS_PER_READ)) {
        const rows = rowsOf(
          're-check lists',
          await sb.from('fix_rechecks').select(RECHECK_COLUMNS).in('id', some).abortSignal(signal),
        );
        out.push(...rows.map((r) => RecheckRowSchema.parse(r)));
      }
      return out;
    },

    async freeze(rows, signal) {
      for (const piece of rowPieces(rows, ROWS_PER_WRITE)) {
        rowsOf(
          'freeze',
          await sb
            .from('fix_originals')
            .upsert(piece, { onConflict: 'fix_id,generation', ignoreDuplicates: true })
            .abortSignal(signal),
        );
      }
    },

    async record(rows, signal) {
      for (const piece of rowPieces(rows, ROWS_PER_WRITE)) {
        rowsOf(
          'record',
          await sb
            .from('fix_rechecks')
            .upsert(piece, { onConflict: 'fix_id,generation,check_id', ignoreDuplicates: true })
            .abortSignal(signal),
        );
      }
    },

    async confirm(rows, checkId, signal) {
      // Rows last confirmed by the same check with the same count take the same update.
      const alike = new Map<string, RecheckRow[]>();
      for (const r of rows) {
        const key = `${r.last_confirmed_check_id} ${r.confirmed_count}`;
        alike.set(key, [...(alike.get(key) ?? []), r]);
      }
      for (const group of alike.values()) {
        const { last_confirmed_check_id: before, confirmed_count: count } = group[0]!;
        for (const ids of inLists(group.map((r) => r.id))) {
          rowsOf(
            'confirm',
            await sb
              .from('fix_rechecks')
              .update({ last_confirmed_check_id: checkId, confirmed_count: count + 1 })
              .in('id', ids)
              .eq('last_confirmed_check_id', before)
              .eq('confirmed_count', count)
              .abortSignal(signal),
          );
        }
      }
    },
  };
}
