/**
 * The Pro dashboard's words, as d1/research/v2-dashboard-pro.html (owner-approved, 8 Dec) prints
 * them. Kept apart from the Free dashboard's copy (copy/dashboard.ts), which D1 owns.
 */

const WEEKDAYS_PLURAL = [
  '',
  'Mondays',
  'Tuesdays',
  'Wednesdays',
  'Thursdays',
  'Fridays',
  'Saturdays',
  'Sundays',
];

export const PRO_DASHBOARD_COPY = {
  plan: {
    sites: 'Sites',
    seats: 'Seats',
    rechecks: 'Re-checks',
    renders: 'Full renders',
    of: (used: number, limit: number) => `${used} of ${limit}`,
    stagingFree: 'A staging site takes no slot',
    allInUse: 'All in use',
    invitedCounts: 'An invited seat counts',
    recheckRate: (n: number) => `${n} a site a day`,
    recheckNote: 'Yours to ask for, on any site',
    rendersRate: (n: number) => `${n} a month`,
  },
  sites: {
    weekly: (isoWeekday: number, hour: number) =>
      `Weekly, ${WEEKDAYS_PLURAL[isoWeekday]} at ${String(hour).padStart(2, '0')}:00`,
    monthly: (isoWeekday: number, hour: number) =>
      `Monthly, first ${WEEKDAYS_PLURAL[isoWeekday]!.slice(0, -1)} at ${String(hour).padStart(2, '0')}:00`,
    onDeploy: 'On each deploy · staging',
    paused: 'Paused · history kept',
    notScheduled: 'Not scheduled',
    nextDeploy: 'At the next deploy',
    nextAt: (day: string, time: string) => `${day}, ${time}`,
    checkedNext: (checked: string, next: string) => `Checked ${checked} · next ${next}`,
    nextChecks: (next: string) => `Next checks ${next}`,
  },
} as const;
