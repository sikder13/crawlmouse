/**
 * A stored incident, read for its page and changed by a person (issue #663): "I'm on it"
 * (acknowledge) and "This is intended" (accept). The transitions are incidents.ts's; this stores
 * them in `public.incidents` and sends nothing.
 *
 * Every write is conditional on the row still being in the state it was read in, so a first
 * timestamp is never moved and an incident that recovered meanwhile stays recovered. An incident has
 * no account of its own: its account is its site's, read again before the write.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Change } from '@crawlmouse/types/v2';
import { z } from 'zod';
import { isId } from '../account/route';
import { readSite } from '../account/sites';
import { instantFromDb } from '../pipeline/rows';
import { readEvents } from '../record/read-events';
import { FivePartsSchema } from './five-parts';
import { incidentsOnFor } from './incident-state-switch';
import { LEVELS, accept, acknowledge, type Incident } from './incidents';

/** What the two switches are read from. */
type Env = Readonly<Record<string, string | undefined>>;

export const INCIDENT_ACTIONS = ['acknowledge', 'accept'] as const;
export type IncidentAction = (typeof INCIDENT_ACTIONS)[number];

/** The most a note holds, in characters as Postgres counts them (code points). */
export const NOTE_MAX = 500;

const at = z.string().transform((v) => instantFromDb(v));

const StoredIncidentSchema = z.object({
  id: z.string(),
  site_id: z.string(),
  cause_key: z.string(),
  level: z.enum(LEVELS),
  opened_at: at,
  last_seen_at: at,
  acknowledged_by: z.string().nullable(),
  acknowledged_at: at.nullable(),
  acknowledged_note: z.string().nullable(),
  accepted_by: z.string().nullable(),
  accepted_at: at.nullable(),
  accepted_note: z.string().nullable(),
  closed_at: at.nullable(),
  close_reason: z.enum(['recovered', 'accepted', 'superseded']).nullable(),
  five_part: FivePartsSchema.nullable(),
});

/** A row of `public.incidents`. Its text may quote the site: show it as text only. */
export type StoredIncident = z.infer<typeof StoredIncidentSchema>;

const COLUMNS = Object.keys(StoredIncidentSchema.shape).join(', ');

const failed = (what: string, error: { code?: string }): never => {
  throw new Error(`incident state: ${what}: ${error.code ?? 'error'}`);
};

/** The site of an incident the caller's own session may read, or null: row security decides. */
export async function incidentSiteId(session: SupabaseClient, id: string): Promise<string | null> {
  if (!isId(id)) return null;
  const { data, error } = await session
    .from('incidents')
    .select('site_id')
    .eq('id', id)
    .maybeSingle();
  if (error) failed('reading its site', error);
  return data === null ? null : (data as { site_id: string }).site_id;
}

async function stored(
  sb: SupabaseClient,
  id: string,
  siteId: string,
): Promise<StoredIncident | null> {
  const { data, error } = await sb
    .from('incidents')
    .select(COLUMNS)
    .eq('id', id)
    .eq('site_id', siteId)
    .maybeSingle();
  if (error) failed('reading it', error);
  return data === null ? null : StoredIncidentSchema.parse(data);
}

export interface IncidentPageRead {
  incident: StoredIncident;
  site: { id: string; accountId: string; host: string };
  /** The incident's own events, newest first, as far back as the account's plan reads. */
  events: Change[];
}

/**
 * An incident for its page: null for one that does not exist, is on another account's site or
 * outside the seat's sites, or while either switch is off for the caller. `session` is the caller's
 * own client and decides what they may read; `admin` then reads the events. It asks nothing of the
 * deliveries, so an incident whose urgent message the daily cap suppressed is returned like any
 * other. It writes nothing.
 */
export async function readIncidentForPage(
  deps: { session: SupabaseClient; admin: SupabaseClient; env: Env; now: Date },
  userId: string,
  id: string,
): Promise<IncidentPageRead | null> {
  const { session, admin, env, now } = deps;
  const siteId = await incidentSiteId(session, id);
  if (siteId === null) return null;
  const { data: member, error } = await session.rpc('is_member_for_site', { p_site: siteId });
  if (error) failed('membership', error);
  if (member !== true) return null;
  const site = await readSite(session, siteId);
  if (site === null || site.removed_at !== null) return null;
  if (!(await incidentsOnFor(env, admin, { accountId: site.account_id, userId }))) return null;
  const incident = await stored(session, id, siteId);
  if (incident === null) return null;
  const events = (await readEvents(admin, siteId, now)).filter((e) => e.incident_id === id);
  return { incident, site: { id: siteId, accountId: site.account_id, host: site.host }, events };
}

export interface IncidentChange {
  id: string;
  siteId: string;
  accountId: string;
  /** The verified session's user; the seat stored is their active one on the account. */
  userId: string;
  action: IncidentAction;
  note: string | null;
  now: Date;
}

export type IncidentOutcome =
  /** `changed` is false when the action had already been taken: nothing was written. */
  | { kind: 'ok'; changed: boolean; incident: StoredIncident }
  /** Closed before this action, for whatever reason it holds. */
  | { kind: 'closed'; incident: StoredIncident }
  | { kind: 'not_found' };

const taken = (action: IncidentAction, i: StoredIncident): boolean =>
  action === 'acknowledge' ? i.acknowledged_at !== null : i.close_reason === 'accepted';

const unchanged = (action: IncidentAction, incident: StoredIncident): IncidentOutcome =>
  taken(action, incident) ? { kind: 'ok', changed: false, incident } : { kind: 'closed', incident };

/** The later of two instants: a close may not come before the opening (`incidents_closed_after_open`). */
const notBefore = (now: Date, opened: string): string =>
  now.getTime() < Date.parse(opened) ? opened : now.toISOString();

/** The columns a transition sets, from the incident it made. */
function patchOf(change: IncidentChange, next: Incident, seatId: string, when: string) {
  return change.action === 'acknowledge'
    ? {
        acknowledged_by: seatId,
        acknowledged_at: next.acknowledged_at,
        ...(change.note === null ? {} : { acknowledged_note: change.note }),
      }
    : {
        accepted_by: seatId,
        accepted_at: when,
        closed_at: next.closed_at,
        close_reason: next.close_reason,
        ...(change.note === null ? {} : { accepted_note: change.note }),
      };
}

/**
 * Acknowledges or accepts an incident, over the service role. The caller has already established that
 * the user may act on the site; this checks again, right before the write, that the site is still the
 * account's, that the user still holds an active seat on it and that both switches are on.
 */
export async function changeIncident(
  sb: SupabaseClient,
  env: Env,
  change: IncidentChange,
): Promise<IncidentOutcome> {
  const { id, siteId, accountId, userId, action } = change;
  const incident = await stored(sb, id, siteId);
  if (incident === null) return { kind: 'not_found' };
  const when = notBefore(change.now, incident.opened_at);
  const next: Incident =
    action === 'acknowledge' ? acknowledge(incident, when) : accept(incident, when);
  if (next === incident) return unchanged(action, incident);

  const site = await sb
    .from('sites')
    .select('id')
    .eq('id', siteId)
    .eq('account_id', accountId)
    .is('removed_at', null)
    .maybeSingle();
  if (site.error) failed('reading the account of its site', site.error);
  if (site.data === null) return { kind: 'not_found' };
  const seat = await sb
    .from('seats')
    .select('id')
    .eq('account_id', accountId)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();
  if (seat.error) failed('reading the seat', seat.error);
  if (seat.data === null) return { kind: 'not_found' };
  if (!(await incidentsOnFor(env, sb, { accountId, userId }))) return { kind: 'not_found' };

  const write = sb
    .from('incidents')
    .update(patchOf(change, next, (seat.data as { id: string }).id, when))
    .eq('id', id)
    .eq('site_id', siteId)
    .is('closed_at', null);
  const { data, error } = await (
    action === 'acknowledge' ? write.is('acknowledged_at', null) : write
  )
    .select(COLUMNS)
    .maybeSingle();
  if (error) failed('storing it', error);
  if (data !== null)
    return { kind: 'ok', changed: true, incident: StoredIncidentSchema.parse(data) };

  // Another writer came first: say what is stored now, and leave it.
  const now = await stored(sb, id, siteId);
  return now === null ? { kind: 'not_found' } : unchanged(action, now);
}
