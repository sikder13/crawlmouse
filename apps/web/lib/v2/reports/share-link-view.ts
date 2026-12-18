/**
 * S-13: `share_viewed` for a report-file share link (`/s/<token>`), and the referral cookie a later
 * first login reads for `share_signup`.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { hashShareToken, isShareToken } from './share';
import { encodeShareRef, sendShareViewed, viewerIsOwner, type ShareRef } from './share-events';
import { supabaseServer } from '../../supabase/server';

export interface LinkFacts {
  reportId: string;
  accountId: string | null;
  kind: string;
  expired: boolean;
  revoked: boolean;
}

/** The link's account, kind and why it does not open, read with the service role; null if unknown. */
export async function linkFacts(
  admin: SupabaseClient,
  token: string,
  now: Date,
): Promise<LinkFacts | null> {
  if (!isShareToken(token)) return null;
  const link = await admin
    .from('share_links')
    .select('report_id, expires_at, revoked_at')
    .eq('token_hash', hashShareToken(token))
    .maybeSingle();
  if (link.error || !link.data) return null;
  const row = link.data as { report_id: string; expires_at: string; revoked_at: string | null };
  const report = await admin
    .from('reports')
    .select('account_id, kind')
    .eq('id', row.report_id)
    .maybeSingle();
  const r = report.data as { account_id: string; kind: string } | null;
  return {
    reportId: row.report_id,
    accountId: r?.account_id ?? null,
    kind: r?.kind ?? 'share_link',
    expired: Date.parse(row.expires_at) <= now.getTime(),
    revoked: row.revoked_at !== null,
  };
}

/** Sends `share_viewed` unless the viewer is on the report's account. Never throws. */
export async function recordShareLinkView(
  admin: SupabaseClient,
  cookieHeader: string | null,
  facts: LinkFacts,
): Promise<void> {
  try {
    const who = await viewerIsOwner(await supabaseServer(), admin, facts.accountId);
    if (who.owner) return;
    await sendShareViewed(cookieHeader, facts.accountId, {
      kind: 'share_link',
      expired: facts.expired,
      revoked: facts.revoked,
      viewer_signed_in: who.signedIn,
    });
  } catch {
    // An event never changes the answer.
  }
}

export const shareRefCookie = (ref: ShareRef, seconds: number) =>
  `cm_share_ref=${encodeShareRef(ref)}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;
