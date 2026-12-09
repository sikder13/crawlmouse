/**
 * The Pro dashboard (d1/research/v2-dashboard-pro.html, owner-approved): paid Pro, a Pro trial and
 * a Pro account with a payment due. Built apart from the Free dashboard (dashboard.ts, D1's), from
 * the shared read-only helpers, so the two never edit one file.
 */
import { instant, type Site } from '@crawlmouse/types/v2';
import { PRO_DASHBOARD_COPY as COPY } from '../copy/dashboard-pro';
import { dayDate, hourMinute, nextWeekly } from '../format';
import {
  primarySites,
  resultChecks,
  viewAt,
  type AccountDataset,
  type AccountView,
  type Viewer,
} from './account';
import { aiOf, seoOf, zoneOf, type GradeCell } from './checks';
import type { NextChecks } from './site';

/** An invitation link works for this long (the design's seat frame: "works for 7 days"). */
const INVITE_DAYS = 7;
const DAY_MS = 86_400_000;

export interface PlanUseRow {
  key: 'sites' | 'seats' | 'rechecks' | 'renders';
  label: string;
  value: string;
  note: string | null;
}

export interface ProSiteRow {
  key: string;
  host: string;
  schedule: string;
  seo: GradeCell | null;
  ai: GradeCell | null;
  next: string | null;
}

export interface ProDashboardView {
  planUse: PlanUseRow[];
  sites: { line: string | null; rows: ProSiteRow[] };
}

/** The seats that count against the limit: joined, or invited with a link that still works. */
function seatsInUse(v: AccountView): number {
  const now = instant(v.now);
  return v.d.seats.filter(
    (s) =>
      s.account_id === v.account.id &&
      (s.accepted_at !== null || instant(s.invited_at) + INVITE_DAYS * DAY_MS > now),
  ).length;
}

function planUse(v: AccountView): PlanUseRow[] {
  const slots = primarySites(v).length;
  const limit = v.account.limits.sites;
  return [
    {
      key: 'sites',
      label: COPY.plan.sites,
      value: COPY.plan.of(slots, limit),
      note: slots >= limit ? COPY.plan.allInUse : COPY.plan.stagingFree,
    },
    {
      key: 'seats',
      label: COPY.plan.seats,
      value: COPY.plan.of(seatsInUse(v), v.account.limits.seats),
      note: COPY.plan.invitedCounts,
    },
    {
      key: 'rechecks',
      label: COPY.plan.rechecks,
      value: COPY.plan.recheckRate(v.gates.manualChecksPerSiteDay),
      note: COPY.plan.recheckNote,
    },
    {
      key: 'renders',
      label: COPY.plan.renders,
      value: COPY.plan.rendersRate(v.account.limits.full_renders_per_month),
      note: null,
    },
  ];
}

function scheduleLine(s: Site): string {
  if (s.paused) return COPY.sites.paused;
  const sch = s.schedule;
  if (!sch) return COPY.sites.notScheduled;
  if (sch.cadence === 'on_deploy') return COPY.sites.onDeploy;
  return sch.cadence === 'monthly'
    ? COPY.sites.monthly(sch.iso_weekday!, sch.hour_local!)
    : COPY.sites.weekly(sch.iso_weekday!, sch.hour_local!);
}

/** When the site's next check runs: the scheduler's column on a live page, else its saved schedule. */
function nextAt(v: AccountView, s: Site, next: NextChecks | undefined): string | null {
  if (s.paused) return null;
  if (next !== undefined) return next.get(s.id) ?? null;
  const sch = s.schedule;
  if (!sch || sch.cadence !== 'weekly') return null;
  return nextWeekly(
    { iso_weekday: sch.iso_weekday!, hour_local: sch.hour_local! },
    v.now,
    zoneOf(v),
  );
}

function nextCell(v: AccountView, s: Site, next: NextChecks | undefined): string | null {
  if (s.schedule?.cadence === 'on_deploy' && !s.paused) return COPY.sites.nextDeploy;
  const at = nextAt(v, s, next);
  return at ? COPY.sites.nextAt(dayDate(at, zoneOf(v)), hourMinute(at, zoneOf(v))) : null;
}

/** "Checked Fri 30 Oct · next Fri 6 Nov", or "Next checks Fri 30 Oct" before the first weekly run. */
function sitesLine(v: AccountView, next: NextChecks | undefined): string | null {
  const zone = zoneOf(v);
  const timed = primarySites(v).filter((s) => !s.paused);
  const nexts = timed
    .map((s) => nextAt(v, s, next))
    .filter((x): x is string => x !== null)
    .sort((a, b) => instant(a) - instant(b));
  const weekly = timed
    .flatMap((s) => resultChecks(v, s.id).filter((c) => c.trigger === 'scheduled'))
    .map((c) => c.finished_at!)
    .sort((a, b) => instant(b) - instant(a));
  if (!nexts[0]) return weekly[0] ? `Checked ${dayDate(weekly[0], zone)}` : null;
  const nextDay = dayDate(nexts[0], zone);
  return weekly[0]
    ? COPY.sites.checkedNext(dayDate(weekly[0], zone), nextDay)
    : COPY.sites.nextChecks(nextDay);
}

export function proDashboardView(
  d: AccountDataset,
  viewer: Viewer,
  next?: NextChecks,
): ProDashboardView {
  const v = viewAt(d, viewer);
  const sites = [...v.d.sites].sort(
    (a, b) => instant(a.created_at) - instant(b.created_at) || a.id.localeCompare(b.id),
  );
  return {
    planUse: planUse(v),
    sites: {
      line: sitesLine(v, next),
      rows: sites.map((s) => {
        const c = resultChecks(v, s.id).at(-1) ?? null;
        return {
          key: s.id,
          host: s.host,
          schedule: scheduleLine(s),
          seo: c ? seoOf(c) : null,
          ai: c ? aiOf(c) : null,
          next: nextCell(v, s, next),
        };
      }),
    },
  };
}
