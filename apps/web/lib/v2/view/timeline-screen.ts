/**
 * The Timeline screen as data (issue #696): the frame, the site shown, the open incident that comes
 * first, and the timeline's own view (`timelineView`). Pure, as that is.
 */
import type { Tier } from '../../entitlement-v2';
import type { OpenIncident, TimelineSite } from '../account/timeline-read';
import { TIMELINE_COPY as COPY } from '../copy/timeline';
import { dayDate } from '../format';
import { FivePartsSchema } from '../monitor/five-parts';
import { TIMELINE_PATH, type RailLabel } from './account-actions';
import { viewerShell, type FrameViewer, type ShellView } from './account-shell';
import { changeAnchor } from './change-link';
import type { HeadlineAction } from './dashboard-pro';
import { freePlanActions, type FreePlanReader } from './free-plan';
import {
  timelineView,
  type TimelineEvent,
  type TimelineInput,
  type TimelineLook,
  type TimelineView,
} from './timeline';

export { TIMELINE_PATH };

export interface TimelineScreenView {
  shell: ShellView;
  /** The account's sites and the one shown; null for an account with none. */
  site: { id: string; host: string; options: { value: string; label: string }[] } | null;
  /** The open incident to read first: what changed, and its page. */
  incident: { text: string; href: string } | null;
  /** Null for an account with no site. */
  view: TimelineView | null;
  /** On Free, the ways to a plan that keeps a history; none on a paid plan. */
  planActions: HeadlineAction[];
  /** The site's manual looks of the last 24 hours, for "Check now" to find its own in. */
  manualLooks: ManualLookSeen[];
  /** The day of the change the address names, and the anchor its row carries; null when it names none. */
  opened: { day: string; anchor: string } | null;
}

/** A manual look as the page last read it. */
export interface ManualLookSeen {
  id: string;
  /** `reading` until the look has ended; one the site refused reads as `failed`. */
  state: 'reading' | 'changed' | 'unchanged' | 'failed';
}

const DAY_MS = 86_400_000;

/**
 * A look is stored as failed, ended the moment it started, and written again when it ends
 * (`openManual` and `settle` in ../monitor/look-store.ts).
 */
const seen = (l: TimelineLook): ManualLookSeen['state'] => {
  if (l.outcome === 'changed' || l.outcome === 'unchanged') return l.outcome;
  return l.finished_at === null || l.finished_at === l.started_at ? 'reading' : 'failed';
};

export const manualLooks = (looks: readonly TimelineLook[], now: string): ManualLookSeen[] =>
  looks
    .filter((l) => l.kind === 'manual_look' && Date.parse(l.started_at) > Date.parse(now) - DAY_MS)
    .map((l) => ({ id: l.id, state: seen(l) }));

type Reader = FrameViewer & FreePlanReader & { tier: Tier; limits: { sites: number } };

const RANK: Record<OpenIncident['level'], number> = {
  urgent: 2,
  worth_knowing: 1,
  for_the_record: 0,
};

/** The open incident worth the most, the newest of those: in its own words, else its change's. */
export function incidentShown(
  incidents: readonly OpenIncident[],
  events: readonly TimelineEvent[],
): TimelineScreenView['incident'] {
  const [first] = [...incidents].sort(
    (a, b) => RANK[b.level] - RANK[a.level] || Date.parse(b.opened_at) - Date.parse(a.opened_at),
  );
  if (!first) return null;
  const parts = FivePartsSchema.safeParse(first.five_part);
  return {
    text: parts.success
      ? parts.data.what_changed
      : (events.find((e) => e.incident_id === first.id)?.summary ?? COPY.incidentOpen),
    href: `/alerts/${encodeURIComponent(first.id)}`,
  };
}

/** The frame of a page that reads the account's sites and none of its other records. */
export const sitesFrame = (
  viewer: FrameViewer & { limits: { sites: number } },
  sites: readonly TimelineSite[],
  current: RailLabel,
) =>
  viewerShell(viewer, {
    current,
    hosts: sites.filter((s) => !s.staging).map((s) => s.host),
    siteLimit: viewer.limits.sites,
  });

export const noSiteTimeline = (viewer: Reader): TimelineScreenView => ({
  shell: sitesFrame(viewer, [], 'Changes'),
  site: null,
  incident: null,
  view: null,
  planActions: [],
  manualLooks: [],
  opened: null,
});

export function timelineScreenView(
  viewer: Reader,
  read: {
    sites: readonly TimelineSite[];
    site: TimelineSite;
    input: TimelineInput;
    incidents: readonly OpenIncident[];
  },
  change?: string,
): TimelineScreenView {
  const { sites, site, input, incidents } = read;
  const named = input.events.find((e) => e.id === change);
  return {
    shell: sitesFrame(viewer, sites, 'Changes'),
    site: {
      id: site.id,
      host: site.host,
      options: sites.map((s) => ({ value: s.id, label: s.host })),
    },
    // Free is not watched, and shows no history.
    incident: input.plan === 'free' ? null : incidentShown(incidents, input.events),
    view: timelineView(input),
    planActions: input.plan === 'free' ? freePlanActions(viewer) : [],
    manualLooks: manualLooks(input.looks, input.now),
    opened: named
      ? { day: dayDate(named.detected_at, input.zone), anchor: changeAnchor(named.id) }
      : null,
  };
}
