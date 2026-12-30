/** The stored incident's shape, read by the server and the view without reading the database. */
import { z } from 'zod';
import { instantFromDb } from '../pipeline/rows';
import { DELIVERY_CHANNELS, DELIVERY_STATUSES, MESSAGE_KINDS } from '../record/read-deliveries';
import { FivePartsSchema } from './five-parts';
import { LEVELS } from './incidents';

const at = z.string().transform((v) => instantFromDb(v));

export const StoredIncidentSchema = z.object({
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

/** What the incident page shows of a row of `public.incident_deliveries`. */
export const IncidentDeliverySchema = z.object({
  id: z.string(),
  /** A digest or a test names no incident, so neither is one of an incident's messages. */
  message_kind: z.enum(MESSAGE_KINDS).exclude(['digest', 'test']),
  channel: z.enum(DELIVERY_CHANNELS),
  destination_label: z.string().nullable(),
  status: z.enum(DELIVERY_STATUSES),
  reason: z.string().nullable(),
  created_at: at,
  sent_at: at.nullable(),
});
export type IncidentDelivery = z.infer<typeof IncidentDeliverySchema>;

/** An incident's messages, newest first; `more` when older ones were left out. Or the read failed. */
export type IncidentHistory =
  | { read: true; deliveries: IncidentDelivery[]; more: boolean }
  | { read: false };

/** The stored incident and its site, as the view needs them. */
export interface StoredIncidentRead {
  incident: StoredIncident;
  site: { id: string; accountId: string; host: string };
  /** Left out when it was not asked for: the view then has no history section. */
  history?: IncidentHistory;
}

/** The incidents of the sites a seat covers, as the Alerts list needs them (issue #740). */
export interface StoredIncidentList {
  /** How many live sites were read. */
  sites: number;
  /** Newest opened first; each with its messages, newest first. */
  rows: { incident: StoredIncident; host: string; deliveries: IncidentDelivery[] }[];
  /** What a limit left out, if anything. */
  cut: { sites: boolean; open: boolean; closed: boolean; messages: boolean };
}
