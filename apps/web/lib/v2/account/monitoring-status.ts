/**
 * The monitoring status the dashboard and the site page show (issue #696), read with the signed-in
 * caller's own client.
 */
import 'server-only';
import * as Sentry from '@sentry/nextjs';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Tier } from '../../entitlement-v2';
import { monitoringUiOn } from '../sprint-switch';
import {
  monitoringStatus,
  watchedSites,
  type MonitoringStatusView,
} from '../view/monitoring-status';
import { readToday } from './timeline-read';

/**
 * Today's line for each watched site of `sites`, which the caller's page has already read as sites of
 * the account shown. Null, with nothing read, where V2_MONITORING_UI is off for the caller, on Free,
 * and where no site is watched. A failed read is reported, and each line then says so.
 */
export async function readMonitoringStatus(
  session: SupabaseClient,
  { userId, tier, timezone }: { userId: string; tier: Tier; timezone: string },
  sites: readonly {
    id: string;
    host: string;
    staging_of_site_id: string | null;
    paused: boolean;
  }[],
  now: Date,
): Promise<MonitoringStatusView[] | null> {
  if (!monitoringUiOn(userId) || tier === 'free') return null;
  const watched = watchedSites(sites);
  if (watched.length === 0) return null;
  const ids = watched.map((s) => s.id);
  const read = await readToday(session, ids, now).catch((cause: unknown) => {
    Sentry.captureException(cause);
    return null;
  });
  return monitoringStatus(watched, read, { plan: tier, zone: timezone, now: now.toISOString() });
}
