/**
 * The words of the Timeline (issue #696). Every number, name and time is a parameter the view model
 * works out.
 */
import { count, plural } from '../words';
import { INCIDENTS_COPY } from './incidents';

export const TIMELINE_COPY = {
  results: { changed: 'Changed', unchanged: 'Unchanged', unchecked: 'Not checked' },

  // What changed
  noChange: 'Nothing changed',
  noLook: 'No look finished on this day, so we cannot say whether anything changed',
  changeElsewhere: 'A look found a change that is not listed on this day',
  readAt: (summary: string, at: string) => `${summary}, read at ${at}`,

  // How it was seen
  manualLook: 'You pressed Check now',

  // Who was told
  nothingSent: 'Nothing was sent',
  channels: { email: 'email', slack: 'Slack', webhook: 'webhook' },
  sentTo: (who: string | null, by: string, at: string) => `${who ?? 'Sent'} by ${by} at ${at}`,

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

  // The status line
  status: {
    unchanged: (at: string) => `Checked today at ${at}, and nothing has changed today.`,
    changedQuietly: (at: string) =>
      `Checked today at ${at}: something changed today, and no incident is open.`,
    incident: INCIDENTS_COPY.openCount,
    unchecked: 'Not checked today, so we cannot say whether anything changed.',
    openTimeline: 'Open the timeline',
    openIncident: INCIDENTS_COPY.openIncident,
    checkNow: 'Check now',
  },
};
