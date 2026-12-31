/**
 * The example alert as an incident's message has it, for Product and Home: the five parts, and the
 * time it is sent, both from the example's own robots.txt change. The change's record holds the time
 * the weekly check found it; an hourly read finds it sooner, so the time is worked out from
 * `changed_at`.
 */
import type { Change } from '@crawlmouse/types/v2';
import { PRODUCT_COPY } from '../copy/product';
import type { ViewDataset } from '../fixtures';
import { dayDate, weekdayTimeZoned } from '../format';
import { CONFIRM_READ_DELAY_MS } from '../monitor/confirm-read';
import { FIVE_PARTS, FIVE_PARTS_COPY } from '../monitor/five-parts';
import { ROBOTS_READ_MINUTE } from '../watch-limits';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

export interface AlertPart {
  label: string;
  text: string;
}

/** When a robots.txt change is told of: the first hourly read after it, then the confirming read. */
export function robotsAlertAt(changedAt: string): string {
  const changed = Date.parse(changedAt);
  const hour = Math.floor(changed / HOUR_MS) * HOUR_MS;
  const thisHour = hour + ROBOTS_READ_MINUTE * MINUTE_MS;
  const read = thisHour > changed ? thisHour : thisHour + HOUR_MS;
  return new Date(read + CONFIRM_READ_DELAY_MS).toISOString();
}

/** The example site's robots.txt change that blocked a crawler, which the alert tells of. */
export function exampleRobotsChange(d: Pick<ViewDataset, 'changes'>, siteId: string): Change {
  const robots = d.changes.find(
    (c) => c.site_id === siteId && c.where === 'robots.txt' && c.severity === 'bad',
  );
  if (!robots) throw new Error('The example keeps no robots.txt change');
  return robots;
}

/** What the example's change keeps, and the alert is made from. */
function kept(robots: Change) {
  const { ua, cause } = robots;
  const added = cause?.diff?.added;
  const rule = added?.find((l) => l.startsWith('Disallow:'));
  if (!ua || !cause?.changed_at || !added || !rule)
    throw new Error('The example keeps no robots.txt change an alert can be made from');
  return { ua, changedAt: cause.changed_at, added, rule };
}

/** "Thu 20:39 EDT": when the example's alert is sent. */
export const exampleAlertTime = (robots: Change, zone: string): string =>
  weekdayTimeZoned(robotsAlertAt(kept(robots).changedAt), zone);

/** The five parts, in order, under the labels a message gives them. */
export function exampleAlertParts(robots: Change, host: string, zone: string): AlertPart[] {
  const { ua, changedAt, added, rule } = kept(robots);
  const parts = PRODUCT_COPY.watch.parts({
    host,
    ua,
    changed: dayDate(changedAt, zone),
    lines: added.length,
    rule,
    pages: robots.pages_affected,
  });
  return FIVE_PARTS.map((key) => ({ label: FIVE_PARTS_COPY.labels[key], text: parts[key] }));
}
