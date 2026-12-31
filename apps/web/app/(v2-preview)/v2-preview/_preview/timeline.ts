/**
 * The Timeline previews (issue #696): the open incident, each of the four quiet states, a day with many
 * changes alike, and "Check now" under way and refused (drawn by timeline-screen.tsx). The
 * records are made up here, in the shapes the page's reads answer, and go through the page's own view
 * model. No live page reads this file.
 */
import type { OpenIncident, TimelineSite } from '../../../../lib/v2/account/timeline-read';
import { TIMELINE_LABEL } from '../../../../lib/v2/view/account-actions';
import type {
  StripAccess,
  TimelineEvent,
  TimelineInput,
  TimelineLook,
} from '../../../../lib/v2/view/timeline';
import {
  timelineScreenView,
  type TimelineScreenView,
} from '../../../../lib/v2/view/timeline-screen';

export const TIMELINE_PREVIEWS = {
  '/v2-preview/screens/timeline': 'incident',
  '/v2-preview/screens/timeline/unchanged': 'unchanged',
  '/v2-preview/screens/timeline/first': 'first',
  '/v2-preview/screens/timeline/started': 'started',
  '/v2-preview/screens/timeline/unchecked': 'unchecked',
  '/v2-preview/screens/timeline/repeated': 'repeated',
  '/v2-preview/screens/timeline/checking': 'checking',
  '/v2-preview/screens/timeline/limit': 'limit',
  '/v2-preview/screens/timeline/free': 'free',
} as const;
export type TimelinePreview = (typeof TIMELINE_PREVIEWS)[keyof typeof TIMELINE_PREVIEWS];

const NOW = '2026-12-27T20:00:00.000Z';
const ZONE = 'America/New_York';
const DAY_MS = 86_400_000;
const INCIDENT_ID = '00000000-0000-4000-8000-000000000800';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** 06:04 in New York, `n` days before the previews' today. */
const morning = (n: number) =>
  new Date(Date.parse('2026-12-27T11:04:00.000Z') - n * DAY_MS).toISOString();

const SITES: TimelineSite[] = [
  { id: id(900), host: 'example-outfitter.com', staging: false },
  { id: id(901), host: 'blog.example-outfitter.com', staging: false },
];

/** The days ago each crawler was not simply let in; the days not named here are allowed. */
const ACCESS: Record<string, Partial<Record<number, StripAccess>>> = {
  'Claude-SearchBot': {},
  ClaudeBot: { 11: 'refused', 12: 'refused' },
  GPTBot: { 0: 'blocked' },
  'OAI-SearchBot': {},
  PerplexityBot: { 17: 'challenged', 18: 'challenged', 19: 'challenged' },
};
/** The day no look succeeded on. */
const MISSED = 6;

const look = (n: number, over: Partial<TimelineLook> = {}): TimelineLook => ({
  id: id(500 + n),
  kind: 'daily_look',
  started_at: morning(n),
  finished_at: morning(n),
  outcome: n === MISSED ? 'failed' : 'unchanged',
  read_count: 1,
  failed_count: n === MISSED ? 1 : 0,
  // A look that failed before it could say anything of a crawler stores none.
  crawler_access:
    n === MISSED
      ? null
      : Object.fromEntries(
          Object.entries(ACCESS).map(([crawler, days]) => [crawler, days[n] ?? 'allowed']),
        ),
  ...over,
});

const event = (over: Partial<TimelineEvent>): TimelineEvent => ({
  id: id(1),
  site_id: SITES[0]!.id,
  check_id: null,
  previous_check_id: null,
  detected_at: morning(0),
  kind: 'changed',
  severity: null,
  summary: '',
  where: '/',
  pages_affected: 1,
  ua: null,
  grade_deltas: [],
  cause: null,
  notified: null,
  source: 'daily_look',
  evidence: null,
  before: null,
  after: null,
  ...over,
});

const ROBOTS_CHANGE = event({
  id: id(2),
  detected_at: '2026-12-27T15:37:00.000Z',
  summary: 'robots.txt rules for GPTBot changed: 1 rule added, 1 removed',
  where: 'robots.txt, 15:00 UTC read',
  pages_affected: 20,
  ua: 'GPTBot',
  source: 'hourly_robots_read',
  evidence: { class: 'declared', pointer: '/robots.txt' },
  before: ['User-agent: GPTBot', 'Allow: /'],
  after: ['User-agent: GPTBot', 'Disallow: /'],
  incident_id: INCIDENT_ID,
});

const EARLIER: TimelineEvent[] = [
  event({
    id: id(3),
    detected_at: morning(3),
    source: null,
    look_id: id(700),
    summary: '/collections/tents: status 200 → 404',
    where: '/collections/tents',
    evidence: { class: 'simulated', pointer: '/collections/tents' },
  }),
  event({
    id: id(4),
    detected_at: morning(24),
    source: 'deploy_look',
    summary: '/products/lantern: words without JavaScript 612 → 41',
    where: '/products/lantern',
    evidence: { class: 'simulated', pointer: '/products/lantern' },
  }),
];

const INCIDENT: OpenIncident = {
  id: INCIDENT_ID,
  level: 'urgent',
  opened_at: '2026-12-27T15:39:00.000Z',
  five_part: {
    what_changed: 'GPTBot can no longer read any of your 20 watched pages.',
    where: 'robots.txt',
    likely_cause: 'A new rule in robots.txt',
    next_step: 'Take the rule out',
    what_tested: 'We read robots.txt twice',
  },
};

const DELIVERIES: TimelineInput['deliveries'] = [
  {
    id: id(600),
    incident_id: INCIDENT_ID,
    site_id: SITES[0]!.id,
    account_id: id(950),
    message_kind: 'opened',
    level: 'urgent',
    channel: 'email',
    destination_label: 'you@example-outfitter.com',
    status: 'sent',
    reason: null,
    attempts: 1,
    http_status: 202,
    error_code: null,
    created_at: '2026-12-27T15:40:00.000Z',
    sent_at: '2026-12-27T15:40:00.000Z',
    updated_at: '2026-12-27T15:40:00.000Z',
  },
];

/** Forty days of looks, the newest `from` days ago. */
const looksFrom = (from: number) =>
  Array.from({ length: 40 - from }, (_, i) => look(i + from)).concat(
    look(3, { id: id(700), kind: 'manual_look', outcome: 'changed', crawler_access: null }),
  );

/** The day before the block, so each crawler is let in. */
const letIn = (l: TimelineLook): TimelineLook => ({
  ...l,
  crawler_access: l.crawler_access && { ...l.crawler_access, GPTBot: 'allowed' },
});

/** The hours before now at which OAI-SearchBot was let in or shut out: a rule that flips each hour. */
const FLIPS = Array.from({ length: 12 }, (_, n) => n);
const flippedAt = (n: number) =>
  new Date(Date.parse('2026-12-27T19:37:00.000Z') - n * 3_600_000).toISOString();
/** Its robots.txt changes, the newest a block. */
const REPEATED: TimelineEvent[] = FLIPS.map((n) => {
  const [was, is] = n % 2 === 0 ? ['Allow: /', 'Disallow: /'] : ['Disallow: /', 'Allow: /'];
  return event({
    id: id(20 + n),
    detected_at: flippedAt(n),
    summary: 'robots.txt rules for OAI-SearchBot changed: 1 rule added, 1 removed',
    where: `robots.txt, ${flippedAt(n)}`,
    ua: 'OAI-SearchBot',
    source: 'hourly_robots_read',
    evidence: { class: 'declared', pointer: '/robots.txt' },
    before: [was!],
    after: [is!],
    incident_id: INCIDENT_ID,
  });
});

const UNCHECKED = { events: EARLIER, looks: looksFrom(1) };

const RECORDS: Record<
  TimelinePreview,
  Pick<TimelineInput, 'events' | 'looks'> & Partial<TimelineInput>
> = {
  incident: {
    events: [ROBOTS_CHANGE, ...EARLIER],
    looks: looksFrom(0),
    deliveries: DELIVERIES,
  },
  unchanged: { events: EARLIER, looks: looksFrom(0).map(letIn) },
  first: { events: [], looks: [look(0, { crawler_access: null })] },
  // Added and checked in full five days ago, and watched from the day after.
  started: {
    events: [],
    looks: [0, 1, 2, 3, 4].map((n) => letIn(look(n))),
    checks: [
      {
        id: id(850),
        site_id: SITES[0]!.id,
        status: 'finished',
        finished_at: morning(5),
        crawlers: Object.keys(ACCESS).map((ua) => ({ ua, verdict: 'allowed' })),
      },
    ],
  },
  unchecked: UNCHECKED,
  // Shut out and let in again each hour of the day, with a message for each block.
  repeated: {
    events: [...REPEATED, ...EARLIER],
    looks: looksFrom(1)
      .map(letIn)
      .concat(
        look(0, {
          id: id(701),
          kind: 'hourly_robots_day',
          started_at: flippedAt(FLIPS.length - 1),
          finished_at: flippedAt(0),
          outcome: 'changed',
          read_count: FLIPS.length,
          crawler_access: Object.fromEntries(
            Object.keys(ACCESS).map((crawler) => [
              crawler,
              crawler === 'OAI-SearchBot'
                ? {
                    blocked: [flippedAt(FLIPS.length - 2), flippedAt(0)],
                    allowed: [flippedAt(FLIPS.length - 1), flippedAt(1)],
                  }
                : { allowed: [flippedAt(FLIPS.length - 1), flippedAt(0)] },
            ]),
          ),
        }),
      ),
    deliveries: FLIPS.filter((n) => n % 2 === 0).map((n) => ({
      ...DELIVERIES[0]!,
      id: id(610 + n),
      sent_at: flippedAt(n),
    })),
  },
  // "Check now" pressed on that day: the look under way, and the one past the day's last.
  checking: UNCHECKED,
  limit: UNCHECKED,
  free: { events: [], looks: [], plan: 'free' },
};

export function timelinePreview(state: TimelinePreview): TimelineScreenView {
  const input: TimelineInput = {
    deliveries: [],
    plan: 'pro',
    zone: ZONE,
    now: NOW,
    ...RECORDS[state],
  };
  const free = input.plan === 'free';
  const view = timelineScreenView(
    {
      userId: 'preview',
      email: 'you@example-outfitter.com',
      seat: { role: 'owner', theme: 'system' },
      account: {
        id: id(950),
        kind: 'personal',
        name: 'Example Outfitter',
        state: free ? 'free' : 'pro',
        stateHistory: [],
      },
      tier: input.plan,
      limits: { sites: free ? 1 : 5 },
      accounts: [],
    },
    {
      sites: free ? SITES.slice(0, 1) : SITES,
      site: SITES[0]!,
      input,
      incidents: state === 'incident' ? [INCIDENT] : [],
    },
  );
  // The menu as a reader with the switch on has it, whatever the deployment's switch.
  const nav = view.shell.nav.map((n) => (n.current ? { ...n, label: TIMELINE_LABEL } : n));
  return { ...view, shell: { ...view.shell, nav } };
}
