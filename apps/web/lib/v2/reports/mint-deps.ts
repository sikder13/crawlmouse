/**
 * `mintV2`'s dependencies over Supabase: `session` is the caller's own client (their auth and RLS),
 * `admin` the service role. The checks a caller's session makes come first in `mintV2`; nothing here
 * reads with `admin` before them.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { captureServerEvent } from '../../analytics-server';
import { readEntitlement } from '../account/viewer';
import { normalizeDomain } from '../../domain';
import { hostTakenDown } from '../../host-takedown';
import { MINT_REPORTS_PER_DAY } from '../../limits';
import { checkRateLimit } from '../../rate-limit';

const DAY_MS = 24 * 60 * 60 * 1000;
import { newReportSlug } from '../../slug';
import { verifyTurnstileToken } from '../../turnstile';
import { findCheck, siteOf } from '../fixtures';
import { loadCheckWithHistory, supabaseCheckReader } from '../pipeline/load';
import { buildPublicSnapshot } from './build-snapshot';
import type { MintV2Deps } from './mint';
import type { PublishableCheck } from './publishable';

export function supabaseMintDeps(
  session: SupabaseClient,
  admin: SupabaseClient,
  cookieHeader: string | null,
): MintV2Deps {
  return {
    async user() {
      const { data } = await session.auth.getUser();
      return data.user ? { id: data.user.id } : null;
    },
    async checkAsCaller(checkId) {
      const { data, error } = await session
        .from('checks')
        .select('site_id, status, coverage')
        .eq('id', checkId)
        .maybeSingle();
      if (error) throw new Error(`mint: reading check ${checkId}: ${error.message}`);
      return data
        ? {
            siteId: data.site_id as string,
            status: data.status as string,
            coverage: (data.coverage ?? null) as PublishableCheck['coverage'],
          }
        : null;
    },
    async isMemberForSite(siteId) {
      const { data, error } = await session.rpc('is_member_for_site', { p_site: siteId });
      if (error) throw new Error(`is_member_for_site failed: ${error.message}`);
      return data === true;
    },
    async mayMint(siteId) {
      // Through the session: `seat_may` reads `auth.uid()`, which the service role does not carry.
      const site = await session.from('sites').select('account_id').eq('id', siteId).maybeSingle();
      if (site.error) throw new Error(`mint: reading site ${siteId}: ${site.error.message}`);
      const accountId = (site.data as { account_id: string | null } | null)?.account_id;
      if (!accountId) return false;
      const { data, error } = await session.rpc('seat_may', {
        p_account: accountId,
        p_action: 'mint_report',
      });
      if (error) throw new Error(`seat_may failed: ${error.message}`);
      return data === true;
    },
    rateLimit: (key) => checkRateLimit(key, MINT_REPORTS_PER_DAY, DAY_MS),
    verifyTurnstile: verifyTurnstileToken,
    async hostTakenDown(siteId) {
      const { data, error } = await admin
        .from('sites')
        .select('host')
        .eq('id', siteId)
        .maybeSingle();
      if (error || !data) throw new Error('mint: reading the site for its takedown failed');
      return hostTakenDown(admin, normalizeDomain(data.host as string));
    },
    async slugForCheck(checkId) {
      const { data, error } = await admin
        .from('public_reports')
        .select('slug')
        .eq('check_id', checkId)
        .maybeSingle();
      if (error) throw new Error(`mint: reading the report of check ${checkId}: ${error.message}`);
      return (data?.slug as string | undefined) ?? null;
    },
    async snapshotOf(checkId, mintedAt) {
      // With the site's earlier checks, as the audit page reads it: the fixes of a later check name
      // the check that first saw them (F-261).
      const dataset = await loadCheckWithHistory(supabaseCheckReader(admin), checkId);
      return {
        snapshot: buildPublicSnapshot(dataset, checkId, mintedAt),
        accountId: siteOf(dataset, findCheck(dataset, checkId)).account_id,
      };
    },
    insert: async (row) => admin.from('public_reports').insert(row),
    reportMinted: async (accountId, userId) => {
      await captureServerEvent(cookieHeader, {
        event: 'report_minted',
        distinctId: userId,
        accountId,
        properties: { kind: 'v2' },
      });
      // S-13: a new public link is a share link the owner created: one `report_shared`.
      const entitlement = await readEntitlement(session, accountId, new Date()).catch(() => null);
      await captureServerEvent(cookieHeader, {
        event: 'report_shared',
        distinctId: userId,
        accountId,
        properties: { kind: 'public_link', format: 'html', plan: entitlement?.tier ?? 'unknown' },
      });
    },
    newSlug: newReportSlug,
    now: () => new Date(),
  };
}
