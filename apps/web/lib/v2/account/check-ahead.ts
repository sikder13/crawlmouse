import type { SupabaseClient } from '@supabase/supabase-js';
import { LINE_FRESH_S } from '../pipeline/big-audits';
import { MANUAL_BUCKET_S } from '../pipeline/deploy-bucket';

/**
 * The check of a site that a new one would only wait behind, or null when there is none. A run waits
 * PACE.claimWaits minutes for the site's running check and then fails `site_busy` (inngest/check.ts),
 * and a request counts against the day's re-checks whether or not it ran. So a press of "Run a check
 * now" is answered with the check there is.
 *
 * Two queued checks are not ahead: one whose heartbeat has stopped (its run never came), and a
 * re-check queued within its own bucket, which `requestCheck` finds and sends again. A deferred check
 * holds the site for no one.
 */
export async function checkAhead(
  admin: SupabaseClient,
  siteId: string,
  now: number,
): Promise<'running' | 'queued' | null> {
  const { data, error } = await admin
    .from('checks')
    .select('status, trigger, queued_at, heartbeat_at')
    .eq('site_id', siteId)
    .in('status', ['queued', 'running']);
  if (error) throw new Error(`checks failed: ${error.message}`);
  const rows = (data ?? []) as {
    status: 'queued' | 'running';
    trigger: string;
    queued_at: string;
    heartbeat_at: string | null;
  }[];
  if (rows.some((r) => r.status === 'running')) return 'running';
  const since = (ts: string) => (now - Date.parse(ts)) / 1000;
  const waits = rows.some(
    (r) =>
      since(r.heartbeat_at ?? r.queued_at) <= LINE_FRESH_S &&
      !(r.trigger === 'manual' && since(r.queued_at) <= MANUAL_BUCKET_S),
  );
  return waits ? 'queued' : null;
}
