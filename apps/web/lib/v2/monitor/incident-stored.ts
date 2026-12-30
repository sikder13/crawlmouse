/** The stored incident's shape, read by the server and the view without reading the database. */
import { z } from 'zod';
import { instantFromDb } from '../pipeline/rows';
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

/** The stored incident and its site, as the view needs them. */
export interface StoredIncidentRead {
  incident: StoredIncident;
  site: { id: string; accountId: string; host: string };
}
