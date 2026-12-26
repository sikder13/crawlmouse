import type { SupabaseClient } from '@supabase/supabase-js';
import { getClientIp } from '@/lib/client-ip';
import {
  queuedEventId,
  supabaseResendQueued,
  type QueuedCheckRef,
  type ResendQueued,
} from '@/lib/v2/account/sites-store';
import { startLimits } from '../../checks/_lib/start-limits';

/**
 * The add that made this site may have failed at its send, leaving its check queued with nothing to
 * run it. A repeat add recovers it, from the add-site form or an import. The reads run here, through
 * the caller's own session; what they answer is the work to do after the response, so a slow or
 * failing send cannot hold back the answer. It re-sends under `queuedEventId`'s id, and a check
 * already sent runs once: Inngest drops an event whose id it has had within 24 hours, and
 * `claim_check` lets one run claim a queued check. A paused site is left alone, as the other starts
 * refuse one, and so is a site whose row this session cannot read. A repeat is counted as the public
 * start counts one, and over that limit it sends nothing.
 */
export async function strandedResend(
  sb: SupabaseClient,
  req: Request,
  site: Omit<ResendQueued, 'check'>,
  capOf: (accountId: string) => Promise<number>,
): Promise<(() => Promise<void>) | null> {
  const row = await sb.from('sites').select('paused_reason').eq('id', site.siteId).maybeSingle();
  if (row.error) throw new Error('sites read failed');
  if ((row.data as { paused_reason: string | null } | null)?.paused_reason !== null) return null;
  const latest = await sb
    .from('checks')
    .select('id, status, trigger, queued_at')
    .eq('site_id', site.siteId)
    .order('queued_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latest.error) throw new Error('checks read failed');
  const check = latest.data as (QueuedCheckRef & { status: string }) | null;
  if (check?.status !== 'queued' || queuedEventId(site.siteId, check) === null) return null;
  const ip = getClientIp(req);
  return async () => {
    try {
      if (ip !== 'unknown' && !(await startLimits.replay(ip))) return;
      // The re-sent check keeps the account's page cap (row 16).
      await supabaseResendQueued(capOf)({ ...site, check });
    } catch {
      // A fixed sentence: an upstream error's text can echo the event it was sent.
      console.error('[api/sites] a repeat add could not re-send its check (send)');
    }
  };
}
