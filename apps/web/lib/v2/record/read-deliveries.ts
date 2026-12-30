/**
 * Who was told about an incident, when, and how it went (S-645): the typed reader of
 * `public.incident_deliveries`. The schemas name its columns and repeat its check constraints.
 *
 * It queries nothing: the rows come through the `DeliveryRows` port and are checked here. The port
 * over the database is delivery-rows.ts, behind both sprint switches. It hands timestamps over as UTC
 * with a trailing Z (`deliveryFromRow`).
 */
import { IdSchema, instant, TimestampSchema } from '@crawlmouse/types/v2';
import { z } from 'zod';
import { LEVELS } from '../monitor/incidents';
import { instantFromDb } from '../pipeline/rows';

/** What a delivery was: a message about one incident, a weekly digest, or a test. */
export const MESSAGE_KINDS = [
  'opened',
  'escalated',
  'recovered',
  'reminder',
  'digest',
  'test',
] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const DELIVERY_CHANNELS = ['email', 'slack', 'webhook'] as const;
export type DeliveryChannel = (typeof DELIVERY_CHANNELS)[number];

export const DELIVERY_STATUSES = ['pending', 'sent', 'failed', 'suppressed'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/** The kinds that name no incident; each other kind names one. */
const WITHOUT_INCIDENT: ReadonlySet<MessageKind> = new Set<MessageKind>(['digest', 'test']);
/** The statuses that say why; the others have no reason. */
const WITH_REASON: ReadonlySet<DeliveryStatus> = new Set<DeliveryStatus>(['failed', 'suppressed']);

const token = () => z.string().regex(/^[a-z0-9_]{1,40}$/);

const columns = {
  incident_id: IdSchema.nullable(),
  site_id: IdSchema,
  account_id: IdSchema,
  idempotency_key: z.string().min(1).max(200),
  message_kind: z.enum(MESSAGE_KINDS),
  level: z.enum(LEVELS),
  channel: z.enum(DELIVERY_CHANNELS),
  /** HMAC-SHA256 of the destination, in lower-case hex; the address or URL itself is not stored. */
  destination_hash: z.string().regex(/^[0-9a-f]{64}$/),
  /** What a person may be shown for the destination. */
  destination_label: z.string().min(1).max(120).nullable(),
  status: z.enum(DELIVERY_STATUSES),
  /** Why it failed or was suppressed: `bounced` for a bounced email. */
  reason: token().nullable(),
  attempts: z.int().min(0).max(5),
  http_status: z.int().min(100).max(599).nullable(),
  provider_message_id: z.string().max(200).nullable(),
  error_code: token().nullable(),
  next_retry_at: TimestampSchema.nullable(),
  created_at: TimestampSchema,
  sent_at: TimestampSchema.nullable(),
  updated_at: TimestampSchema,
};

const NewRow = z.strictObject(columns);
const StoredRow = z.strictObject({ id: IdSchema, ...columns });

/** The table's check constraints that read more than one column. */
function crossChecks(
  d: Omit<z.infer<typeof NewRow>, keyof typeof NOT_GRANTED> & { next_retry_at?: string | null },
  ctx: z.RefinementCtx,
): void {
  const refuse = (path: keyof typeof columns, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message });
  if (WITHOUT_INCIDENT.has(d.message_kind) !== (d.incident_id === null)) {
    refuse('incident_id', 'a digest or a test names no incident; every other message names one');
  }
  if (WITH_REASON.has(d.status) !== (d.reason !== null)) {
    refuse(
      'reason',
      'a failed or suppressed delivery has a reason; a pending or sent one has none',
    );
  }
  if ((d.status === 'sent') !== (d.sent_at !== null)) {
    refuse('sent_at', 'a sent delivery has the time it was sent; no other has one');
  }
  if (d.status === 'suppressed' && (d.attempts !== 0 || (d.next_retry_at ?? null) !== null)) {
    refuse('attempts', 'a suppressed delivery was not tried and is not retried');
  }
}

/** A row to insert: the database gives it its id. */
export const NewDeliverySchema = NewRow.superRefine(crossChecks);
export type NewDelivery = z.infer<typeof NewDeliverySchema>;

/** A stored row. */
export const DeliverySchema = StoredRow.superRefine(crossChecks);
export type Delivery = z.infer<typeof DeliverySchema>;

/** The columns of a stored row, as a select names them. */
export const DELIVERY_COLUMNS = Object.keys(StoredRow.shape).join(', ');

/** A row as the database answers it, its timestamps as UTC with a trailing Z. Throws on another shape. */
export function deliveryFromRow(row: Readonly<Record<string, unknown>>): Delivery {
  const at = (value: unknown) => (value === null ? null : instantFromDb(value));
  return DeliverySchema.parse({
    ...row,
    next_retry_at: at(row.next_retry_at),
    created_at: at(row.created_at),
    sent_at: at(row.sent_at),
    updated_at: at(row.updated_at),
  });
}

/** The columns a signed-in member's session is not granted (migration 20261229000004). */
const NOT_GRANTED = {
  idempotency_key: true,
  destination_hash: true,
  provider_message_id: true,
  next_retry_at: true,
} as const;
const MemberRow = StoredRow.omit(NOT_GRANTED);

/** The columns a signed-in member's session may select, for its `select`. */
export const MEMBER_DELIVERY_COLUMNS = Object.keys(MemberRow.shape).join(', ');

/** A stored row as a signed-in member's session reads it. */
export const MemberDeliverySchema = MemberRow.superRefine(crossChecks);
export type MemberDelivery = z.infer<typeof MemberDeliverySchema>;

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
 * The deliveries the query names, oldest first by `created_at`. The query is applied to the rows
 * again here, so a port that answers too widely shows no other site's deliveries. Throws on a row of
 * another shape. A member's session reads fewer columns, and passes `MemberDeliverySchema`.
 */
export async function readDeliveries(
  source: DeliveryRows,
  query: DeliveryQuery,
): Promise<Delivery[]>;
export async function readDeliveries(
  source: DeliveryRows,
  query: DeliveryQuery,
  schema: typeof MemberDeliverySchema,
): Promise<MemberDelivery[]>;
export async function readDeliveries(
  source: DeliveryRows,
  query: DeliveryQuery,
  schema: typeof DeliverySchema | typeof MemberDeliverySchema = DeliverySchema,
): Promise<MemberDelivery[]> {
  const rows: MemberDelivery[] = z.array(schema).parse(await source.rows(query));
  return rows
    .filter(
      (d) =>
        d.site_id === query.siteId &&
        (query.incidentId === undefined || d.incident_id === query.incidentId),
    )
    .sort((a, b) => instant(a.created_at) - instant(b.created_at));
}
