/**
 * The stored incidents of the Alerts list (issue #740): every read is over the caller's own session,
 * so row security (`is_member_for_site`) and the column grants apply, and each also names the account
 * acted in. It writes nothing.
 *
 * It asks the database four times whatever it finds: the live sites, their open incidents, those
 * closed in the window, and the messages about the ones listed. An account with no site stops after
 * the first, and one with no incident after the third. A read that fails throws, with Postgres's code
 * only: a message can quote a row.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { calendarDays, daysBefore } from '../format';
import { WINDOW_DAYS } from '../view/incidents';
import {
  IncidentDeliverySchema,
  StoredIncidentSchema,
  type StoredIncident,
  type StoredIncidentList,
} from './incident-stored';
import { incidentsOnFor } from './incident-state-switch';
import { IN_LIST, PAGE_ROWS } from './paged';

/** The most sites read, and the most incidents listed: an `in` filter names each of them. */
export const SITES_MAX = IN_LIST;
export const LIST_MAX = IN_LIST;
/** The most messages read: PostgREST gives no more in one answer. */
export const MESSAGES_MAX = PAGE_ROWS;

const SiteSchema = z.object({ id: z.string(), host: z.string() });
/** A message with what it is about, to put it with its incident. */
const ListedDeliverySchema = IncidentDeliverySchema.extend({
  incident_id: z.string(),
  site_id: z.string(),
});

const columns = (schema: z.ZodObject) => Object.keys(schema.shape).join(', ');

type Answer = { data: unknown; error: { code?: string } | null };

async function rowsOf<S extends z.ZodType>(
  what: string,
  schema: S,
  read: PromiseLike<Answer>,
): Promise<z.infer<S>[]> {
  const { data, error } = await read;
  if (error) throw new Error(`incident list: ${what}: ${error.code ?? 'error'}`);
  return z.array(schema).parse(data);
}

/**
 * The list for the account acted in, or null while either incident switch is off for it or for the
 * caller. `admin` is asked for the preview seat alone (`incidentsOnFor`).
 */
export async function readStoredIncidents(
  deps: {
    session: SupabaseClient;
    admin: SupabaseClient;
    env: Readonly<Record<string, string | undefined>>;
    now: Date;
  },
  who: { userId: string; accountId: string; timezone: string },
): Promise<StoredIncidentList | null> {
  const { session, admin, env } = deps;
  const { accountId, timezone } = who;
  if (!(await incidentsOnFor(env, admin, who))) return null;

  const found = await rowsOf(
    'sites',
    SiteSchema,
    session
      .from('sites')
      .select(columns(SiteSchema))
      .eq('account_id', accountId)
      .is('removed_at', null)
      .order('id')
      .limit(SITES_MAX + 1),
  );
  const hosts = new Map(found.slice(0, SITES_MAX).map((s) => [s.id, s.host]));
  const siteIds = [...hosts.keys()];
  const cut = { sites: found.length > SITES_MAX, open: false, closed: false, messages: false };
  if (siteIds.length === 0) return { sites: 0, rows: [], cut };

  const now = deps.now.toISOString();
  const incidents = () =>
    session.from('incidents').select(columns(StoredIncidentSchema)).in('site_id', siteIds);
  const [open, closed] = await Promise.all([
    rowsOf(
      'open incidents',
      StoredIncidentSchema,
      incidents()
        .is('closed_at', null)
        .order('opened_at', { ascending: false })
        .order('id')
        .limit(LIST_MAX + 1),
    ),
    // A day more than the window, whose first date the account's calendar decides below.
    rowsOf(
      'closed incidents',
      StoredIncidentSchema,
      incidents()
        .gte('closed_at', daysBefore(now, WINDOW_DAYS + 1, timezone))
        .order('closed_at', { ascending: false })
        .order('id')
        .limit(LIST_MAX + 1),
    ),
  ]);
  const recent = closed.filter((i) => calendarDays(i.closed_at!, now, timezone) <= WINDOW_DAYS);
  // The open ones come first; the closed ones take the places left.
  const shownOpen = open.slice(0, LIST_MAX);
  const shownClosed = recent.slice(0, LIST_MAX - shownOpen.length);
  cut.open = open.length > shownOpen.length;
  cut.closed = recent.length > shownClosed.length;
  // One that closed between the two reads is in both: it is listed once, as closed.
  const listed = [
    ...new Map([...shownOpen, ...shownClosed].map((i): [string, StoredIncident] => [i.id, i])),
  ]
    .map(([, i]) => i)
    .sort((a, b) => Date.parse(b.opened_at) - Date.parse(a.opened_at));
  if (listed.length === 0) return { sites: siteIds.length, rows: [], cut };

  const messages = await rowsOf(
    'messages',
    ListedDeliverySchema,
    session
      .from('incident_deliveries')
      .select(columns(ListedDeliverySchema))
      .in(
        'incident_id',
        listed.map((i) => i.id),
      )
      .in('site_id', siteIds)
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(MESSAGES_MAX),
  );
  cut.messages = messages.length >= MESSAGES_MAX;
  return {
    sites: siteIds.length,
    rows: listed.map((incident) => ({
      incident,
      host: hosts.get(incident.site_id)!,
      deliveries: messages.filter(
        (m) => m.incident_id === incident.id && m.site_id === incident.site_id,
      ),
    })),
    cut,
  };
}
