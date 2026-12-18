import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * S-13: shortens the report's live share link to `days` from `now`, and sets
 * `reports.share_expires_at` to the same time so the Reports page says the right day. Only a link
 * that is not revoked and expires later is shortened; an expiry is never extended past 30 days.
 *
 * Answers the new expiry, or null when the link was not shortened.
 */
export async function shortenShareLink(
  admin: SupabaseClient,
  reportId: string,
  days: number,
  now: Date,
): Promise<string | null> {
  const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
  const updated = await admin
    .from('share_links')
    .update({ expires_at: expiresAt })
    .eq('report_id', reportId)
    .is('revoked_at', null)
    .gt('expires_at', expiresAt)
    .select('token_hash');
  if (updated.error || (updated.data ?? []).length === 0) return null;
  const report = await admin
    .from('reports')
    .update({ share_expires_at: expiresAt })
    .eq('id', reportId);
  return report.error ? null : expiresAt;
}
