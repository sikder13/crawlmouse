/**
 * The Alerts, Incident and AlertRules boards' content as records (issue #646), read at Mon 28 Dec
 * 2026, 06:00. The boards print no time zone, so their clock times are held as UTC. The sent log's
 * digest, recovery and test rows are written to agree with the four incidents: the issue names those
 * kinds of row and gives no text for them. Replaced by the incident and delivery stores when they land.
 */
import { readerRole, viewAt, type AccountDataset, type Viewer } from '../../v2/view/account';
import { accountShellView, type ShellView } from '../../v2/view/account-shell';
import type { Incident, MonitoringRecords, SentMessage } from '../../v2/view/incidents';

/**
 * The reader's own account shell with the boards' records in it: Free's where the reader's plan has
 * no Slack alerts.
 */
export function boardFor(
  d: AccountDataset,
  viewer: Viewer,
): { records: MonitoringRecords; shell: ShellView } {
  const v = viewAt(d, viewer);
  return {
    records: v.gates.slack ? BOARD_RECORDS : FREE_RECORDS,
    shell: accountShellView(v, 'Alerts', { role: readerRole(v) ?? 'developer' }),
  };
}

/** The urgent, unanswered incident the boards open. */
export const BOARD_INCIDENT_ID = 'chatgpt-search-robots';

const OUTFITTER = 'example-outfitter.com';

const INCIDENTS: Incident[] = [
  {
    id: BOARD_INCIDENT_ID,
    since: '2026-12-27T21:40:00.000Z',
    level: 'urgent',
    host: OUTFITTER,
    what: 'ChatGPT search is blocked by robots.txt on 25 of 25 watched pages.',
    state: { kind: 'open', takenBy: null },
    told: 'Maya, by Slack. Delivered 21:43.',
    verdicts: ['disallowed_by_robots'],
    detail: {
      problem: `ChatGPT search has been blocked on ${OUTFITTER}`,
      openedAt: '2026-12-27T21:42:00.000Z',
      scope: '25 of 25 watched pages',
      changed: 'robots.txt gained three lines at about 21:14 on Sun 27 Dec.',
      where: `All 25 watched pages of ${OUTFITTER}.`,
      cause: 'An edit to robots.txt. The three lines name OAI-SearchBot and ChatGPT-User.',
      next: 'Remove the three lines, or mark this as intended if you meant to block them.',
      tested:
        'robots.txt and 25 pages, as 6 AI crawlers. Our test carries each crawler’s name. The real crawlers’ own visits were not measured.',
      seen: 'Declared: your robots.txt says so',
      robots: {
        before: {
          readAt: '2026-12-27T20:40:00.000Z',
          lines: [
            { text: 'User-agent: *', added: false },
            { text: 'Allow: /', added: false },
          ],
        },
        after: {
          readAt: '2026-12-27T21:40:00.000Z',
          lines: [
            { text: 'User-agent: *', added: false },
            { text: 'Allow: /', added: false },
            { text: 'User-agent: OAI-SearchBot', added: true },
            { text: 'User-agent: ChatGPT-User', added: true },
            { text: 'Disallow: /', added: true },
          ],
        },
      },
      steps: [
        {
          at: '2026-12-27T21:40:00.000Z',
          what: 'The hourly read found the change.',
          to: null,
          result: 'waiting',
        },
        {
          at: '2026-12-27T21:42:00.000Z',
          what: 'A second read confirmed it. Opened as urgent.',
          to: null,
          result: 'opened',
        },
        {
          at: '2026-12-27T21:43:00.000Z',
          what: 'Urgent alert sent.',
          to: { name: 'Maya', by: 'Slack' },
          result: 'delivered',
        },
        {
          at: '2026-12-27T21:43:00.000Z',
          what: 'Urgent alert sent.',
          to: { name: 'Maya', by: 'Email' },
          result: 'delivered',
        },
        {
          at: '2026-12-28T06:00:00.000Z',
          what: 'The daily watch found it still blocked. No second alert.',
          to: null,
          result: 'still_open',
        },
      ],
    },
  },
  {
    id: 'pricing-words',
    since: '2026-12-24T06:00:00.000Z',
    level: 'worth_knowing',
    host: OUTFITTER,
    what: '/pricing gives Claude-SearchBot 134 words, down from 1,120.',
    state: { kind: 'open', takenBy: { name: 'Maya', at: '2026-12-24T09:12:00.000Z' } },
    told: 'Maya, in the weekly digest',
    verdicts: [],
    detail: null,
  },
  {
    id: 'perplexitybot-rule',
    since: '2026-11-17T14:02:00.000Z',
    level: 'urgent',
    host: OUTFITTER,
    what: 'PerplexityBot was blocked by a rule on 25 of 25 watched pages.',
    state: { kind: 'recovered', provenAt: '2026-11-18T06:00:00.000Z' },
    told: 'Maya, by Slack and email',
    verdicts: ['blocked_by_ua_rule'],
    detail: null,
  },
  {
    id: 'blog-robots-change',
    since: '2026-11-02T06:00:00.000Z',
    level: 'for_the_record',
    host: 'example-blog.com',
    what: 'robots.txt changed. No crawler lost access.',
    state: { kind: 'closed' },
    told: 'Nobody. Timeline only.',
    verdicts: [],
    detail: null,
  },
];

const CHATGPT = `ChatGPT search is blocked on ${OUTFITTER}`;
const PERPLEXITY = `PerplexityBot is blocked on ${OUTFITTER}`;

const SENT: SentMessage[] = [
  {
    id: 'm7',
    at: '2026-12-27T21:43:00.000Z',
    kind: 'alert',
    message: CHATGPT,
    to: 'Maya',
    by: 'Slack',
    result: 'delivered',
    verdicts: ['disallowed_by_robots'],
  },
  {
    id: 'm6',
    at: '2026-12-27T21:43:00.000Z',
    kind: 'alert',
    message: CHATGPT,
    to: 'Maya',
    by: 'Email',
    result: 'delivered',
    verdicts: ['disallowed_by_robots'],
  },
  {
    id: 'm5',
    at: '2026-12-24T09:00:00.000Z',
    kind: 'digest',
    message: `1 incident worth knowing on ${OUTFITTER}`,
    to: 'Maya',
    by: 'Email',
    result: 'delivered',
    verdicts: [],
  },
  {
    id: 'm4',
    at: '2026-11-18T06:00:00.000Z',
    kind: 'recovery',
    message: `PerplexityBot can read ${OUTFITTER} again`,
    to: 'Maya',
    by: 'Slack',
    result: 'delivered',
    verdicts: [],
  },
  {
    id: 'm3',
    at: '2026-11-17T14:10:00.000Z',
    kind: 'alert',
    message: PERPLEXITY,
    to: 'Maya',
    by: 'Slack',
    result: 'delivered',
    verdicts: ['blocked_by_ua_rule'],
  },
  {
    id: 'm2',
    at: '2026-11-17T14:10:00.000Z',
    kind: 'alert',
    message: PERPLEXITY,
    to: 'Maya',
    by: 'Email',
    result: 'bounced',
    verdicts: ['blocked_by_ua_rule'],
  },
  {
    id: 'm1',
    at: '2026-11-16T10:05:00.000Z',
    kind: 'test',
    message: 'sent from the Alerts page',
    to: 'Maya',
    by: 'Slack',
    result: 'delivered',
    verdicts: [],
  },
];

export const BOARD_RECORDS: MonitoringRecords = {
  now: '2026-12-28T06:00:00.000Z',
  zone: 'UTC',
  contact: 'Maya',
  channels: ['Slack', 'Email'],
  sitesWatched: 5,
  incidents: INCIDENTS,
  sent: SENT,
};

/** A Free account: one watched site, email only (Slack is on Pro), nothing found and nothing sent. */
export const FREE_RECORDS: MonitoringRecords = {
  ...BOARD_RECORDS,
  channels: ['Email'],
  sitesWatched: 1,
  incidents: [],
  sent: [],
};
