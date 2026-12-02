/**
 * The count a check built before #259 lacks (`coverage.links_not_all_held`), kept the first time one
 * of its audit pages has read every edge anyway (e1 note 036). Its next page then reads only the edges
 * into error pages, and no owner step is needed.
 *
 * Safe to do from a page read:
 * - the value is the same from any reader: it is counted from the check's stored pages and edges,
 *   which do not change once the check is graded, by the rule the page counts it with today;
 * - the update is guarded: it sets the key only on a graded check where it is still absent
 *   (`coverage->links_not_all_held is null`), so a count stored first, by the build or by another
 *   reader, is left as it is;
 * - it writes only the check the viewer was already allowed to read (`readableCheck` ran first), with
 *   the service role, and nothing from the request goes into it;
 * - it runs after the response, and its failure is caught: a page never waits on it or fails for it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export async function keepLinksHeld(
  sb: Pick<SupabaseClient, 'from'>,
  checkId: string,
  count: number,
): Promise<'kept' | 'already' | 'failed'> {
  try {
    const { data: row, error } = await sb
      .from('checks')
      .select('coverage')
      .eq('id', checkId)
      .in('status', ['finished', 'partial'])
      .maybeSingle();
    if (error) return 'failed';
    const coverage = (row as { coverage?: Record<string, unknown> | null } | null)?.coverage;
    if (!coverage || coverage.links_not_all_held != null) return 'already';
    const { data: written, error: writeError } = await sb
      .from('checks')
      .update({ coverage: { ...coverage, links_not_all_held: count } })
      .eq('id', checkId)
      .in('status', ['finished', 'partial'])
      .is('coverage->links_not_all_held', null)
      .select('id');
    if (writeError) return 'failed';
    return (written ?? []).length === 1 ? 'kept' : 'already';
  } catch {
    return 'failed';
  }
}
