/**
 * Who was told about an incident, when, and how it went (S-645): the typed reader of delivery rows.
 *
 * It queries nothing. The deliveries table is not in the migrations on `main`, so the rows come
 * through the `DeliveryRows` port and are checked here; the tests give it fixtures. The port's
 * implementation over the database comes with the wiring, behind `V2_MONITORING_ENGINE`.
 */
import { IdSchema, instant, TimestampSchema } from '@crawlmouse/types/v2';
import { z } from 'zod';

/** What a delivery was: an incident's first message, its recovery, a weekly digest, or a test. */
export const DELIVERY_KINDS = ['opened', 'recovered', 'digest', 'test'] as const;
export type DeliveryKind = (typeof DELIVERY_KINDS)[number];

export const DELIVERY_CHANNELS = ['email', 'slack'] as const;
export type DeliveryChannel = (typeof DELIVERY_CHANNELS)[number];

/** The kinds about one incident; a digest and a test name none. */
export const INCIDENT_KINDS: ReadonlySet<DeliveryKind> = new Set<DeliveryKind>([
  'opened',
  'recovered',
]);

export const DeliverySchema = z
  .strictObject({
    site_id: IdSchema.nullable(),
    incident_id: IdSchema.nullable(),
    kind: z.enum(DELIVERY_KINDS),
    channel: z.enum(DELIVERY_CHANNELS),
    /** The destination as the row stores it; compared, never parsed. */
    destination: z.string().min(1),
    status: z.enum(['sent', 'failed']),
    /** Why it failed, `bounced` for a bounced email; null when it was sent. */
    reason: z
      .string()
      .regex(/^[a-z0-9_]{1,40}$/)
      .nullable(),
    at: TimestampSchema,
  })
  .refine((d) => INCIDENT_KINDS.has(d.kind) === (d.incident_id !== null), {
    message: 'an opened or recovered delivery names its incident; a digest or test names none',
    path: ['incident_id'],
  })
  .refine((d) => (d.status === 'failed') === (d.reason !== null), {
    message: 'a failed delivery has a reason; a sent one has none',
    path: ['reason'],
  });
export type Delivery = z.infer<typeof DeliverySchema>;

export interface DeliveryQuery {
  siteId: string;
  /** Only this incident's deliveries. */
  incidentId?: string;
}

/** Where the rows come from. */
export interface DeliveryRows {
  rows(query: DeliveryQuery): Promise<readonly unknown[]>;
}

/**
 * The deliveries the query names, oldest first. The query is applied to the rows again here, so a
 * port that answers too widely shows no other site's deliveries. Throws on a row of another shape.
 */
export async function readDeliveries(
  source: DeliveryRows,
  query: DeliveryQuery,
): Promise<Delivery[]> {
  const rows = z.array(DeliverySchema).parse(await source.rows(query));
  return rows
    .filter(
      (d) =>
        d.site_id === query.siteId &&
        (query.incidentId === undefined || d.incident_id === query.incidentId),
    )
    .sort((a, b) => instant(a.at) - instant(b.at));
}
