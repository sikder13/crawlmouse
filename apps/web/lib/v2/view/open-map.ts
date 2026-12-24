/**
 * The "Open link map" control a site's row and page carry (issue #526): it opens the map of the
 * site's latest result, and a site with no result says why it has none.
 */
import { LINK_MAP_COPY } from '../copy/link-map';
import { action, type ActionView } from './account-actions';
import { auditHrefs } from './audit-hrefs';

/** A row's control: the link to the map, or the reason there is no map to open. */
export type RowMapView = { open: ActionView; why: null } | { open: null; why: string };

/** Opens a check's link map; `host` names the site for a screen reader where rows repeat the label. */
export function openMapAction(checkId: string, host: string | null = null): ActionView {
  return {
    ...action(
      'openAudit',
      LINK_MAP_COPY.open,
      { checkId },
      { context: host === null ? null : `for ${host}` },
    ),
    href: auditHrefs(checkId).map.hubs,
  };
}

export const rowMap = (latest: { id: string } | null | undefined, host: string): RowMapView =>
  latest
    ? { open: openMapAction(latest.id, host), why: null }
    : { open: null, why: LINK_MAP_COPY.noResult };
