/** The watched pages section as data (issue #696). Pure. */
import type { Tier } from '../../entitlement-v2';
import type { TimelineSite } from '../account/timeline-read';
import type { WatchedPageRow } from '../account/watched-pages';
import { WATCHED_PAGES_COPY as COPY } from '../copy/watched-pages';
import { dayDate, hourMinuteZoned } from '../format';
import { viewerShell, type FrameViewer, type ShellView } from './account-shell';
import { TIMELINE_PATH } from './timeline-screen';

export const WATCHED_PAGES_PATH = `${TIMELINE_PATH}/watched-pages`;

export const watchedPagesHref = (siteId: string) =>
  `${WATCHED_PAGES_PATH}?site=${encodeURIComponent(siteId)}`;

export interface WatchedPageView {
  id: string;
  path: string;
  label: string | null;
  state: { pill: 'ok' | 'warn' | 'bad' | 'unverified'; text: string; crawlers: string | null };
  /** For a page whose address has never answered, that it may be mistyped. */
  warning: string | null;
  checked: string;
  changed: string;
}

export interface WatchedPagesView {
  shell: ShellView;
  site: { id: string; host: string };
  timelineHref: string;
  /** What watching does or, on Free, that the plan does not do it. */
  lead: string;
  pages: WatchedPageView[];
  max: number;
  /** The owner, on a plan that watches pages. */
  canAdd: boolean;
  /** The owner, on any plan. */
  canRemove: boolean;
  /** For a seat that may only read, that the owner makes the changes. */
  note: string | null;
}

/** The status the page answered and how many crawlers it let in; a page never read says so. */
export function pageState({
  last_state: state,
  last_checked_at,
}: Pick<WatchedPageRow, 'last_state' | 'last_checked_at'>): WatchedPageView['state'] {
  if (state === null || last_checked_at === null) {
    return { pill: 'unverified', text: COPY.notChecked, crawlers: null };
  }
  const seen = Object.values(state.crawlers);
  const allowed = seen.filter((c) => c === 'allowed').length;
  const broken = state.status !== null && state.status >= 400;
  return {
    pill: broken ? 'bad' : allowed < seen.length ? 'warn' : 'ok',
    text: state.status === null ? COPY.noAnswerCode : COPY.answered(state.status),
    crawlers: seen.length > 0 ? COPY.crawlers(allowed, seen.length) : null,
  };
}

export function watchedPagesView(
  viewer: FrameViewer & {
    tier: Tier;
    limits: { sites: number };
    account: { timezone: string };
  },
  read: {
    sites: readonly TimelineSite[];
    site: TimelineSite;
    pages: readonly WatchedPageRow[];
    /** `neverAnswered` of the pages (../account/watched-pages.ts). */
    never: ReadonlySet<string>;
  },
  max: number,
): WatchedPagesView {
  const zone = viewer.account.timezone;
  const at = (ts: string) => `${dayDate(ts, zone)}, ${hourMinuteZoned(ts, zone)}`;
  const owner = viewer.seat.role === 'owner';
  const free = viewer.tier === 'free';
  return {
    shell: viewerShell(viewer, {
      current: 'Changes',
      hosts: read.sites.filter((s) => !s.staging).map((s) => s.host),
      siteLimit: viewer.limits.sites,
    }),
    site: { id: read.site.id, host: read.site.host },
    timelineHref: `${TIMELINE_PATH}?site=${encodeURIComponent(read.site.id)}`,
    pages: read.pages.map((p) => ({
      id: p.id,
      path: p.path,
      label: p.label,
      state: pageState(p),
      warning:
        read.never.has(p.id) && p.last_state?.status
          ? COPY.checkAddress(p.last_state.status)
          : null,
      checked: p.last_checked_at === null ? COPY.notChecked : at(p.last_checked_at),
      changed:
        p.last_changed_at !== null
          ? at(p.last_changed_at)
          : p.last_checked_at === null
            ? COPY.notChecked
            : COPY.noChange,
    })),
    max,
    canAdd: owner && !free,
    canRemove: owner,
    lead: free ? COPY.free : COPY.lead,
    note: owner ? null : COPY.readOnly,
  };
}
