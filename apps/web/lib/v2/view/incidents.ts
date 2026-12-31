/**
 * Alerts as incidents (issue #646, behind V2_MONITORING_UI): the incidents list, one incident's page,
 * the rules and the sent log, as view models. Counts, durations, times and headings are worked out
 * here from the records given; the records' own sentences (what happened, the likely cause) are
 * printed as they are. The records come from the boards' fixture (`lib/fixtures/v2/monitoring-board.ts`);
 * stored incidents, messages and rules have views of their own (`stored-alerts.ts`,
 * `stored-incident.ts`, `stored-sent.ts` and `stored-rules.ts`).
 */
import type { Verdict } from '@crawlmouse/types/v2';
import { INCIDENTS_COPY as COPY } from '../copy/incidents';
import { COMING_SOON } from '../features';
import { calendarDays, dayDate, hourMinute, listOf, sameDay } from '../format';
import { count, plural } from '../words';
import type { ShellView } from './account-shell';

// ── the records ──────────────────────────────────────────────────────────────────────────────

export type IncidentLevel = 'urgent' | 'worth_knowing' | 'for_the_record';

export type IncidentState =
  | { kind: 'open'; takenBy: { name: string; at: string } | null }
  | { kind: 'recovered'; provenAt: string }
  | { kind: 'closed' };

export interface RobotsCopy {
  readAt: string;
  lines: readonly { text: string; added: boolean }[];
}

export type StepResult = 'waiting' | 'opened' | 'delivered' | 'bounced' | 'still_open';

export interface IncidentStep {
  at: string;
  what: string;
  to: { name: string; by: Channel } | null;
  result: StepResult;
}

export interface IncidentDetail {
  /** What is wrong now, as a clause: "ChatGPT search has been blocked on example-outfitter.com". */
  problem: string;
  openedAt: string;
  scope: string;
  changed: string;
  where: string;
  cause: string;
  next: string;
  tested: string;
  seen: string;
  robots: { before: RobotsCopy; after: RobotsCopy } | null;
  steps: readonly IncidentStep[];
}

export interface Incident {
  id: string;
  /** When the problem began, by the first read that found it. */
  since: string;
  level: IncidentLevel;
  host: string;
  what: string;
  state: IncidentState;
  /** Who was told, as the list says it. */
  told: string;
  /** The verdicts of the crawlers `what` names; they vouch a "blocked" (FACTS I2). */
  verdicts: readonly Verdict[];
  /** Null until the incident's parts are recorded. */
  detail: IncidentDetail | null;
}

export type Channel = 'Slack' | 'Email';

export interface SentMessage {
  id: string;
  at: string;
  kind: 'alert' | 'digest' | 'recovery' | 'test';
  message: string;
  to: string;
  by: Channel;
  result: 'delivered' | 'bounced';
  verdicts: readonly Verdict[];
}

export interface MonitoringRecords {
  now: string;
  zone: string;
  /** The person urgent alerts go to. */
  contact: string;
  channels: readonly Channel[];
  sitesWatched: number;
  incidents: readonly Incident[];
  sent: readonly SentMessage[];
}

// ── the views ────────────────────────────────────────────────────────────────────────────────

export type AlertsTab = 'incidents' | 'rules' | 'sent';

/** Where the pages are: the live routes, or the previews' own. */
export interface AlertsLinks {
  tab: Record<AlertsTab, string>;
  incident: (id: string) => string;
}

export const ALERTS_LINKS: AlertsLinks = {
  tab: { incidents: '/alerts', rules: '/alerts?tab=rules', sent: '/alerts?tab=sent' },
  incident: (id) => `/alerts/${encodeURIComponent(id)}`,
};

export interface LinkView {
  label: string;
  href: string;
}

export interface PillView {
  /** StatusPill's states: each but `neutral` has its own shape. */
  state: 'ok' | 'warn' | 'bad' | 'unverified' | 'neutral';
  label: string;
}

/** The headline card. `primary` is the page's one orange element. */
export interface HeadView {
  meta: string;
  title: string;
  lead: string;
  primary: LinkView | null;
  verdicts: readonly Verdict[];
}

/** A control whose route is not built: a press says so (`said`) and saves nothing. */
export interface UnsavedView {
  label: string;
  said: string;
}

export interface IncidentRowView {
  key: string;
  opened: string;
  level: PillView;
  host: string;
  what: string;
  state: PillView;
  stateNote: string | null;
  told: string;
  lasted: string;
  open: LinkView;
  verdicts: readonly Verdict[];
}

export interface RuleView {
  key: string;
  level: PillView;
  trigger: string;
  how: string;
  who: string;
}

export interface SentRowView {
  key: string;
  at: string;
  message: string;
  to: string;
  by: string;
  result: PillView;
  resultNote: string | null;
  verdicts: readonly Verdict[];
}

interface TabFrame {
  shell: ShellView;
  tabs: (LinkView & { current: boolean })[];
  /** Null on the stored incidents (issue #740), which have no control that saves nothing. */
  test: UnsavedView | null;
  head: HeadView;
}

export type AlertsTabView = TabFrame &
  (
    | {
        tab: 'incidents';
        take: UnsavedView | null;
        /** A stored incident's link to its own confirmation (issue #740); a sample has none. */
        answer?: LinkView | null;
        rows: IncidentRowView[];
        empty: string;
        foot: string;
      }
    | {
        tab: 'rules';
        /** The levels and Recovered; stored rules add a row for each webhook and what it is sent. */
        rows: RuleView[];
        coming: { label: string; mark: string }[];
        /** Stored rules (issue #757): who is told by site, where the sites differ; a sample has none. */
        bySite?: { key: string; host: string; urgent: string; digest: string }[];
        /** Stored rules: what the table does not show, or empty. */
        notes?: string;
      }
    | { tab: 'sent'; rows: SentRowView[]; empty: string; foot: string }
  );

export interface StepView {
  key: string;
  at: string;
  what: string;
  to: string;
  result: PillView;
  /** Why a stored message was not sent (issue #762); a sample's steps have none. */
  resultNote?: string | null;
}

export interface IncidentView {
  shell: ShellView;
  back: LinkView;
  host: string;
  head: HeadView;
  controls: UnsavedView[];
  /** A stored incident's links to its own confirmations (issue #721); a sample has none. */
  answers?: LinkView[];
  /** The approved order: changed, where, cause, next step, tested, then how it was seen. */
  parts: { key: string; label: string; text: string }[];
  robots: { label: string; at: string; lines: readonly { text: string; added: boolean }[] }[];
  steps: StepView[];
  /** Said above the steps when they are not all there: the read failed, or it was cut (issue #726). */
  stepsNote?: string | null;
  /** Said in place of the parts while none is recorded; null when they are. */
  empty: string | null;
}

// ── times ────────────────────────────────────────────────────────────────────────────────────

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "Sun 27 Dec, 21:40", on the boards' sample; stored incidents name the zone (`dayDateTime`). */
export const stamp = (ts: string, zone: string) => `${dayDate(ts, zone)}, ${hourMinute(ts, zone)}`;

/** The time alone on the same date as `ref`, the date with it on any other. */
const stampFrom = (ts: string, ref: string, zone: string) =>
  sameDay(ts, ref, zone) ? hourMinute(ts, zone) : stamp(ts, zone);

const ELAPSED_WORDS = {
  short: { h: ['h', 'h'], m: ['min', 'min'] },
  long: { h: ['hour', 'hours'], m: ['minute', 'minutes'] },
} as const;

/** "8 h 20 min", or "8 hours 20 minutes"; whole days from 24 hours on: "4 days". */
export function elapsed(ms: number, words: keyof typeof ELAPSED_WORDS = 'short'): string {
  const t = Math.max(0, ms);
  if (t >= DAY) {
    const d = Math.floor(t / DAY);
    return `${d} ${plural(d, 'day', 'days')}`;
  }
  const h = Math.floor(t / HOUR);
  const m = Math.floor((t % HOUR) / MINUTE);
  const w = ELAPSED_WORDS[words];
  const parts = [
    ...(h ? [`${h} ${plural(h, w.h[0], w.h[1])}`] : []),
    ...(m || !h ? [`${m} ${plural(m, w.m[0], w.m[1])}`] : []),
  ];
  return parts.join(' ');
}

/** The largest whole unit alone: "8 hours". */
export const roughly = (ms: number) =>
  ms >= HOUR && ms < DAY ? elapsed(ms - (ms % HOUR), 'long') : elapsed(ms, 'long');

const between = (from: string, to: string) => Date.parse(to) - Date.parse(from);

// ── the pieces ───────────────────────────────────────────────────────────────────────────────

export const LEVELS: Record<IncidentLevel, PillView> = {
  urgent: { state: 'bad', label: COPY.levels.urgent },
  worth_knowing: { state: 'warn', label: COPY.levels.worthKnowing },
  for_the_record: { state: 'neutral', label: COPY.levels.forTheRecord },
};

export const STATES: Record<IncidentState['kind'], PillView> = {
  open: { state: 'warn', label: COPY.states.open },
  recovered: { state: 'ok', label: COPY.states.recovered },
  closed: { state: 'neutral', label: COPY.states.closed },
};

export const RESULTS: Record<StepResult, PillView> = {
  waiting: { state: 'unverified', label: COPY.results.waiting },
  opened: { state: 'warn', label: COPY.results.opened },
  delivered: { state: 'ok', label: COPY.results.delivered },
  bounced: { state: 'bad', label: COPY.results.bounced },
  still_open: { state: 'warn', label: COPY.results.stillOpen },
};

/** Email is a common noun inside a sentence; Slack is a name. */
const inWords = (c: Channel) => (c === 'Email' ? 'email' : c);
const byWords = (channels: readonly Channel[]) => listOf([...new Set(channels)].map(inWords));

const stateNote = (s: IncidentState, zone: string): string | null =>
  s.kind === 'recovered'
    ? COPY.proven(stamp(s.provenAt, zone))
    : s.kind === 'closed'
      ? null
      : s.takenBy
        ? COPY.takenBy(s.takenBy.name, stamp(s.takenBy.at, zone))
        : COPY.unanswered;

const lasted = (i: Incident, now: string) =>
  i.state.kind === 'closed'
    ? COPY.none
    : elapsed(between(i.since, i.state.kind === 'recovered' ? i.state.provenAt : now));

const openLabel: Record<IncidentState['kind'], string> = {
  open: COPY.openIncident,
  recovered: COPY.openProof,
  closed: COPY.openChange,
};

const isUnanswered = (i: Incident) => i.state.kind === 'open' && i.state.takenBy === null;

/** The alerts an incident's steps say were delivered, first sent first. */
const deliveredSteps = (d: IncidentDetail) =>
  d.steps.flatMap((s) => (s.to && s.result === 'delivered' ? [{ at: s.at, to: s.to }] : []));

/** The three tabs' links, the open one marked. */
export const tabLinks = (tab: AlertsTab, links: AlertsLinks) =>
  (['incidents', 'rules', 'sent'] as const).map((t) => ({
    label: COPY.tabs[t],
    href: links.tab[t],
    current: t === tab,
  }));

function frame(r: MonitoringRecords, tab: AlertsTab, links: AlertsLinks) {
  return {
    tabs: tabLinks(tab, links),
    test: { label: COPY.sendTest, said: COPY.testSaid },
    meta: [
      `${count(r.sitesWatched)} ${plural(r.sitesWatched, 'site', 'sites')} watched`,
      `alerts by ${byWords(r.channels)}`,
      COPY.urgentAtOnce,
    ].join(' · '),
  };
}

// ── the tabs ─────────────────────────────────────────────────────────────────────────────────

/** Incidents of the last WINDOW_DAYS days, and messages kept as long (Pro). */
export const WINDOW_DAYS = 90;

const inWindow = (at: string, r: MonitoringRecords) => {
  const days = calendarDays(at, r.now, r.zone);
  return days >= 0 && days <= WINDOW_DAYS;
};

const newestFirst =
  <T>(at: (x: T) => string) =>
  (a: T, b: T) =>
    Date.parse(at(b)) - Date.parse(at(a));

function incidentsTab(r: MonitoringRecords, links: AlertsLinks) {
  const { zone, now } = r;
  const all = [...r.incidents].sort(newestFirst((i) => i.since));
  // An open incident is listed however old it is.
  const shown = all.filter((i) => i.state.kind === 'open' || inWindow(i.since, r));
  const open = shown.filter((i) => i.state.kind === 'open');
  const waiting = open.filter((i) => i.level === 'urgent' && isUnanswered(i));
  const lead = waiting[0];
  const told = lead?.detail ? deliveredSteps(lead.detail)[0] : undefined;
  const { meta, ...rest } = frame(r, 'incidents', links);
  return {
    ...rest,
    tab: 'incidents' as const,
    head: {
      meta,
      title: [
        open.length ? COPY.openCount(open.length) : COPY.noneOpen,
        ...(lead
          ? [
              waiting.length === 1
                ? COPY.noAnswerFor(roughly(between(told?.at ?? lead.since, now)))
                : COPY.noAnswerMany(waiting.length),
            ]
          : []),
      ].join(' '),
      lead: lead
        ? [
            lead.detail
              ? `${lead.detail.problem} since ${stamp(lead.since, zone)}.`
              : `${lead.host}: ${lead.what}`,
            ...(told
              ? [
                  COPY.toldAndQuiet(
                    told.to.name,
                    inWords(told.to.by),
                    stampFrom(told.at, lead.since, zone),
                  ),
                ]
              : []),
          ].join(' ')
        : open.length
          ? COPY.openLead
          : COPY.quietLead,
      primary: lead
        ? { label: COPY.openUrgent, href: links.incident(lead.id) }
        : open[0]
          ? { label: COPY.openNewest, href: links.incident(open[0].id) }
          : null,
      verdicts: lead?.verdicts ?? [],
    },
    take: lead ? { label: COPY.onIt, said: COPY.onItSaid } : null,
    rows: shown.map(
      (i): IncidentRowView => ({
        key: i.id,
        opened: stamp(i.since, zone),
        level: LEVELS[i.level],
        host: i.host,
        what: i.what,
        state: STATES[i.state.kind],
        stateNote: stateNote(i.state, zone),
        told: i.told,
        lasted: lasted(i, now),
        open: { label: openLabel[i.state.kind], href: links.incident(i.id) },
        verdicts: i.verdicts,
      }),
    ),
    empty: COPY.listEmpty(WINDOW_DAYS),
    foot: shown.length
      ? `${COPY.grouping} ${COPY.showing(shown.length, all.length, WINDOW_DAYS)}`
      : COPY.grouping,
  };
}

function rulesTab(r: MonitoringRecords, links: AlertsLinks) {
  const { meta, ...rest } = frame(r, 'rules', links);
  const by = byWords(r.channels);
  const bounced = bouncedOf(r);
  return {
    ...rest,
    tab: 'rules' as const,
    head: {
      meta,
      title: COPY.rulesTitle(r.contact, by),
      lead: [
        COPY.rulesLead,
        ...(bounced.length
          ? [COPY.bouncedNote(bounced.length, dayDate(bounced[0]!.at, r.zone))]
          : []),
      ].join(' '),
      primary: { label: COPY.checkEmail, href: COPY.emailHref },
      verdicts: [],
    },
    rows: [
      {
        key: 'urgent',
        level: LEVELS.urgent,
        trigger: COPY.rules.urgent.trigger,
        how: COPY.rules.urgent.how(by),
        who: r.contact,
      },
      {
        key: 'worth_knowing',
        level: LEVELS.worth_knowing,
        trigger: COPY.rules.worthKnowing.trigger,
        how: COPY.rules.worthKnowing.how,
        who: r.contact,
      },
      {
        key: 'for_the_record',
        level: LEVELS.for_the_record,
        trigger: COPY.rules.forTheRecord.trigger,
        how: COPY.rules.forTheRecord.how,
        who: COPY.nobody,
      },
      {
        key: 'recovered',
        level: STATES.recovered,
        trigger: COPY.rules.recovered.trigger,
        how: COPY.rules.recovered.how,
        who: COPY.rules.recovered.who,
      },
    ],
    coming: COPY.coming.map((label) => ({ label, mark: COMING_SOON })),
  };
}

const keptMessages = (r: MonitoringRecords) =>
  r.sent.filter((m) => inWindow(m.at, r)).sort(newestFirst((m) => m.at));
const bouncedOf = (r: MonitoringRecords) =>
  keptMessages(r).filter((m) => m.by === 'Email' && m.result === 'bounced');

function sentTab(r: MonitoringRecords, links: AlertsLinks) {
  const { meta, ...rest } = frame(r, 'sent', links);
  const kept = keptMessages(r);
  const failed = kept.filter((m) => m.result === 'bounced');
  const last = failed[0];
  return {
    ...rest,
    tab: 'sent' as const,
    head: {
      meta,
      title: !kept.length
        ? COPY.sentNone
        : failed.length
          ? COPY.sentFailed(failed.length, kept.length)
          : COPY.sentAll(kept.length),
      lead: last
        ? COPY.lastFailed(inWords(last.by), last.to, stamp(last.at, r.zone))
        : COPY.sentLead,
      primary: last?.by === 'Email' ? { label: COPY.checkEmail, href: COPY.emailHref } : null,
      verdicts: [],
    },
    rows: kept.map(
      (m): SentRowView => ({
        key: m.id,
        at: stamp(m.at, r.zone),
        message: `${COPY.kinds[m.kind]}: ${m.message}`,
        to: m.to,
        by: m.by,
        result: RESULTS[m.result],
        resultNote: m.result === 'bounced' ? COPY.failedNote : null,
        verdicts: m.verdicts,
      }),
    ),
    empty: COPY.sentEmpty,
    foot: COPY.sentFoot(WINDOW_DAYS),
  };
}

/** The Alerts page with the monitoring UI on: one of its three tabs. */
export function alertsTabView(
  r: MonitoringRecords,
  shell: ShellView,
  tab: AlertsTab,
  links: AlertsLinks = ALERTS_LINKS,
): AlertsTabView {
  const view =
    tab === 'rules'
      ? rulesTab(r, links)
      : tab === 'sent'
        ? sentTab(r, links)
        : incidentsTab(r, links);
  return { ...view, shell };
}

/** The tab `?tab=` names; anything else, a repeated value included, is the incidents. */
export const tabOf = (q: string | string[] | undefined): AlertsTab =>
  q === 'rules' || q === 'sent' ? q : 'incidents';

// ── one incident ─────────────────────────────────────────────────────────────────────────────

/** The id of the "One next step" part, which "Open the fix" goes to until an incident names a fix. */
export const NEXT_STEP_ID = 'next-step';

/** One incident's page, or null when the account has no incident by that id. */
export function incidentView(
  r: MonitoringRecords,
  shell: ShellView,
  id: string,
  links: AlertsLinks = ALERTS_LINKS,
): IncidentView | null {
  const i = r.incidents.find((x) => x.id === id);
  if (!i) return null;
  const { zone, now } = r;
  const base = { shell, host: i.host, back: { label: COPY.back, href: links.tab.incidents } };
  const level = LEVELS[i.level].label;
  const d = i.detail;
  if (!d) {
    return {
      ...base,
      head: {
        meta: `${level} · since ${stamp(i.since, zone)}`,
        title: i.what,
        lead:
          [STATES[i.state.kind].label, stateNote(i.state, zone)].filter(Boolean).join('. ') + '.',
        primary: null,
        verdicts: i.verdicts,
      },
      controls: [],
      parts: [],
      robots: [],
      steps: [],
      empty: COPY.noParts,
    };
  }
  const told = deliveredSteps(d);
  const first = told[0];
  const open = i.state.kind === 'open';
  const end = i.state.kind === 'recovered' ? i.state.provenAt : now;
  return {
    ...base,
    head: {
      meta: `${level} · opened ${stamp(d.openedAt, zone)} · ${d.scope}`,
      title: open ? `${d.problem} for ${elapsed(between(i.since, end), 'long')}.` : i.what,
      lead: [
        COPY.started(stamp(i.since, zone)),
        ...(first
          ? [
              COPY.told(
                first.to.name,
                byWords(told.filter((t) => t.to.name === first.to.name).map((t) => t.to.by)),
                stampFrom(first.at, i.since, zone),
              ),
            ]
          : []),
        ...(isUnanswered(i)
          ? [COPY.unansweredYet]
          : [stateNote(i.state, zone)].flatMap((s) => (s ? [`${s}.`] : []))),
      ].join(' '),
      primary: open ? { label: COPY.openFix, href: `#${NEXT_STEP_ID}` } : null,
      verdicts: i.verdicts,
    },
    controls: open
      ? [
          { label: COPY.onIt, said: COPY.onItSaid },
          { label: COPY.intended, said: COPY.intendedSaid },
        ]
      : [],
    parts: [
      { key: 'changed', label: COPY.parts.changed, text: d.changed },
      { key: 'where', label: COPY.parts.where, text: d.where },
      { key: 'cause', label: COPY.parts.cause, text: d.cause },
      { key: NEXT_STEP_ID, label: COPY.parts.next, text: d.next },
      { key: 'tested', label: COPY.parts.tested, text: d.tested },
      { key: 'seen', label: COPY.parts.seen, text: d.seen },
    ],
    robots: d.robots
      ? [
          {
            label: COPY.before,
            at: stamp(d.robots.before.readAt, zone),
            lines: d.robots.before.lines,
          },
          {
            label: COPY.after,
            at: stamp(d.robots.after.readAt, zone),
            lines: d.robots.after.lines,
          },
        ]
      : [],
    steps: d.steps.map((s, n) => ({
      key: String(n),
      at: stampFrom(s.at, i.since, zone),
      what: s.what,
      to: s.to
        ? `${s.to.name}, by ${inWords(s.to.by)}`
        : s.result === 'still_open'
          ? COPY.nobody
          : COPY.nobodyYet,
      result: RESULTS[s.result],
    })),
    empty: null,
  };
}
