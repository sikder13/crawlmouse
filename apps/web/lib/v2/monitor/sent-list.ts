/**
 * The stored messages of the Alerts page's Sent log (issue #747): every read is over the caller's own
 * session, so row security (`is_member_for_site`) and the column grants apply, and each also names the
 * account acted in or its sites. It writes nothing.
 *
 * It asks the database three times whatever it finds: the live sites, their messages, and the incidents
 * those messages name. An account with no site stops after the first, and messages that name no
 * incident after the second. A read that fails throws, with Postgres's code only: a message can quote a
 * row.
 *
 * Where a message went leaves here masked: a label that is not a masked address or a Slack channel is
 * dropped, and the view names the channel alone.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { calendarDays, daysBefore } from '../format';
import { instantFromDb } from '../pipeline/rows';
import {
  DELIVERY_CHANNELS,
  DELIVERY_STATUSES,
  MESSAGE_KINDS,
  type DeliveryChannel,
} from '../record/read-deliveries';
import { WINDOW_DAYS } from '../view/incidents';
import type { SentList } from '../view/stored-sent';
import { whatOf } from './incident-engine';
import { endedClause } from './incident-sentence';
import { StoredIncidentSchema } from './incident-stored';
import { incidentsOnFor } from './incident-state-switch';
import { IN_LIST } from './paged';

/** The most sites read, and the most messages listed: an `in` filter names each, or its incident. */
export const SENT_SITES_MAX = IN_LIST;
export const SENT_MAX = IN_LIST;

const at = z.string().transform((v) => instantFromDb(v));
const SiteSchema = z.object({ id: z.string(), host: z.string() });
/** A message of any kind: a digest or a test names no incident. */
const SentMessageSchema = z.object({
  id: z.string(),
  incident_id: z.string().nullable(),
  site_id: z.string(),
  message_kind: z.enum(MESSAGE_KINDS),
  channel: z.enum(DELIVERY_CHANNELS),
  destination_label: z.string().nullable(),
  status: z.enum(DELIVERY_STATUSES),
  reason: z.string().nullable(),
  created_at: at,
  sent_at: at.nullable(),
});
const LinkedIncidentSchema = StoredIncidentSchema.pick({
  id: true,
  site_id: true,
  cause_key: true,
  five_part: true,
});

const columns = (schema: z.ZodObject) => Object.keys(schema.shape).join(', ');

type Answer = { data: unknown; error: { code?: string } | null };

async function rowsOf<S extends z.ZodType>(
  what: string,
  schema: S,
  read: PromiseLike<Answer>,
): Promise<z.infer<S>[]> {
  const { data, error } = await read;
  if (error) throw new Error(`sent log: ${what}: ${error.code ?? 'error'}`);
  return z.array(schema).parse(data);
}

const ADDRESS = /([^\s@<>"'(),;:/]+)@([^\s@<>"'(),;:/]+)/gu;

/** Every address in the text as `o…@example.com`; one of a single character as `…@example.com`. */
export const maskAddresses = (text: string): string =>
  text.replace(ADDRESS, (_, local: string, domain: string) => {
    const [first, ...rest] = [...local];
    return `${rest.length ? first : ''}…@${domain}`;
  });

const MASKED = /^[^\s@/…]?…@[^\s@/…]+$/u;
const SLACK_CHANNEL = /^#[\p{L}\p{N}_-]+$/u;

/** What may be shown of a destination, or null for its channel alone. A webhook is never named. */
export function shownLabel(channel: DeliveryChannel, label: string | null): string | null {
  if (label === null || channel === 'webhook') return null;
  if (channel === 'slack') return SLACK_CHANNEL.test(label) ? label : null;
  const masked = maskAddresses(label.trim());
  return MASKED.test(masked) ? masked : null;
}

/**
 * The log for the account acted in, or null while either incident switch is off for it or for the
 * caller. `admin` is asked for the preview seat alone (`incidentsOnFor`).
 */
export async function readSentLog(
  deps: {
    session: SupabaseClient;
    admin: SupabaseClient;
    env: Readonly<Record<string, string | undefined>>;
    now: Date;
  },
  who: { userId: string; accountId: string; timezone: string },
): Promise<SentList | null> {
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
      .limit(SENT_SITES_MAX + 1),
  );
  const sites = found.slice(0, SENT_SITES_MAX);
  const hosts = new Map(sites.map((s) => [s.id, s.host]));
  const siteIds = [...hosts.keys()];
  const cut = { sites: found.length > sites.length, messages: false };
  if (siteIds.length === 0) return { sites: 0, rows: [], cut };

  const now = deps.now.toISOString();
  // A day more than the window, whose first date the account's calendar decides below.
  const read = await rowsOf(
    'messages',
    SentMessageSchema,
    session
      .from('incident_deliveries')
      .select(columns(SentMessageSchema))
      .eq('account_id', accountId)
      .in('site_id', siteIds)
      .gte('created_at', daysBefore(now, WINDOW_DAYS + 1, timezone))
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(SENT_MAX + 1),
  );
  const recent = read.filter((m) => calendarDays(m.created_at, now, timezone) <= WINDOW_DAYS);
  const listed = recent.slice(0, SENT_MAX);
  cut.messages = recent.length > listed.length;

  const incidentIds = [...new Set(listed.flatMap((m) => m.incident_id ?? []))];
  const incidents = incidentIds.length
    ? await rowsOf(
        'incidents',
        LinkedIncidentSchema,
        session
          .from('incidents')
          .select(columns(LinkedIncidentSchema))
          .in('id', incidentIds)
          .in('site_id', siteIds),
      )
    : [];
  const byId = new Map(incidents.map((i) => [i.id, i]));

  /** The recovery mail's own words for the end; null for a cause that names no crawler or page. */
  const ended = (causeKey: string) => {
    const what = whatOf(causeKey);
    return what && maskAddresses(endedClause(what));
  };

  return {
    sites: siteIds.length,
    rows: listed.map((m) => {
      const incident = m.incident_id === null ? undefined : byId.get(m.incident_id);
      return {
        id: m.id,
        host: hosts.get(m.site_id)!,
        kind: m.message_kind,
        channel: m.channel,
        to: shownLabel(m.channel, m.destination_label),
        status: m.status,
        reason: m.reason,
        recordedAt: m.created_at,
        sentAt: m.sent_at,
        // Only an incident read on the message's own site.
        incident:
          incident?.site_id === m.site_id
            ? {
                id: incident.id,
                changed: incident.five_part && maskAddresses(incident.five_part.what_changed),
                ended: ended(incident.cause_key),
              }
            : null,
      };
    }),
    cut,
  };
}
