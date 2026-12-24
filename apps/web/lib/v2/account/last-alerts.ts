/**
 * The last alert of each site and what each channel answered (issue #525), from `alert_events`, for
 * the monitoring status on the dashboard and the site page.
 *
 * Read through the caller's own session: row security lets a seat read the alerts of the sites it
 * covers and no other's. A suppressed row was deliberately not sent, so it is not an alert and is
 * passed over.
 *
 * What a row can say (monitor/alerts.ts): a Slack `sent` means Slack's webhook took the message; an
 * email `sent` means the mail provider accepted it for at least one seat, and no record says whether
 * it reached the inbox.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

export type AlertChannel = 'email' | 'slack';
export type AlertOutcome = 'sent' | 'failed' | 'retrying';

export interface LastAlert {
  /** When the alert's newest send was recorded, an ISO instant. */
  at: string;
  channels: { channel: AlertChannel; outcome: AlertOutcome }[];
}

/** By site id: the last alert, or null for a site with none. A site whose read failed is absent. */
export type LastAlerts = ReadonlyMap<string, LastAlert | null>;

/** One check's alert is at most a row per rule kind (6) and channel (2). */
const ROWS_OF_ONE_ALERT = 12;

const Rows = z.array(
  z.object({
    check_id: z.string(),
    channel: z.enum(['email', 'slack']),
    status: z.enum(['sent', 'failed']),
    reason: z.string().nullable(),
    sent_at: z.string(),
  }),
);

async function lastAlert(session: SupabaseClient, siteId: string): Promise<LastAlert | null> {
  const { data, error } = await session
    .from('alert_events')
    .select('check_id, channel, status, reason, sent_at')
    .eq('site_id', siteId)
    .in('status', ['sent', 'failed'])
    .order('sent_at', { ascending: false })
    .limit(ROWS_OF_ONE_ALERT);
  if (error) throw new Error(`alert_events: ${error.code ?? 'error'}`);
  const rows = Rows.parse(data);
  const newest = rows[0];
  if (!newest) return null;
  // An alert is one check's: its rules' rows on each channel, sent together.
  const alert = rows.filter((r) => r.check_id === newest.check_id);
  const channels = (['email', 'slack'] as const).flatMap((channel) => {
    const own = alert.filter((r) => r.channel === channel);
    if (!own.length) return [];
    const outcome: AlertOutcome = own.some((r) => r.status === 'sent')
      ? 'sent'
      : own.some((r) => r.reason === 'send_retrying')
        ? 'retrying'
        : 'failed';
    return [{ channel, outcome }];
  });
  return { at: new Date(newest.sent_at).toISOString(), channels };
}

/**
 * Each site's last alert. The status is a secondary line, so a failed read costs that site's line
 * alone: the site is left out, which the page shows as not known, and never as "no alert yet". The
 * error's name and code are logged, not a row.
 */
export async function readLastAlerts(
  session: SupabaseClient,
  siteIds: readonly string[],
): Promise<LastAlerts> {
  const read = await Promise.all(
    siteIds.map(async (id): Promise<[string, LastAlert | null][]> => {
      try {
        return [[id, await lastAlert(session, id)]];
      } catch (e) {
        console.error('[last-alerts] read failed', {
          error: e instanceof z.ZodError ? 'unexpected row' : e instanceof Error ? e.message : '',
        });
        return [];
      }
    }),
  );
  return new Map(read.flat());
}
