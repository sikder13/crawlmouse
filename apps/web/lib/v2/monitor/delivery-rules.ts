/**
 * Who is told, when, and how it is stored (S-645). Pure: it plans deliveries and shapes their
 * `public.incident_deliveries` rows, and sends and stores nothing. Called by nothing yet.
 *
 * | What           | When                                          | Row                             |
 * | -------------- | --------------------------------------------- | ------------------------------- |
 * | Urgent         | at once, to every channel set for the site    | `opened`                        |
 * | Worth knowing  | the weekly digest, Friday 09:00 account time  | `digest`, `incident_id` null    |
 * | For the record | not sent; shown on the Timeline               | none                            |
 * | Recovered      | at once, to everyone told about the incident  | `recovered`                     |
 * | A test alert   | at once                                       | `test`, `incident_id` null      |
 *
 * The table also holds `escalated` and `reminder`. No rule here plans either.
 */
import { maskEmail } from '../../auth/mask-email';
import { nextWeekly } from '../format';
import { NewDeliverySchema, type NewDelivery } from '../record/read-deliveries';
import { LEVELS, type Incident, type Level, type SightingAnswer } from './incidents';

/** One place a message goes, as its delivery row names it: the address or URL is not here. */
export type Destination = Pick<NewDelivery, 'channel' | 'destination_hash' | 'destination_label'>;

/** Why a destination is stored without a message being sent to it. */
export interface NotSent {
  status: 'suppressed' | 'failed';
  reason: string;
  /** A failure worth another try later. */
  retry?: true;
}

/** A destination as the resolver answers it (issue #749): whose it is, and whether to send to it. */
export type Resolved = Destination & {
  /** The client's own address or channel, not the agency's. */
  client?: true;
  notSent?: NotSent;
  /** The client as such: its row is stored only when no destination of the client's was told. */
  ifUntold?: true;
};

export const sameDestination = (a: Destination, b: Destination): boolean =>
  a.channel === b.channel && a.destination_hash === b.destination_hash;

/** Whether an incident of this level is told where `min` is the least level to tell. */
export const atLeast = (level: Level, min: Level): boolean =>
  LEVELS.indexOf(level) <= LEVELS.indexOf(min);

/** An address as a row may show it: `o…@example.com`, and `…@example.com` for one of one character. */
export function emailLabel(address: string): string | null {
  const masked = maskEmail(address)?.replace(/^[^…]@/, '…@') ?? null;
  return masked !== null && masked.length <= 120 ? masked : null;
}

const SLACK_CHANNEL = /^#[a-z0-9_-]{1,80}$/;

/** A Slack channel's name when it is one, else "Slack": the name is a person's own text. */
export const slackLabel = (channel: string | null): string =>
  channel !== null && SLACK_CHANNEL.test(channel) ? channel : 'Slack';

/** A delivery to make: its row without the outcome, and when to send it. */
export type PlannedDelivery = Destination &
  Pick<
    NewDelivery,
    'site_id' | 'account_id' | 'incident_id' | 'message_kind' | 'level' | 'idempotency_key'
  > & { send_at: string };

/** How each level is told. */
export const LEVEL_DELIVERY: Readonly<Record<Level, 'at_once' | 'weekly_digest' | 'not_sent'>> = {
  urgent: 'at_once',
  worth_knowing: 'weekly_digest',
  for_the_record: 'not_sent',
};

/** Friday 09:00, on the account's clock. */
export const DIGEST_SCHEDULE = { iso_weekday: 5, hour_local: 9 } as const;

/** The first Friday 09:00 in the account's zone strictly after `now`. */
export const nextDigestAt = (now: string, zone: string): string =>
  nextWeekly(DIGEST_SCHEDULE, now, zone);

const destinationKey = (d: Destination) => `${d.channel}:${d.destination_hash}`;

/** Each channel and hash once, in the order given, with the first label given for it. */
function distinct(destinations: readonly Destination[]): Destination[] {
  const byKey = new Map<string, Destination>();
  for (const d of destinations) {
    const { channel, destination_hash, destination_label } = d;
    const key = destinationKey(d);
    if (!byKey.has(key)) byKey.set(key, { channel, destination_hash, destination_label });
  }
  return [...byKey.values()];
}

/**
 * One message to one destination. Its key is the same each time it is planned: an incident's message
 * by its kind and incident, a digest or a test by its site and the time it is due.
 */
function plan(
  message: Omit<PlannedDelivery, keyof Destination | 'idempotency_key'>,
  to: Destination,
): PlannedDelivery {
  const { message_kind, incident_id, site_id, send_at } = message;
  const about = incident_id ?? `${site_id}:${send_at}`;
  return { ...message, ...to, idempotency_key: `${message_kind}:${about}:${destinationKey(to)}` };
}

/**
 * The messages a sighting sends at once: one to each destination set for the site when an urgent
 * incident opens. None for an incident still open, an accepted cause, one waiting for its confirm
 * read, or another level. There are no quiet hours.
 */
export function planOpened(
  answer: SightingAnswer,
  accountId: string,
  destinations: readonly Destination[],
  now: string,
): PlannedDelivery[] {
  if (answer.step !== 'open' || LEVEL_DELIVERY[answer.incident.level] !== 'at_once') return [];
  const { id, site_id, level } = answer.incident;
  const message = {
    site_id,
    account_id: accountId,
    incident_id: id,
    message_kind: 'opened',
    level,
    send_at: now,
  } as const;
  return distinct(destinations).map((d) => plan(message, d));
}

/**
 * A site's next weekly digest, one message to each destination. Its rows name the site and no
 * incident. None when `levels`, the levels of what the week holds, has nothing worth knowing.
 */
export function planDigest(
  levels: readonly Level[],
  { siteId, accountId }: { siteId: string; accountId: string },
  destinations: readonly Destination[],
  now: string,
  zone: string,
): PlannedDelivery[] {
  if (!levels.some((l) => LEVEL_DELIVERY[l] === 'weekly_digest')) return [];
  const message = {
    site_id: siteId,
    account_id: accountId,
    incident_id: null,
    message_kind: 'digest',
    level: 'worth_knowing',
    send_at: nextDigestAt(now, zone),
  } as const;
  return distinct(destinations).map((d) => plan(message, d));
}

/**
 * The recovery messages of an incident that ended: one to each destination with a `sent` row for it,
 * whatever the site's channels are now, less any already sent its recovery. None when nobody was
 * told, and none for an incident still open, closed as intended, whose cause has not ended, or
 * superseded by another.
 */
export function planRecovered(
  incident: Incident,
  accountId: string,
  deliveries: readonly NewDelivery[],
  now: string,
): PlannedDelivery[] {
  if (incident.close_reason !== 'recovered') return [];
  const sent = deliveries.filter((d) => d.incident_id === incident.id && d.status === 'sent');
  const done = new Set(
    sent.filter((d) => d.message_kind === 'recovered').map((d) => destinationKey(d)),
  );
  const message = {
    site_id: incident.site_id,
    account_id: accountId,
    incident_id: incident.id,
    message_kind: 'recovered',
    level: incident.level,
    send_at: now,
  } as const;
  return distinct(sent)
    .filter((d) => !done.has(destinationKey(d)))
    .map((d) => plan(message, d));
}

/** A test alert to one destination of a site. Nothing happened, so its level is for the record. */
export function planTest(
  { siteId, accountId }: { siteId: string; accountId: string },
  to: Destination,
  now: string,
): PlannedDelivery {
  const { channel, destination_hash, destination_label } = to;
  return plan(
    {
      site_id: siteId,
      account_id: accountId,
      incident_id: null,
      message_kind: 'test',
      level: 'for_the_record',
      send_at: now,
    },
    { channel, destination_hash, destination_label },
  );
}

/** What a try answered; a column left out is stored as null, and `attempts` as 1. */
type Tried = Partial<Pick<NewDelivery, 'attempts' | 'http_status' | 'provider_message_id'>>;

export type Outcome =
  /** Stored before its first try. */
  | { status: 'pending' }
  | ({ status: 'sent' } & Tried)
  | ({ status: 'failed'; reason: string } & Tried &
      Partial<Pick<NewDelivery, 'error_code' | 'next_retry_at'>>)
  /** Not tried, and why. */
  | { status: 'suppressed'; reason: string };

/**
 * The row to insert for a planned delivery whose outcome was known at `at`. Throws on a row the
 * table's constraints refuse.
 */
export function deliveryRow(
  { send_at: _due, ...row }: PlannedDelivery,
  outcome: Outcome,
  at: string,
): NewDelivery {
  return NewDeliverySchema.parse({
    ...row,
    reason: null,
    attempts: outcome.status === 'sent' || outcome.status === 'failed' ? 1 : 0,
    http_status: null,
    provider_message_id: null,
    error_code: null,
    next_retry_at: null,
    ...outcome,
    created_at: at,
    sent_at: outcome.status === 'sent' ? at : null,
    updated_at: at,
  });
}

/** An email's row after its bounce, heard of at `at`. It then counts as nobody told. */
export function bounced<T extends NewDelivery>(row: T, at: string): T {
  if (row.channel !== 'email') throw new RangeError('only an email bounces');
  return { ...row, status: 'failed', reason: 'bounced', sent_at: null, updated_at: at };
}
