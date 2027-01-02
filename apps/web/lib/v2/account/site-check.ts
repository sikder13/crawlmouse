import type { SupabaseClient } from '@supabase/supabase-js';
import type { CheckStanding } from '../view/first-check';
import { inHeadOrder } from '../view/under-way';

/** The states of a check that has not ended. */
const UNDER_WAY = ['queued', 'running', 'deferred'] as const;

/**
 * A site's check under way, as the site page picks it (`inHeadOrder`): of those that have not ended,
 * one that runs, then one that is queued, then one that is deferred, each the first queued. One request through the caller's session: row security (`is_member_for_site`) hides the
 * site, and its checks, from a caller without a seat that covers it, so null is a site that is not
 * the caller's, does not exist or was removed. `check` is null when none is under way.
 */
export async function readSiteCheck(
  session: SupabaseClient,
  siteId: string,
): Promise<{ check: CheckStanding | null } | null> {
  const { data, error } = await session
    .from('sites')
    .select(
      'id, checks!checks_site_id_fkey(id, status, queued_at, started_at, finished_at, deferred_until, progress)',
    )
    .eq('id', siteId)
    .is('removed_at', null)
    .in('checks.status', [...UNDER_WAY])
    .order('queued_at', { referencedTable: 'checks', ascending: true })
    .maybeSingle();
  if (error) throw new Error(`site check: ${error.message}`);
  if (!data) return null;
  const [check] = inHeadOrder((data as unknown as { checks: CheckStanding[] }).checks);
  if (!check) return { check: null };
  const { progress } = check;
  return {
    check: {
      ...check,
      // The head's two parts of the record; the rest of it is not sent.
      progress: progress && { steps: progress.steps, pages_crawled: progress.pages_crawled },
    },
  };
}
