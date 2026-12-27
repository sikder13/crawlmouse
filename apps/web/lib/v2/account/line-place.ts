import type { SupabaseClient } from '@supabase/supabase-js';
import { bigPlace, readOpenChecks } from '../pipeline/big-line';
import { supabaseCheckReader } from '../pipeline/load';

/**
 * The places in line of these checks, by check id; one that is in no line is left out. The line runs
 * across accounts, so it is read with the service role: a caller passes only checks its reader's own
 * session has already read, and gets back those checks' numbers and nothing of anyone else's.
 */
export async function readPlaces(
  admin: SupabaseClient,
  checkIds: readonly string[],
  now: number = Date.now(),
): Promise<ReadonlyMap<string, number>> {
  if (checkIds.length === 0) return new Map();
  const open = await readOpenChecks(supabaseCheckReader(admin));
  return new Map(
    checkIds.flatMap((id) => {
      const place = bigPlace(open, id, now);
      return place === null ? [] : [[id, place] as const];
    }),
  );
}
