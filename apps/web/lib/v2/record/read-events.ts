/**
 * The new event door's reader (issue #641, docs/ops/new-event-door.md): a site's events, newest first,
 * as far back as its account's plan reads. The limit is here because the read policies on
 * `public.changes` do not hold one. The plan is read from the site's own account, so no caller can
 * ask for more than it allows. It reads with the client it is given and decides no access: a caller
 * passes a site its viewer may read.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Change } from '@crawlmouse/types/v2';
import { effectiveTier, type Tier } from '../../entitlement-v2';
import { pagedRows } from '../monitor/paged';
import { ACCOUNT_CLOCK_COLUMNS, clockFromAccountRow } from '../pipeline/account-clock';
import { changeFromRow } from '../pipeline/rows';
import { AGENCY_HISTORY_MONTHS, PRO_HISTORY_DAYS } from '../watch-limits';

const DAY_MS = 86_400_000;
export { AGENCY_HISTORY_MONTHS, PRO_HISTORY_DAYS };

/** The oldest instant a tier reads at `now`, itself included; null when it reads no history. */
export function historyStart(tier: Tier, now: Date): Date | null {
  switch (tier) {
    case 'free':
      return null;
    case 'pro':
      return new Date(now.getTime() - PRO_HISTORY_DAYS * DAY_MS);
    case 'agency': {
      const start = new Date(now);
      const day = start.getUTCDate();
      start.setUTCMonth(start.getUTCMonth() - AGENCY_HISTORY_MONTHS);
      // 29 February a year back is 28 February, as Postgres counts it, not 1 March.
      if (start.getUTCDate() !== day) start.setUTCDate(0);
      return start;
    }
  }
}

export async function readEvents(
  sb: SupabaseClient,
  siteId: string,
  now: Date = new Date(),
): Promise<Change[]> {
  const site = await sb.from('sites').select('account_id').eq('id', siteId).maybeSingle();
  if (site.error) throw new Error(`reading events: site: ${site.error.code ?? 'error'}`);
  const accountId = (site.data?.account_id ?? null) as string | null;
  if (accountId === null) return [];
  const account = await sb
    .from('accounts')
    .select(ACCOUNT_CLOCK_COLUMNS)
    .eq('id', accountId)
    .maybeSingle();
  if (account.error) throw new Error(`reading events: account: ${account.error.code ?? 'error'}`);
  if (!account.data) return [];
  const clock = clockFromAccountRow(account.data as unknown as Record<string, unknown>);
  const since = historyStart(effectiveTier(clock, now), now);
  if (since === null) return [];
  const rows = await pagedRows<Record<string, unknown>>('reading events', (from, to) =>
    sb
      .from('changes')
      .select('*')
      .eq('site_id', siteId)
      .gte('detected_at', since.toISOString())
      .order('detected_at', { ascending: false })
      .order('id')
      .range(from, to),
  );
  return rows.map(changeFromRow);
}
