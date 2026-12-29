/**
 * Who is told, when, and how it is stored (S-645). Pure: it plans deliveries and shapes their rows,
 * and sends and stores nothing. Called by nothing yet.
 *
 * | What           | When                                          | Row                             |
 * | -------------- | --------------------------------------------- | ------------------------------- |
 * | Urgent         | at once, to every channel set for the site    | `opened`                        |
 * | Worth knowing  | the weekly digest, Friday 09:00 account time  | `digest`, `incident_id` null    |
 * | For the record | not sent; shown on the Timeline               | none                            |
 * | Recovered      | at once, to everyone told about the incident  | `recovered`                     |
 * | A test alert   | at once                                       | `test`, `incident_id` null      |
 */
import { nextWeekly } from '../format';
import type { Delivery, DeliveryChannel } from '../record/read-deliveries';
import type { Incident, Level, SightingAnswer } from './incidents';

/** One place a message goes: a channel, and the destination as its delivery row stores it. */
export interface Destination {
  channel: DeliveryChannel;
  destination: string;
}

/** A delivery to make: its row without the outcome, and when to send it. */
export type PlannedDelivery = Pick<
  Delivery,
  'site_id' | 'incident_id' | 'kind' | 'channel' | 'destination'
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

/** Each destination once, in the order given. */
function distinct(destinations: readonly Destination[]): Destination[] {
  const byKey = new Map(
    destinations.map(({ channel, destination }) => [
      JSON.stringify([channel, destination]),
      { channel, destination },
    ]),
  );
  return [...byKey.values()];
}

/**
 * The messages a sighting sends at once: one to each destination set for the site when an urgent
 * incident opens. None for an incident still open, an accepted cause, one waiting for its confirm
 * read, or another level. There are no quiet hours.
 */
export function planOpened(
  answer: SightingAnswer,
  destinations: readonly Destination[],
  now: string,
): PlannedDelivery[] {
  if (answer.step !== 'open' || LEVEL_DELIVERY[answer.incident.level] !== 'at_once') return [];
  const { id, site_id } = answer.incident;
  return distinct(destinations).map((d) => ({
    ...d,
    site_id,
    incident_id: id,
    kind: 'opened',
    send_at: now,
  }));
}

/**
 * The account's next weekly digest, one message to each destination. It covers the account's sites,
 * so it names no site and no incident. None when `levels`, the levels of what the week holds, has
 * nothing worth knowing.
 */
export function planDigest(
  levels: readonly Level[],
  destinations: readonly Destination[],
  now: string,
  zone: string,
): PlannedDelivery[] {
  if (!levels.some((l) => LEVEL_DELIVERY[l] === 'weekly_digest')) return [];
  const send_at = nextDigestAt(now, zone);
  return distinct(destinations).map((d) => ({
    ...d,
    site_id: null,
    incident_id: null,
    kind: 'digest',
    send_at,
  }));
}

/**
 * The recovery messages of an incident that ended: one to each destination with a `sent` row for it,
 * whatever the site's channels are now, less any already sent its recovery. None when nobody was
 * told, and none for an incident still open or closed as intended, whose cause has not ended.
 */
export function planRecovered(
  incident: Incident,
  deliveries: readonly Delivery[],
  now: string,
): PlannedDelivery[] {
  if (incident.close_reason !== 'recovered') return [];
  const sent = deliveries.filter((d) => d.incident_id === incident.id && d.status === 'sent');
  const done = sent.filter((d) => d.kind === 'recovered');
  return distinct(sent)
    .filter((d) => !done.some((x) => x.channel === d.channel && x.destination === d.destination))
    .map((d) => ({
      ...d,
      site_id: incident.site_id,
      incident_id: incident.id,
      kind: 'recovered',
      send_at: now,
    }));
}

/** A test alert to one destination of a site. */
export function planTest(siteId: string, to: Destination, now: string): PlannedDelivery {
  return {
    channel: to.channel,
    destination: to.destination,
    site_id: siteId,
    incident_id: null,
    kind: 'test',
    send_at: now,
  };
}

export type Outcome = { status: 'sent' } | { status: 'failed'; reason: string };

/** The row to store for a planned delivery once it was tried at `at`. */
export function deliveryRow(planned: PlannedDelivery, outcome: Outcome, at: string): Delivery {
  const { site_id, incident_id, kind, channel, destination } = planned;
  return {
    site_id,
    incident_id,
    kind,
    channel,
    destination,
    status: outcome.status,
    reason: outcome.status === 'failed' ? outcome.reason : null,
    at,
  };
}

/** An email's row after its bounce: `failed`, `bounced`. It then counts as nobody told. */
export function bounced(row: Delivery): Delivery {
  if (row.channel !== 'email') throw new RangeError('only an email bounces');
  return { ...row, status: 'failed', reason: 'bounced' };
}
