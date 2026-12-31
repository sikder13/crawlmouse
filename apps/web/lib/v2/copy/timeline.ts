/**
 * The words of the Timeline (issue #696). Every number, name and time is a parameter the view model
 * works out.
 */
import { count, plural } from '../words';
import { INCIDENTS_COPY } from './incidents';

const fixesFound = (n: number) => `${count(n)} ${plural(n, 'fix', 'fixes')}`;

export const TIMELINE_COPY = {
  results: {
    changed: 'Changed',
    unchanged: 'Unchanged',
    unchecked: 'Not checked',
    firstCheck: 'First check',
  },

  // What changed
  noChange: 'Nothing changed',
  noLook: 'No look finished on this day, so we cannot say whether anything changed',
  changeElsewhere: 'A look found a change that is not listed on this day',
  readAt: (summary: string, at: string) => `${summary}, read at ${at}`,
  /** A robots.txt change found `n` times; `each` is what every one of them was, null when they differ. */
  changedTimes: (what: string, n: number, each: string | null, at: string) =>
    `${what} ${count(n)} times${each === null ? '' : `: ${each} each time`}, last read at ${at}`,
  /** Any other change found `n` times. */
  foundTimes: (summary: string, n: number, at: string) =>
    `${summary}, ${count(n)} times, last read at ${at}`,
  showAll: (n: number) => `Show all ${count(n)}`,

  // How it was seen
  manualLook: 'You pressed Check now',

  // Who was told
  nothingSent: 'Nothing was sent',
  channels: { email: 'email', slack: 'Slack', webhook: 'webhook' },
  sentTo: (who: string | null, by: string, at: string) => `${who ?? 'Sent'} by ${by} at ${at}`,
  sentTimes: (who: string | null, by: string, n: number, at: string) =>
    `${who ?? 'Sent'} by ${by}, ${count(n)} times, last at ${at}`,

  // The headline area
  head: {
    unchanged: { title: 'Nothing changed today.' },
    changed: {
      title: (n: number) =>
        n === 0
          ? 'A change was found today.'
          : `${count(n)} ${plural(n, 'change was', 'changes were')} found today.`,
      body: 'Day by day, below, says what changed, how it was seen and who was told.',
    },
    first: {
      title: 'This is the first day of the timeline.',
      checked: 'There is no earlier day to compare with yet.',
      unchecked: 'Not checked yet today, and there is no earlier day to compare with.',
    },
    /** The day of the site's first full audit. On the first day its body is `first.checked`. */
    firstCheck: {
      title: (n: number) => `First check: ${fixesFound(n)} found`,
      body: 'These are what the first check found, not changes.',
    },
    unchecked: { title: 'Not checked today.' },
    free: {
      title: 'The Free plan keeps no history.',
      body: (days: number) =>
        `Pro watches your site and keeps ${days} days of it: what changed each day, how it was seen and who was told.`,
    },
  },
  lastChange: (day: string) => `The last change was on ${day}.`,
  noChangeShown: 'No change is recorded on the days below.',
  lastChecked: (day: string) => `The last day checked was ${day}.`,
  neverChecked: 'No look has finished yet.',

  // The history footer
  proHistory: (shown: number, days: number) =>
    `Showing ${count(shown)} of ${days} days. Pro keeps ${days} days.`,
  agencyHistory: (shown: number, months: number) =>
    `Showing ${count(shown)} ${plural(shown, 'day', 'days')}. Agency keeps ${months} months.`,

  // The screen
  site: { label: 'Site', show: 'Show' },
  noSite: {
    title: 'There is no site to show a timeline of.',
    body: 'Add a site under Sites, and its timeline starts here.',
  },
  /** "Check now", and what it says. A refusal's own sentence comes from the route. */
  manual: {
    busy: 'Checking…',
    checking: 'Checking your site now.',
    reading: 'Your watched pages are still being read. This page updates when they are done.',
    stillReading:
      'Your watched pages are still being read. Reload this page in a few minutes to see the result.',
    ended: {
      changed: 'The check found a change.',
      unchanged: 'The check found no change.',
      failed: 'The check could not finish, so we cannot say whether anything changed.',
    },
    notSeen: 'The check has started. Reload this page to see its result.',
    signedOut: 'You are signed out, so nothing was started. Sign in and try again.',
    notFound: 'This site could not be found in your account, so nothing was started.',
    noAnswer:
      'We got no clear answer, so the check may not have started. Reload this page before you try again.',
  },
  /** Said of an open incident whose parts and change are not recorded. */
  incidentOpen: 'An incident is open on this site.',
  strip: {
    title: 'Can AI crawlers read your site?',
    /** `all` is the number of days the table below shows. */
    sub: (days: number, all: number) => {
      if (all === 1) return 'One day so far: today.';
      const which = days === all ? `${days} days` : `${days} of the ${count(all)} days below`;
      return `The last ${which}, oldest on the left and today on the right.`;
    },
    starts: (day: string) => `Day-by-day results start on ${day}.`,
    notStarted:
      'There are no day-by-day results yet. They start with the first look that records crawler access.',
    fromAudits: 'Results from full audits; daily results start with the next daily look',
    columns: ['Crawler', 'Day by day', 'Latest'],
    access: {
      allowed: 'Allowed',
      // Not "by robots.txt": the record's class does not say which rule blocked it.
      blocked: 'Blocked',
      challenged: 'Challenged',
      refused: 'Refused',
      not_checked: 'Not checked',
    },
    mark: (day: string, access: string) => `${day}: ${access}`,
    latest: (access: string, day: string) => `${access} on ${day}`,
    legend: 'What the marks mean',
    none: (days: number) => `Crawler access has not been checked in the last ${days} days.`,
  },
  robots: {
    title: (day: string) => `robots.txt changed on ${day}`,
    meta: (host: string, at: string) => `${host}, found at ${at}`,
    allCrawlers: 'Every crawler',
    noLines: 'No lines',
  },
  daysTitle: 'Day by day',
  earlierTitle: 'Earlier days',
  earlier: (n: number) => `Show ${count(n)} earlier ${plural(n, 'day', 'days')}`,

  // The status line
  status: {
    unchanged: (at: string) => `Checked today at ${at}, and nothing has changed today.`,
    changedQuietly: (at: string) =>
      `Checked today at ${at}: something changed today, and no incident is open.`,
    firstCheck: (at: string, n: number) =>
      `Checked today at ${at}: the first check found ${fixesFound(n)}, and nothing has changed today.`,
    incident: INCIDENTS_COPY.openCount,
    unchecked: 'Not checked today, so we cannot say whether anything changed.',
    openTimeline: 'Open the timeline',
    openIncident: INCIDENTS_COPY.openIncident,
    checkNow: 'Check now',
  },
};
