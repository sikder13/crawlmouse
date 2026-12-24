/**
 * A site's monitoring status (issue #525): its last successful check, its last attempt, its next
 * scheduled check, its last alert and the pages the last check covered. One reading for the site
 * page and every dashboard, so they cannot disagree. What no record holds is null here and drawn as
 * "Not known".
 */
import { instant, type Check, type Site } from '@crawlmouse/types/v2';
import type { LastAlerts } from '../account/last-alerts';
import { MONITORING_COPY as COPY } from '../copy/monitoring';
import { dayDate, hourMinuteZoned } from '../format';
import { capitalise } from '../words';
import { resultChecks, type AccountView } from './account';
import { action } from './account-actions';
import { zoneOf } from './checks';

type Pill = { state: 'ok' | 'warn' | 'bad' | 'unverified' | 'neutral'; label: string };

export interface MonitoringCell {
  /** Null when no record holds it. */
  value: string | null;
  note: string | null;
}

export interface MonitoringView {
  key: string;
  host: string;
  href: string;
  success: MonitoringCell;
  attempt: MonitoringCell & { pill: Pill | null };
  next: MonitoringCell;
  /** `none`: the site has had no alert. A null `value` without it: whether it had one is not known. */
  alert: MonitoringCell & { none: boolean; pills: Pill[] };
  pages: MonitoringCell;
}

const ENDED: Partial<Record<Check['status'], Pill>> = {
  finished: { state: 'ok', label: COPY.outcome.finished },
  partial: { state: 'warn', label: COPY.outcome.partial },
  failed: { state: 'bad', label: COPY.outcome.failed },
};

const ALERT_STATE = { sent: 'ok', retrying: 'warn', failed: 'bad' } as const;

function nextOf(v: AccountView, site: Site, nextLine: string | null): string | null {
  if (site.paused) return COPY.paused;
  if (!site.schedule) return COPY.notScheduled;
  if (site.schedule.cadence === 'on_deploy') return COPY.onDeploy;
  if (nextLine) return capitalise(nextLine);
  // Free's scheduler runs the first site alone; any other site there waits, unscheduled (Q4).
  const primary = v.d.sites
    .filter((s) => s.staging_of_site_id === null)
    .sort((a, b) => instant(a.created_at) - instant(b.created_at) || a.id.localeCompare(b.id))[0];
  if (v.gates.schedule === 'monthly_first_site_only' && site.id !== primary?.id)
    return COPY.notScheduled;
  return null;
}

/**
 * `nextLine` is `nextCheckLine`'s answer for the site; `alerts` is what `readLastAlerts` read, left
 * out by a preview with no alert to show.
 */
export function monitoringOf(
  v: AccountView,
  site: Site,
  nextLine: string | null,
  alerts: LastAlerts | undefined,
): MonitoringView {
  const zone = zoneOf(v);
  const when = (ts: string) => `${dayDate(ts, zone)} ${hourMinuteZoned(ts, zone)}`;
  const result = resultChecks(v, site.id).at(-1) ?? null;
  const ended =
    v.d.checks
      .filter((c) => c.site_id === site.id)
      .sort((a, b) => instant(a.finished_at!) - instant(b.finished_at!))
      .at(-1) ?? null;
  const flight = v.inFlight.filter((f) => f.siteId === site.id).at(-1) ?? null;
  const alert = alerts?.get(site.id);
  const pages = result?.coverage?.pages_crawled ?? null;

  return {
    key: site.id,
    host: site.host,
    href: action('sitePage', site.host, { id: site.id }).href,
    success: {
      value: result ? when(result.finished_at!) : null,
      note: result?.status === 'partial' ? COPY.partial : null,
    },
    attempt: flight
      ? {
          value: when(flight.queuedAt),
          note: null,
          pill: { state: 'neutral', label: COPY.outcome[flight.status] },
        }
      : {
          value: ended ? when(ended.finished_at!) : null,
          note: null,
          pill: (ended && ENDED[ended.status]) ?? null,
        },
    next: { value: nextOf(v, site, nextLine), note: null },
    alert: {
      value: alert ? when(alert.at) : null,
      none: alert === null,
      pills: (alert?.channels ?? []).map((c) => ({
        state:
          c.channel === 'email' && c.outcome === 'sent' ? 'unverified' : ALERT_STATE[c.outcome],
        label: COPY.channel[c.channel][c.outcome],
      })),
      note: alert?.channels.some((c) => c.channel === 'email' && c.outcome === 'sent')
        ? COPY.emailArrival
        : null,
    },
    pages: {
      value: pages === null ? null : COPY.pageCount(pages),
      note: pages !== null && ended?.status === 'failed' ? COPY.fromSuccessful : null,
    },
  };
}
