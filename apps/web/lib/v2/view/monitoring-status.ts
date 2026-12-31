/**
 * The monitoring status of each watched site as data (issue #696): the Timeline's one sentence for
 * today (`timelineStatus`), for the dashboard and the site page. Pure, as that is.
 */
import type { Tier } from '../../entitlement-v2';
import type { SiteToday } from '../account/timeline-read';
import { MONITORING_STATUS_COPY } from '../copy/monitoring-status';
import { TIMELINE_COPY } from '../copy/timeline';
import type { StatusLineView } from './status-line';
import { timelineStatus } from './timeline';
import { incidentShown, manualLooks, TIMELINE_PATH, type ManualLookSeen } from './timeline-screen';

export interface MonitoringStatusView {
  siteId: string;
  host: string;
  line: StatusLineView;
  /** The site's open incidents; none known where today's read failed. */
  openIncidents: number;
  /**
   * The site's recent manual looks, where the way on is "Check now" (`ManualLookButton` finds its own
   * in them); null where it is the line's link.
   */
  checkNow: ManualLookSeen[] | null;
}

/** The sites the daily watch looks at: a staging copy and a paused site are not looked at. */
export const watchedSites = <S extends { staging_of_site_id: string | null; paused: boolean }>(
  sites: readonly S[],
): S[] => sites.filter((s) => s.staging_of_site_id === null && !s.paused);

/** Each site's line, in the order given; `read` is null when it failed. None on Free. */
export function monitoringStatus(
  sites: readonly { id: string; host: string }[],
  read: ReadonlyMap<string, SiteToday> | null,
  { plan, zone, now }: { plan: Tier; zone: string; now: string },
): MonitoringStatusView[] {
  if (plan === 'free') return [];
  return sites.flatMap(({ id, host }): MonitoringStatusView[] => {
    const timeline = `${TIMELINE_PATH}?site=${encodeURIComponent(id)}`;
    const today = read?.get(id);
    if (!today) {
      const line: StatusLineView = {
        state: 'unchecked',
        sentence: MONITORING_STATUS_COPY.unread,
        action: { label: TIMELINE_COPY.status.openTimeline, href: timeline },
      };
      return [{ siteId: id, host, line, openIncidents: 0, checkNow: null }];
    }
    const { events, looks, incidents } = today;
    const line = timelineStatus(
      { events, looks, deliveries: [], plan, zone, now },
      incidents.length,
      {
        timeline,
        incident: incidentShown(incidents, events)?.href ?? timeline,
        checkNow: timeline,
      },
    );
    if (line === null) return [];
    const checkNow = line.state === 'unchecked' ? manualLooks(looks, now) : null;
    return [{ siteId: id, host, line, openIncidents: incidents.length, checkNow }];
  });
}
