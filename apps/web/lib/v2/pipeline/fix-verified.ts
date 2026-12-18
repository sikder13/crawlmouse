/**
 * S-14: `fix_verified {finding_type, hours_to_fix, plan}`, sent from the server once for each fix a
 * fix re-check (`checks.trigger` `fix_recheck`) confirmed, as the persist step wrote its `verified`
 * event. Never for a fix the re-check found again or could not measure, and never for a check of
 * another trigger. `hours_to_fix` is the hours from the fix's latest `marked_done` before the
 * verification (else from the finish of the check that first found it) to the verification, to one
 * decimal. The reads are the service role's, after the verification is stored; a failed read or
 * send never fails the persist.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { effectiveTier, type Tier } from '../../entitlement-v2';
import { ACCOUNT_CLOCK_COLUMNS, clockFromAccountRow } from './account-clock';
import { sendWithoutRequest, type Sender } from '../account/events';

export interface VerifiedFix {
  fix_id: string;
  type: string;
}

export interface VerifiedFacts {
  /** The check's trigger. */
  trigger: string | null;
  plan: Tier;
  /** Hours from the fix's mark (or first finding) to its verification, by fix id. */
  hours: Map<string, number>;
}

export type ReadVerifiedFacts = (
  checkId: string,
  accountId: string,
  fixIds: readonly string[],
) => Promise<VerifiedFacts>;

const HOUR = 60 * 60 * 1000;

export const hoursBetween = (from: string, to: string): number =>
  Math.max(0, Math.round(((Date.parse(to) - Date.parse(from)) / HOUR) * 10) / 10);

export function supabaseVerifiedFacts(sb: SupabaseClient): ReadVerifiedFacts {
  return async (checkId, accountId, fixIds) => {
    const check = await sb
      .from('checks')
      .select('trigger, finished_at')
      .eq('id', checkId)
      .maybeSingle();
    if (check.error) throw new Error(`fix_verified: checks read: ${check.error.message}`);
    const row = check.data as { trigger: string; finished_at: string | null } | null;
    const account = await sb
      .from('accounts')
      .select(ACCOUNT_CLOCK_COLUMNS)
      .eq('id', accountId)
      .maybeSingle();
    if (account.error) throw new Error(`fix_verified: accounts read: ${account.error.message}`);
    const plan: Tier =
      account.data === null
        ? 'free'
        : effectiveTier(clockFromAccountRow(account.data as Record<string, unknown>), new Date());
    const hours = new Map<string, number>();
    if (fixIds.length > 0 && row?.finished_at) {
      const fixes = await sb
        .from('site_fixes')
        .select('id, first_seen_check_id')
        .in('id', [...fixIds]);
      if (fixes.error) throw new Error(`fix_verified: site_fixes read: ${fixes.error.message}`);
      const events = await sb
        .from('fix_events')
        .select('fix_id, at, kind')
        .in('fix_id', [...fixIds]);
      if (events.error) throw new Error(`fix_verified: fix_events read: ${events.error.message}`);
      const firstIds = [
        ...new Set(
          ((fixes.data ?? []) as { first_seen_check_id: string }[]).map(
            (f) => f.first_seen_check_id,
          ),
        ),
      ];
      const firsts = firstIds.length
        ? await sb.from('checks').select('id, finished_at, queued_at').in('id', firstIds)
        : { data: [], error: null };
      if (firsts.error) throw new Error(`fix_verified: first checks read: ${firsts.error.message}`);
      const firstAt = new Map(
        (
          (firsts.data ?? []) as { id: string; finished_at: string | null; queued_at: string }[]
        ).map((c) => [c.id, c.finished_at ?? c.queued_at]),
      );
      const evs = (events.data ?? []) as { fix_id: string; at: string; kind: string }[];
      for (const f of (fixes.data ?? []) as { id: string; first_seen_check_id: string }[]) {
        const mine = evs
          .filter((e) => e.fix_id === f.id)
          .sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
        const verified = mine.filter((e) => e.kind === 'verified').at(-1);
        const at = verified?.at ?? row.finished_at;
        const mark = mine
          .filter((e) => e.kind === 'marked_done' && Date.parse(e.at) <= Date.parse(at))
          .at(-1);
        const from = mark?.at ?? firstAt.get(f.first_seen_check_id);
        if (from) hours.set(f.id, hoursBetween(from, at));
      }
    }
    return { trigger: row?.trigger ?? null, plan, hours };
  };
}

/**
 * Sends one `fix_verified` per verified fix when `checkId` is a fix re-check. `read` defaults to the
 * service role's reader, made on first use so a check with no verification opens no client.
 */
export async function sendFixVerified(
  checkId: string,
  accountId: string,
  verified: readonly VerifiedFix[],
  send: Sender = sendWithoutRequest,
  read?: ReadVerifiedFacts,
): Promise<number> {
  if (verified.length === 0) return 0;
  try {
    const reader =
      read ?? supabaseVerifiedFacts((await import('../../supabase/admin')).supabaseAdmin());
    const facts = await reader(
      checkId,
      accountId,
      verified.map((v) => v.fix_id),
    );
    if (facts.trigger !== 'fix_recheck') return 0;
    let sent = 0;
    for (const v of verified) {
      await send('fix_verified', accountId, {
        finding_type: v.type,
        hours_to_fix: facts.hours.get(v.fix_id) ?? 0,
        plan: facts.plan,
      }).catch(() => undefined);
      sent += 1;
    }
    return sent;
  } catch {
    return 0;
  }
}
