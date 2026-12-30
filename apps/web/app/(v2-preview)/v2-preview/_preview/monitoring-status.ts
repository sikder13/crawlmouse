/**
 * The monitoring status previews (issue #696), on the Pro dashboard's and the site page's own preview
 * account. The records are made up here, in the shapes `readToday` answers, and go through the pages'
 * own view model. No live page reads this file.
 */
import type { SiteToday } from '../../../../lib/v2/account/timeline-read';
import { fixture } from '../../../../lib/v2/fixtures';
import {
  monitoringStatus,
  watchedSites,
  type MonitoringStatusView,
} from '../../../../lib/v2/view/monitoring-status';
import type { TimelineLook } from '../../../../lib/v2/view/timeline';
import { SITE_OF } from './accounts';

export type StatusState = 'incident' | 'unchecked' | 'unchanged' | 'unread';

/** The bad site's Friday, as its other previews have it, in its account's zone. */
const NOW = '2026-10-30T20:00:00.000Z';
const ZONE = 'America/New_York';
const MORNING = '2026-10-30T10:04:00.000Z';

const LOOK: TimelineLook = {
  id: '00000000-0000-4000-8000-000000000500',
  kind: 'daily_look',
  started_at: MORNING,
  finished_at: MORNING,
  outcome: 'unchanged',
  read_count: 1,
  failed_count: 0,
  crawler_access: null,
};

const TODAY: Record<Exclude<StatusState, 'unread'>, SiteToday> = {
  incident: {
    events: [],
    looks: [LOOK],
    incidents: [
      {
        id: '00000000-0000-4000-8000-000000000800',
        level: 'urgent',
        opened_at: MORNING,
        five_part: null,
      },
    ],
  },
  unchecked: { events: [], looks: [], incidents: [] },
  unchanged: { events: [], looks: [LOOK], incidents: [] },
};

const sites = () => watchedSites(fixture('bad-site').sites);

const statuses = (of: (siteId: string, index: number) => StatusState): MonitoringStatusView[] => {
  const all = sites();
  const read = new Map<string, SiteToday>();
  all.forEach((s, i) => {
    const state = of(s.id, i);
    if (state !== 'unread') read.set(s.id, TODAY[state]);
  });
  return monitoringStatus(all, read, { plan: 'pro', zone: ZONE, now: NOW });
};

/** The dashboard's sites, the states in turn. */
export const dashboardStatusPreview = (): MonitoringStatusView[] => {
  const turn: readonly StatusState[] = ['incident', 'unchecked', 'unchanged', 'unread'];
  return statuses((_id, i) => turn[i % turn.length]!);
};

/** The site page's site in one state. */
export const siteStatusPreview = (state: StatusState): MonitoringStatusView =>
  statuses(() => state).find((s) => s.siteId === SITE_OF.home)!;
