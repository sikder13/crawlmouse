/**
 * Who was told about a stored incident (issue #726), for its page: one read of
 * `public.incident_deliveries` over the caller's own session, so row security and the column grants
 * apply. It takes an incident already opened for the caller (`openStoredIncident`) and writes nothing.
 *
 * `next_retry_at` is not granted to a signed-in caller, so it is not asked for: naming it would refuse
 * the whole read.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  IncidentDeliverySchema,
  type IncidentHistory,
  type StoredIncidentRead,
} from './incident-stored';

/** The most messages the page lists. One more is read, to know whether any was left out. */
export const HISTORY_MAX = 100;

const COLUMNS = Object.keys(IncidentDeliverySchema.shape).join(', ');

/** A failed read is an answer of its own, so the page can say so and keep the rest. */
export async function readIncidentHistory(
  session: SupabaseClient,
  { incident, site }: Pick<StoredIncidentRead, 'incident' | 'site'>,
): Promise<IncidentHistory> {
  try {
    const { data, error } = await session
      .from('incident_deliveries')
      .select(COLUMNS)
      .eq('incident_id', incident.id)
      .eq('site_id', site.id)
      .eq('account_id', site.accountId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(HISTORY_MAX + 1);
    if (error) return unread(error.code);
    const rows = IncidentDeliverySchema.array().parse(data);
    const more = rows.length > HISTORY_MAX;
    if (more) rows.pop();
    return { read: true, deliveries: rows, more };
  } catch (e) {
    return unread(e instanceof Error ? e.name : undefined);
  }
}

/** Logs a code or an error's name, never a message, which may quote a row. */
function unread(code: string | undefined): IncidentHistory {
  console.error('[incident-history] read failed', { code: code ?? 'error' });
  return { read: false };
}
