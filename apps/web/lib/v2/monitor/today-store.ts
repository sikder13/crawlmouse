/**
 * The Today board's reads (issue #647): the last looks, the incidents with who was told of
 * them, and the client alert routes of the sites given. Every read goes through the caller's own
 * session, so row security (`is_member_for_site`) holds a seat to the sites it covers, and names the
 * site ids the account's own read returned (`loadAccountDataset`) besides.
 *
 * Each read is one request for all the sites, and they run together: four with incidents on, two
 * without, however many clients there are. The sites' changes are not read here: the account's read holds
 * them already.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { AccountDataset } from '../view/account';
import type { TodayClient } from '../view/agency-today';
import { DELIVERY_CHANNELS, DELIVERY_STATUSES, MESSAGE_KINDS } from '../record/read-deliveries';
import { LEVELS } from './incidents';
import { RECENT_MS, todayClients, type TodayOptions, type TodayRecords } from './today-clients';

/** The looks the engine runs by itself. A manual look is asked for, so it is not one it missed. */
export const SCHEDULED_LOOKS = ['hourly_robots_day', 'daily_look'] as const;
/** The looks a row reads: a manual look that read the site counts as one that is due does. */
const BOARD_LOOKS = [...SCHEDULED_LOOKS, 'manual_look'] as const;
/**
 * Looks read of each site: the most three days store, two scheduled and six manual a day
 * (`MANUAL_LOOKS_PER_DAY`), so manual looks do not leave out the last scheduled look of each kind.
 */
const LOOKS_PER_SITE = 24;

// Read through the caller's session, whose grant on `looks` leaves `body` out.
const LOOK_COLUMNS = 'kind, outcome, reason, started_at, finished_at, read_count';
const INCIDENT_COLUMNS = 'id, site_id, opened_at, closed_at, level, five_part';
const DELIVERIES =
  'incident_deliveries!incident_deliveries_incident_id_fkey' +
  '(message_kind, channel, destination_label, status)';

const SitesLooks = z.array(
  z.object({
    id: z.string(),
    looks: z.array(
      z.object({
        kind: z.enum(BOARD_LOOKS),
        outcome: z.enum(['unchanged', 'changed', 'failed', 'refused']),
        reason: z.string().nullable(),
        started_at: z.string(),
        finished_at: z.string().nullable(),
        read_count: z.number(),
      }),
    ),
  }),
);
const Incidents = z.array(
  z.object({
    id: z.string(),
    site_id: z.string(),
    opened_at: z.string(),
    closed_at: z.string().nullable(),
    level: z.enum(LEVELS),
    five_part: z.object({ what_changed: z.string().min(1) }).nullable(),
    incident_deliveries: z.array(
      z.object({
        message_kind: z.enum(MESSAGE_KINDS),
        channel: z.enum(DELIVERY_CHANNELS),
        destination_label: z.string().nullable(),
        status: z.enum(DELIVERY_STATUSES),
      }),
    ),
  }),
);
const Routes = z.array(
  z.object({
    site_id: z.string().nullable(),
    client_key: z.string().nullable(),
    enabled: z.boolean(),
  }),
);

/** The rows of one answer. An error names what was read and Postgres's code only. */
async function rows<T>(
  what: string,
  schema: z.ZodType<T>,
  query: PromiseLike<{ data: unknown; error: { code?: string } | null }>,
): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(`today board: reading ${what}: ${error.code ?? 'error'}`);
  return schema.parse(data ?? []);
}

/** What is stored of `siteIds`, all of `accountId`, as of `now`; nothing is asked for no site. */
export async function readTodayRecords(
  session: SupabaseClient,
  accountId: string,
  siteIds: readonly string[],
  { now, incidents: withIncidents }: Pick<TodayOptions, 'now' | 'incidents'>,
): Promise<TodayRecords> {
  if (siteIds.length === 0) return { looks: new Map(), incidents: [], routes: [] };
  const ids = [...siteIds];
  const incidents = () =>
    session.from('incidents').select(`${INCIDENT_COLUMNS}, ${DELIVERIES}`).in('site_id', ids);
  const [sites, open, recovered, routes] = await Promise.all([
    rows(
      'looks',
      SitesLooks,
      session
        .from('sites')
        .select(`id, looks!looks_site_id_fkey(${LOOK_COLUMNS})`)
        .in('id', ids)
        .in('looks.kind', [...BOARD_LOOKS])
        .order('started_at', { referencedTable: 'looks', ascending: false })
        .limit(LOOKS_PER_SITE, { referencedTable: 'looks' }),
    ),
    withIncidents ? rows('open incidents', Incidents, incidents().is('closed_at', null)) : [],
    withIncidents
      ? rows(
          'recovered incidents',
          Incidents,
          incidents()
            .eq('close_reason', 'recovered')
            .gte('closed_at', new Date(now.getTime() - RECENT_MS).toISOString()),
        )
      : [],
    rows(
      'client alert routes',
      Routes,
      session
        .from('client_alert_routes')
        .select('site_id, client_key, enabled')
        .eq('account_id', accountId),
    ),
  ]);
  return {
    looks: new Map(sites.map((s) => [s.id, s.looks])),
    incidents: [...open, ...recovered],
    routes,
  };
}

/**
 * The board's rows for the account `d` holds, as `loadAccountDataset` read it for the caller: its live
 * sites the caller's seat covers, less the staging copies, as the client matrix lists them.
 */
export async function readTodayClients(
  session: SupabaseClient,
  d: Pick<AccountDataset, 'sites' | 'checks' | 'changes'>,
  accountId: string,
  options: TodayOptions,
): Promise<TodayClient[]> {
  const sites = d.sites.filter((s) => s.staging_of_site_id === null && s.account_id === accountId);
  const records = await readTodayRecords(
    session,
    accountId,
    sites.map((s) => s.id),
    options,
  );
  return todayClients({ ...d, sites }, records, options);
}
