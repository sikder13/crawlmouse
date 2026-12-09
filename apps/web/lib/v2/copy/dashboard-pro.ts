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
    noChange: 'No change',
    blocked: (ua: string) => `${ua} blocked`,
    proven: (fix: string) => `${fix} proven`,
  },
  changes: {
    title: 'Changes this week',
    largest: (shown: number, all: number) => `The ${shown} largest · all ${all} in Changes`,
    largestFirst: 'Largest effect first',
    pages: (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`,
    allPages: (n: number) => `all ${n} pages`,
    move: (grade: string, from: number, to: number) => `${grade} ${from} → ${to}`,
    letterMove: (grade: string, fl: string, from: number, tl: string, to: number) =>
      `${grade} ${fl} ${from} → ${tl} ${to}`,
    found: (at: string) => `found ${at}`,
    proven: (at: string) => `proven ${at}`,
    noGradeMoved: 'No grade moved',
    notScored: 'Not scored',
    notScoredTraining: (ua: string) => `Not scored: ${ua} trains models; it does not answer people`,
    sameRule: (where: string) => `same ${where} rule`,
    openFix: (fix: string) => `Open ${fix}`,
    openProof: 'Open the proof',
    openChange: 'Open the change',
    onHost: (summary: string, host: string) => `${summary} on ${host}`,
  },
} as const;
