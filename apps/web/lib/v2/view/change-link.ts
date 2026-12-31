/**
 * The link to one change: the Timeline of its site, at the row of its day, where V2_MONITORING_UI is on
 * for the reader; the Changes log where it is not.
 */
import { monitoringUiOn } from '../sprint-switch';
import { TIMELINE_PATH } from './account-actions';

/** The anchor of the row that holds the change the address names. */
export const changeAnchor = (changeId: string) => `change-${changeId}`;

/** The Timeline, of the site and at the change where they are given. */
export function timelineHref(site: string | undefined, change: string | undefined): string {
  const query = new URLSearchParams({ ...(site && { site }), ...(change && { change }) });
  const anchor = change ? `#${encodeURIComponent(changeAnchor(change))}` : '';
  return `${TIMELINE_PATH}${query.size > 0 ? `?${query}` : ''}${anchor}`;
}

export const changeHref = (userId: string | null, change: { id: string; site_id: string }) =>
  monitoringUiOn(userId)
    ? timelineHref(change.site_id, change.id)
    : `/changes?site=${change.site_id}&change=${change.id}`;

/** The changes of a site: its Timeline, or the Changes log of it, by the same switch. */
export const siteChangesHref = (userId: string | null, siteId: string) =>
  monitoringUiOn(userId)
    ? timelineHref(siteId, undefined)
    : `/changes?site=${encodeURIComponent(siteId)}`;
