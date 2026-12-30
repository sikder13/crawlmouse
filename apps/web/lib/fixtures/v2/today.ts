/**
 * The Today board's fixture (issue #647): the board's twelve example clients. The first four rows and
 * the counts are the board's own; it names no host for the eight unchanged rows, so those hosts and
 * the day each last changed are stand-ins. Read by the previews, the tests and For agencies' example of
 * the board; /agency reads the account's own records (`lib/v2/monitor/today-store.ts`). The times are
 * the board's on the clock of the previews' account (Indiana, EST); each page prints them in its own
 * account's zone, and For agencies, which has none, in `TODAY_ZONE`.
 */
import type { TodayClient } from '../../v2/view/agency-today';

export const TODAY_NOW = '2026-12-28T06:20:00-05:00';
export const TODAY_ZONE = 'America/Indiana/Indianapolis';
const LOOK = '2026-12-28T06:00:00-05:00';

const unchanged = (host: string, lastChangeAt: string): TodayClient => ({
  id: host,
  host,
  look: { outcome: 'read', at: LOOK },
  open: null,
  recovery: null,
  lastChangeAt,
  told: 'Nobody',
  action: { label: 'Open the timeline', href: '/changes' },
});

export const TODAY_CLIENTS: readonly TodayClient[] = [
  unchanged('example-clinic.com', '2026-12-22T06:00:00-05:00'),
  unchanged('example-florist.com', '2026-12-19T06:00:00-05:00'),
  {
    id: 'example-roofing.com',
    host: 'example-roofing.com',
    look: {
      outcome: 'missed',
      at: LOOK,
      status: 503,
      tries: 3,
      next: '2026-12-28T07:00:00-05:00',
    },
    open: null,
    recovery: null,
    lastChangeAt: '2026-12-16T06:00:00-05:00',
    told: 'Nobody',
    // No look can be asked for from a fixture: the control is drawn and does nothing yet.
    action: { label: 'Check now', href: null },
  },
  {
    id: 'example-bakery.com',
    host: 'example-bakery.com',
    look: { outcome: 'read', at: LOOK },
    open: null,
    recovery: {
      at: LOOK,
      since: '2026-12-25T06:00:00-05:00',
      finding: {
        kind: 'access',
        crawlers: ['Claude-SearchBot'],
        verdict: 'disallowed_by_robots',
        surface: 'Claude search',
        pages: 25,
        watched: 25,
      },
    },
    lastChangeAt: LOOK,
    told: 'You and Dana at the client',
    action: { label: 'Open the proof', href: '/reports' },
  },
  unchanged('example-garage.com', '2026-12-14T06:00:00-05:00'),
  unchanged('example-gym.com', '2026-12-24T06:00:00-05:00'),
  {
    id: 'example-dental.com',
    host: 'example-dental.com',
    look: { outcome: 'read', at: LOOK },
    open: {
      severity: 'worth_knowing',
      since: LOOK,
      finding: {
        kind: 'words',
        path: '/services',
        crawler: 'PerplexityBot',
        before: { words: 940, at: '2026-12-27T06:00:00-05:00' },
        after: { words: 112, at: LOOK },
      },
    },
    recovery: null,
    lastChangeAt: LOOK,
    told: 'Nobody yet. In Friday’s digest.',
    action: { label: 'Open the change', href: '/changes' },
  },
  unchanged('example-hotel.com', '2026-12-08T06:00:00-05:00'),
  {
    id: 'example-outfitter.com',
    host: 'example-outfitter.com',
    look: { outcome: 'read', at: LOOK },
    open: {
      severity: 'urgent',
      since: '2026-12-27T21:40:00-05:00',
      finding: {
        kind: 'access',
        crawlers: ['OAI-SearchBot', 'ChatGPT-User'],
        verdict: 'disallowed_by_robots',
        surface: 'ChatGPT search',
        pages: 25,
        watched: 25,
      },
    },
    recovery: null,
    lastChangeAt: '2026-12-27T21:40:00-05:00',
    told: 'You, by Slack. Client not told.',
    action: { label: 'Open the incident', href: '/changes' },
  },
  unchanged('example-law.com', '2026-12-21T06:00:00-05:00'),
  unchanged('example-school.com', '2026-12-17T06:00:00-05:00'),
  unchanged('example-studio.com', '2026-11-30T06:00:00-05:00'),
];
