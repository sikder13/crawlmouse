/**
 * The Timeline of one site (issue #696): what each day's watch found, a row a day, as a view model.
 * Pure: it reads nothing, and the caller passes one site's records, which its viewer may read. Days
 * and times are the account's zone's.
 *
 * - A day is unchanged only when a look of it succeeded. A day with no look, or whose looks failed or
 *   were refused, is not checked.
 * - `readEvents` limits the events to the plan's history. Looks are held to the same start here.
 * - What a site's first full audit found is where its history starts from, not a change (issue #807).
 * - Text quoted from the site (summaries, robots.txt lines) is passed on as strings, never as markup.
 */
import { VerdictSchema, type Change, type CheckStatus } from '@crawlmouse/types/v2';
import { z } from 'zod';
import type { Tier } from '../../entitlement-v2';
import { TIMELINE_COPY as COPY } from '../copy/timeline';
import { calendarDays, dayDate, hourMinuteZoned, listOf, sameDay } from '../format';
import { howSeen } from '../monitor/five-parts';
import type { LookKind, LookResult } from '../monitor/look-store';
import { verdictClass, WORST, type VerdictClass } from '../monitor/sentinel';
import type { MemberDelivery } from '../record/read-deliveries';
import { AGENCY_HISTORY_MONTHS, historyStart, PRO_HISTORY_DAYS } from '../record/read-events';
import type { StatusLineView } from './status-line';
import type { TimelineDay, TimelineLine } from './timeline-day';

const DAY_MS = 86_400_000;
/** How many days the crawler strip shows. */
export const STRIP_DAYS = 30;

/** The columns of `public.looks` the Timeline reads. */
export interface TimelineLook {
  id: string;
  kind: LookKind;
  started_at: string;
  finished_at: string | null;
  outcome: LookResult['outcome'];
  read_count: number;
  failed_count: number;
  /**
   * Each crawler's access by its name (`StoredAccess` in ../monitor/look-store.ts): a class, a verdict,
   * or when robots.txt alone was read to let it in or shut it out; any other value reads as not checked.
   * Null on a look that says nothing of a crawler, and on those stored before looks wrote it. A look
   * that failed can hold one: what robots.txt declares.
   */
  crawler_access: Readonly<Record<string, unknown>> | null;
}

/** The columns of `public.checks` the crawler strip reads. */
export interface TimelineCheck {
  id: string;
  site_id: string;
  status: CheckStatus;
  finished_at: string | null;
  /** `Check.crawlers` as stored. */
  crawlers: unknown;
}

/**
 * A change as a signed-in member may read it: `subject` and `fix_id` are not in the client's column
 * grant on `public.changes`.
 */
export type TimelineEvent = Omit<Change, 'subject' | 'fix_id'>;

export interface TimelineInput {
  /** What `readEvents` answered. */
  events: readonly TimelineEvent[];
  looks: readonly TimelineLook[];
  /** The site's full checks of the strip's days; none where the strip is not drawn. */
  checks?: readonly TimelineCheck[];
  deliveries: readonly MemberDelivery[];
  plan: Tier;
  /** The account's time zone. */
  zone: string;
  now: string;
}

/** A row of the shared table, and in words what found its changes, then the day's other looks. */
export interface TimelineRow extends TimelineDay {
  seenBy: readonly string[];
}

export type StripAccess = Exclude<VerdictClass, 'unknown'> | 'not_checked';

export interface CrawlerStrip {
  crawler: string;
  /** The rows' days, the newest STRIP_DAYS of them; oldest first, today last. Each is its day's worst. */
  days: { day: string; access: StripAccess }[];
  /** The newest result, which a day's worst can differ from; null where no day has one. */
  latest: { day: string; access: StripAccess } | null;
}

export interface RobotsBeforeAfter {
  /** "Sun 27 Dec": the day the change was found. */
  day: string;
  at: string;
  /** The most any of the changes is worth. */
  level: TimelineDay['level'];
  /** One for each crawler whose rules changed; `crawler` is null when every crawler's did alike. */
  changes: {
    key: string;
    crawler: string | null;
    before: readonly string[];
    after: readonly string[];
  }[];
}

export type TimelineState =
  /** Checked today, and nothing changed. */
  | 'unchanged'
  /** Something changed today. */
  | 'changed'
  /** No earlier day is recorded, or today was the site's first full audit and nothing changed. */
  | 'first'
  | 'unchecked'
  | 'free';

export interface TimelineView {
  state: TimelineState;
  head: { title: string; body: string };
  rows: TimelineRow[];
  /** How many days the rows show, as the history sentence says it. */
  daysShown: number;
  strip: CrawlerStrip[];
  /**
   * When the looks' results start, that the strip's are full audits' alone, or that there is none; null
   * when the looks' fill the strip.
   */
  stripStart: string | null;
  robots: RobotsBeforeAfter | null;
  /** What the plan keeps; null on Free, which keeps none. */
  history: string | null;
}

/** What one look or check says of one crawler, and when. */
interface Said {
  at: string;
  crawler: string;
  access: StripAccess;
  /** Read in robots.txt alone, which does not say whether a firewall lets the crawler in. */
  declared: boolean;
}

/** One day's records, before they are worded. */
interface Day {
  /** Newest first; the id settles one instant. */
  events: TimelineEvent[];
  /** What succeeded on the day: the looks, and when each last did. */
  read: { look: TimelineLook; at: string }[];
  /** What the day's looks say of each crawler. */
  said: Said[];
  /** A look that found a change ended on this day. */
  changed: boolean;
}

const time = (ts: string) => Date.parse(ts);
const endOf = (l: TimelineLook) => l.finished_at ?? l.started_at;
const latest = (times: readonly string[]): string | null =>
  times.reduce<string | null>((a, b) => (a === null || time(b) > time(a) ? b : a), null);

/**
 * When a look is known to have read the site; none when it failed or was refused, or looked at a
 * competitor. The hourly robots.txt reads share one row for each UTC day, which can fall on two of the
 * account's days: both ends count when no read failed, and only the last read when it is known to have
 * succeeded.
 */
function readTimes(l: TimelineLook, zone: string): string[] {
  if (l.kind === 'rival_look' || l.outcome === 'failed' || l.outcome === 'refused') return [];
  const end = endOf(l);
  if (l.kind !== 'hourly_robots_day') return [end];
  if (l.read_count <= l.failed_count) return [];
  if (l.failed_count === 0) return sameDay(l.started_at, end, zone) ? [end] : [l.started_at, end];
  return l.outcome === 'unchanged' || sameDay(l.started_at, end, zone) ? [end] : [];
}

/** The date `ago` days before `now`'s date in the zone, as "Sun 27 Dec". */
function dayNamer(now: string, zone: string): (ago: number) => string {
  // Counted on the calendar, not in hours: a day can be 23 or 25 hours long.
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(now));
  const midnight = Date.parse(`${today}T00:00:00.000Z`);
  return (ago) => dayDate(new Date(midnight - ago * DAY_MS).toISOString(), 'UTC');
}

/** How many of the zone's days before `now` a record is; one a moment ahead of `now` is today's. */
const daysAgo = (ts: string, { now, zone }: Pick<TimelineInput, 'now' | 'zone'>) =>
  Math.max(0, calendarDays(ts, now, zone));

/**
 * Each day from the first recorded to today, by how many days ago it was; today is the first. `least` is
 * how many there are at the least.
 */
function daysOf(input: TimelineInput, least = 1): Day[] {
  const { events, looks, zone } = input;
  const ago = (ts: string) => daysAgo(ts, input);
  const found = new Map<number, Day>();
  const at = (n: number): Day => {
    const day = found.get(n) ?? { events: [], read: [], said: [], changed: false };
    found.set(n, day);
    return day;
  };
  at(0);
  for (const e of events) at(ago(e.detected_at)).events.push(e);
  for (const l of looks) {
    if (l.kind === 'rival_look') continue;
    const day = at(ago(endOf(l)));
    // An hourly change always has its own event, on the day it was read.
    if (l.outcome === 'changed' && l.kind !== 'hourly_robots_day') day.changed = true;
    for (const t of readTimes(l, zone)) at(ago(t)).read.push({ look: l, at: t });
    // The hourly reads' one row can fall on two days, so each read it names goes to its own.
    for (const s of saidByLook(l)) at(ago(s.at)).said.push(s);
  }
  for (const day of found.values()) {
    day.events.sort(
      (a, b) =>
        time(b.detected_at) - time(a.detected_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  }
  return Array.from({ length: Math.max(least, ...[...found.keys()].map((n) => n + 1)) }, (_, n) =>
    at(n),
  );
}

/** A finding of the site's first full audit: it names its check, and no check before it. */
const isFirstFinding = (e: TimelineEvent) => e.check_id !== null && e.previous_check_id === null;
/** The day's changes: its events but for what the first full audit found. */
const laterThanFirst = (d: Day) => d.events.filter((e) => !isFirstFinding(e));
const isChanged = (d: Day) => d.changed || laterThanFirst(d).length > 0;
/** When the day was last seen to be read, or null when it was not checked. */
const checkedAt = (d: Day) =>
  latest([...d.read.map((r) => r.at), ...d.events.map((e) => e.detected_at)]);

// ── the row ──────────────────────────────────────────────────────────────────────────────────

const LOOK_SOURCE: Record<Exclude<LookKind, 'manual_look'>, string> = {
  daily_look: 'daily_look',
  hourly_robots_day: 'hourly_robots_read',
  deploy_look: 'deploy_look',
  rival_look: 'rival_look',
};
const kindLabel = (kind: LookKind) =>
  kind === 'manual_look' ? COPY.manualLook : howSeen({ source: LOOK_SOURCE[kind] });

type KindOf = (lookId: string) => LookKind | undefined;

/**
 * How one event was seen; a source with no label says nothing, not even its evidence. A full audit
 * writes no source and no look on its rows, only its check.
 */
function seenOf(
  e: TimelineEvent,
  kindOf: KindOf,
): { by: string | null; evidence: TimelineDay['seen'] } {
  const kind = e.source == null && e.look_id ? kindOf(e.look_id) : undefined;
  const audited = e.source == null && !e.look_id && e.check_id !== null;
  const by = kind ? kindLabel(kind) : howSeen(audited ? { source: 'full_audit' } : e);
  if (e.source != null && by === null) return { by, evidence: [] };
  return { by, evidence: e.evidence ? [e.evidence.class] : [] };
}

const isHourly = (e: TimelineEvent, kindOf: KindOf) =>
  e.source === 'hourly_robots_read' ||
  (e.source == null && !!e.look_id && kindOf(e.look_id) === 'hourly_robots_day');

const RANK: Record<TimelineDay['level'], number> = {
  urgent: 3,
  worth_knowing: 2,
  for_the_record: 1,
  recovered: 0,
};

const highest = (levels: readonly TimelineDay['level'][]) =>
  levels.reduce((a, b) => (RANK[b] > RANK[a] ? b : a));

/** What an event is worth: what its incident's messages said, else its own severity. */
function levelOf(e: TimelineEvent, deliveries: readonly MemberDelivery[]): TimelineDay['level'] {
  if (e.kind === 'resolved') return 'recovered';
  const told = e.incident_id
    ? deliveries.find((d) => d.incident_id === e.incident_id && d.message_kind !== 'recovered')
    : undefined;
  if (told) return told.level;
  return e.severity === 'bad'
    ? 'urgent'
    : e.severity === 'warn'
      ? 'worth_knowing'
      : 'for_the_record';
}

/** How many alike a day has before one sentence stands for them all. */
const GROUP_FROM = 3;

/** One sentence and when it was so; those of one `key` are alike but for their time. */
interface Told {
  key: string;
  at: string;
  text: string;
}

/**
 * The sentences in their order, with GROUP_FROM or more of one key as the one `sum` makes of them, where
 * the first of them stood. Fewer stay as they are.
 */
function grouped<T extends Told>(
  items: readonly T[],
  sum: (own: readonly T[]) => string,
): TimelineLine[] {
  const keys = new Map<string, T[]>();
  for (const i of items) keys.set(i.key, [...(keys.get(i.key) ?? []), i]);
  return items.flatMap((i): TimelineLine[] => {
    const own = keys.get(i.key)!;
    if (own.length < GROUP_FROM) return [{ text: i.text }];
    if (own[0] !== i) return [];
    const all = { label: COPY.showAll(own.length), lines: own.map((o) => o.text) };
    return [{ text: sum(own), all }];
  });
}

/** The lines as a cell holds them: `lines` only where one stands for several. */
const cellOf = (lines: readonly TimelineLine[], between: string) => ({
  text: lines.map((l) => l.text).join(between),
  lines: lines.some((l) => l.all) ? lines : undefined,
});

/** "robots.txt rules for GPTBot changed", and what changed of them ("1 rule added, 1 removed"). */
const ROBOTS_SAID = /^(robots\.txt rules for .+ changed): (.+)$/s;

/** What a day's changes are, one sentence each: a robots.txt change of one crawler's rules is alike. */
function changesOf(
  events: readonly TimelineEvent[],
  kindOf: KindOf,
  clock: (ts: string) => string,
): TimelineLine[] {
  const items = events.map((e) => {
    const [, what = null, each = null] = ROBOTS_SAID.exec(e.summary) ?? [];
    const at = e.detected_at;
    const text = isHourly(e, kindOf) ? COPY.readAt(e.summary, clock(at)) : e.summary;
    return { key: what ?? e.summary, at, text, what, each };
  });
  return grouped(items, (own) => {
    const { key, what, each } = own[0]!;
    const last = clock(latest(own.map((i) => i.at))!);
    if (what === null) return COPY.foundTimes(key, own.length, last);
    const alike = own.every((i) => i.each === each);
    return COPY.changedTimes(what, own.length, alike ? each : null, last);
  });
}

/** Everyone a message reached: by the changes' own record, and the messages sent on the day. */
function toldOf(
  events: readonly TimelineEvent[],
  sent: readonly MemberDelivery[],
  all: readonly MemberDelivery[],
  stamp: (ts: string) => string,
): TimelineLine[] {
  const message = (who: string | null, by: string, at: string) => ({
    key: JSON.stringify([who, by]),
    at,
    text: COPY.sentTo(who, by, stamp(at)),
    who,
    by,
  });
  // One message can tell of several changes, each of which records it.
  const recorded = new Map<string, ReturnType<typeof message>>();
  for (const e of events) {
    const n = e.notified;
    if (!n) continue;
    // A message the deliveries record already, with whom it reached, is not said twice.
    const channels = n.channels.filter(
      (c) => !all.some((d) => e.incident_id && d.incident_id === e.incident_id && d.channel === c),
    );
    if (channels.length === 0) continue;
    const by = channels.map((c) =>
      c === 'slack' && n.slack_channel
        ? `${COPY.channels.slack} ${n.slack_channel}`
        : COPY.channels[c],
    );
    const m = message(null, listOf(by), n.sent_at);
    recorded.set(`${m.key} ${time(m.at)}`, m);
  }
  const items = [
    ...sent.map((d) => message(d.destination_label, COPY.channels[d.channel], d.sent_at!)),
    ...recorded.values(),
  ];
  if (items.length === 0) return [{ text: COPY.nothingSent }];
  const lines = grouped(items, (own) =>
    COPY.sentTimes(own[0]!.who, own[0]!.by, own.length, stamp(latest(own.map((i) => i.at))!)),
  );
  // Two messages to one address in one minute read alike, and are said once.
  return lines.filter((l, i) => l.all || lines.findIndex((o) => o.text === l.text) === i);
}

// ── the strip and robots.txt ─────────────────────────────────────────────────────────────────

const CLASSES: ReadonlySet<unknown> = new Set<StripAccess>([
  'allowed',
  'blocked',
  'challenged',
  'refused',
]);

function accessOf(value: unknown): StripAccess {
  if (CLASSES.has(value)) return value as StripAccess;
  const verdict = VerdictSchema.safeParse(value);
  const read = verdict.success ? verdictClass(verdict.data) : 'unknown';
  return read === 'unknown' ? 'not_checked' : read;
}

const Reads = z.tuple([z.iso.datetime(), z.iso.datetime()]).optional();
const Declared = z.object({ allowed: Reads, blocked: Reads });

/** What a look says of each crawler: at its end, or when robots.txt was first and last read so. */
function saidByLook(l: TimelineLook): Said[] {
  return Object.entries(l.crawler_access ?? {}).flatMap(([crawler, stored]): Said[] => {
    const { data } = Declared.safeParse(stored);
    if (!data) return [{ at: endOf(l), crawler, access: accessOf(stored), declared: false }];
    return (['allowed', 'blocked'] as const).flatMap((access) =>
      (data[access] ?? []).map((at) => ({ at, crawler, access, declared: true })),
    );
  });
}

const CheckedCrawler = z.object({ ua: z.string(), verdict: z.unknown() });

/** What a full check says of each crawler it measured; nothing for one that did not end with results. */
function saidByCheck(c: TimelineCheck): Said[] {
  const at = c.finished_at;
  if ((c.status !== 'finished' && c.status !== 'partial') || at === null) return [];
  return (Array.isArray(c.crawlers) ? c.crawlers : []).flatMap((stored): Said[] => {
    const { data } = CheckedCrawler.safeParse(stored);
    const access = accessOf(data?.verdict);
    return data && access !== 'not_checked'
      ? [{ at, crawler: data.ua, access, declared: false }]
      : [];
  });
}

/**
 * The day the looks' crawler results start: the first of `days` with a look that says. A full check
 * is not one of them: where no look says, a day the drawn `strip` has checked is a full check's, and
 * that is said instead. Null when the results go back to the strip's first day or further.
 */
function stripStartOf(
  days: readonly Day[],
  strip: readonly CrawlerStrip[],
  name: (ago: number) => string,
): string | null {
  const recorded = days.flatMap((d, ago) =>
    d.said.some((s) => s.access !== 'not_checked') ? [ago] : [],
  );
  const first = recorded.at(-1);
  if (first === undefined) {
    const audited = strip.some((c) => c.days.some((d) => d.access !== 'not_checked'));
    return audited ? COPY.strip.fromAudits : COPY.strip.notStarted;
  }
  return first < STRIP_DAYS - 1 ? COPY.strip.starts(name(first)) : null;
}

/** What the strip's full checks say, by how many days ago; a check older than the strip is left out. */
const checksOf = (input: TimelineInput): { ago: number; said: Said[] }[] =>
  (input.checks ?? [])
    .map((c) => ({ ago: c.finished_at ? daysAgo(c.finished_at, input) : 0, said: saidByCheck(c) }))
    .filter((c) => c.said.length > 0 && c.ago < STRIP_DAYS);

/** How long before a measured block robots.txt may have been read to say it, and still be its cause. */
const ROBOTS_BLOCK_MS = DAY_MS;

/**
 * One crawler's results that count, oldest first. "Allowed" in robots.txt alone does not undo a worse
 * answer the site itself gave, unless robots.txt was read to block the crawler then too.
 */
function counted(said: readonly Said[]): Said[] {
  let measured: Said | null = null;
  let shutAt = -Infinity;
  return [...said]
    .sort((a, b) => time(a.at) - time(b.at))
    .filter((s) => {
      if (s.access === 'not_checked') return false;
      if (!s.declared) measured = s;
      else if (s.access === 'blocked') shutAt = time(s.at);
      else if (measured && measured.access !== 'allowed') {
        return measured.access === 'blocked' && shutAt >= time(measured.at) - ROBOTS_BLOCK_MS;
      }
      return true;
    });
}

/**
 * Each crawler's access on each of the rows' days, the newest STRIP_DAYS of them: the worst any look or
 * full check of the day found, so a crawler shut out at one read shows it. No day takes another's.
 */
function stripOf(
  days: readonly Day[],
  checks: ReturnType<typeof checksOf>,
  input: TimelineInput,
  name: (ago: number) => string,
): CrawlerStrip[] {
  const shown = Array.from({ length: Math.min(STRIP_DAYS, days.length) }, (_, n) => n).reverse();
  const said = [...shown.flatMap((n) => days[n]!.said), ...checks.flatMap((c) => c.said)];
  return [...new Set(said.map((s) => s.crawler))].sort().map((crawler) => {
    const own = counted(said.filter((s) => s.crawler === crawler));
    const found = own.map((s) => ({ ago: daysAgo(s.at, input), access: s.access }));
    const last = found.at(-1);
    return {
      crawler,
      days: shown.map((n) => ({
        day: name(n),
        access:
          WORST.find((w) => found.some((f) => f.ago === n && f.access === w)) ?? 'not_checked',
      })),
      latest: last ? { day: name(last.ago), access: last.access } : null,
    };
  });
}

/** The lines as they were and are; the cause's diff only for a row that holds neither. */
const linesOf = (e: TimelineEvent) =>
  e.before == null && e.after == null
    ? { before: e.cause?.diff?.removed ?? [], after: e.cause?.diff?.added ?? [] }
    : { before: e.before ?? [], after: e.after ?? [] };

/** The newest robots.txt change that quotes a line, for every crawler it was found for. */
function robotsOf(
  days: readonly Day[],
  name: (ago: number) => string,
  stamp: (ts: string) => string,
  sent: readonly MemberDelivery[],
): RobotsBeforeAfter | null {
  const quoting = (d: Day) =>
    d.events
      .filter((e) => e.where.startsWith('robots.txt'))
      .map((e) => ({ e, ...linesOf(e) }))
      .filter((c) => c.before.length + c.after.length > 0);
  for (const [ago, day] of days.entries()) {
    const found = quoting(day);
    const newest = found[0]?.e.detected_at;
    if (newest === undefined) continue;
    const together = found.filter((c) => time(c.e.detected_at) === time(newest));
    return {
      day: name(ago),
      at: stamp(newest),
      level: highest(together.map((c) => levelOf(c.e, sent))),
      changes: together.map(({ e, before, after }) => ({
        key: e.id,
        crawler: e.ua,
        before,
        after,
      })),
    };
  }
  return null;
}

// ── the page ─────────────────────────────────────────────────────────────────────────────────

/** The input with looks held to where the plan's history starts. */
function kept(input: TimelineInput): TimelineInput {
  const since = historyStart(input.plan, new Date(input.now));
  return since === null
    ? { ...input, events: [], looks: [] }
    : { ...input, looks: input.looks.filter((l) => time(endOf(l)) >= since.getTime()) };
}

const historyOf = (plan: Exclude<Tier, 'free'>, shown: number): string =>
  plan === 'pro'
    ? COPY.proHistory(shown, PRO_HISTORY_DAYS)
    : COPY.agencyHistory(shown, AGENCY_HISTORY_MONTHS);

function headOf(
  days: readonly Day[],
  name: (ago: number) => string,
): Pick<TimelineView, 'state' | 'head'> {
  const today = days[0]!;
  const checked = checkedAt(today) !== null;
  const { head } = COPY;
  if (isChanged(today)) {
    return {
      state: 'changed',
      head: { title: head.changed.title(laterThanFirst(today).length), body: head.changed.body },
    };
  }
  // Nothing changed, so each event of today is a finding of the first check.
  if (today.events.length > 0) {
    return {
      state: 'first',
      head: {
        title: head.firstCheck.title(today.events.length),
        body: days.length === 1 ? head.first.checked : head.firstCheck.body,
      },
    };
  }
  if (days.length === 1) {
    return {
      state: 'first',
      head: {
        title: head.first.title,
        body: checked ? head.first.checked : head.first.unchecked,
      },
    };
  }
  if (!checked) {
    const last = days.findIndex((d) => checkedAt(d) !== null);
    return {
      state: 'unchecked',
      head: {
        title: head.unchecked.title,
        body: last === -1 ? COPY.neverChecked : COPY.lastChecked(name(last)),
      },
    };
  }
  const last = days.findIndex(isChanged);
  return {
    state: 'unchanged',
    head: {
      title: head.unchanged.title,
      body: last === -1 ? COPY.noChangeShown : COPY.lastChange(name(last)),
    },
  };
}

export function timelineView(input: TimelineInput): TimelineView {
  const { plan, zone, now, deliveries } = input;
  if (plan === 'free') {
    const { title, body } = COPY.head.free;
    return {
      state: 'free',
      head: { title, body: body(PRO_HISTORY_DAYS) },
      rows: [],
      daysShown: 0,
      strip: [],
      stripStart: null,
      robots: null,
      history: null,
    };
  }
  const { looks } = input;
  const checks = checksOf(input);
  // One range for the rows and the strip: back to the first look, change or full check.
  const days = daysOf(kept(input), Math.max(1, ...checks.map((c) => c.ago + 1)));
  const name = dayNamer(now, zone);
  const clock = (ts: string) => hourMinuteZoned(ts, zone);
  const kinds = new Map(looks.map((l) => [l.id, l.kind]));
  const kindOf: KindOf = (id) => kinds.get(id);
  // A test message tells nobody of anything.
  const sent = deliveries.filter((d) => d.status === 'sent' && d.message_kind !== 'test');

  const rows = days.map((d, ago): TimelineRow => {
    const day = name(ago);
    // A message sent on another date than its row's says which.
    const stamp = (ts: string) =>
      calendarDays(ts, now, zone) === ago ? clock(ts) : `${clock(ts)} on ${dayDate(ts, zone)}`;
    const told = cellOf(
      toldOf(
        d.events,
        sent.filter((x) => Math.max(0, calendarDays(x.sent_at!, now, zone)) === ago),
        sent,
        stamp,
      ),
      '; ',
    );
    const base = { day, told: told.text, ...(told.lines && { toldLines: told.lines }) };
    const readBy = [...new Set(d.read.flatMap((r) => kindLabel(r.look.kind) ?? []))];
    if (d.events.length > 0) {
      const seen = d.events.map((e) => seenOf(e, kindOf));
      const changed = cellOf(changesOf(d.events, kindOf, clock), '. ');
      return {
        ...base,
        level: highest(d.events.map((e) => levelOf(e, sent))),
        result: isChanged(d) ? COPY.results.changed : COPY.results.firstCheck,
        changed: changed.text,
        ...(changed.lines && { changedLines: changed.lines }),
        seen: [...new Set(seen.flatMap((s) => s.evidence))],
        // The day's other looks too: a deploy check that found nothing still ran.
        seenBy: [...new Set([...seen.flatMap((s) => s.by ?? []), ...readBy])],
      };
    }
    if (d.changed) {
      return {
        ...base,
        level: 'for_the_record',
        result: COPY.results.changed,
        changed: COPY.changeElsewhere,
        seen: [],
        seenBy: readBy,
      };
    }
    const checked = d.read.length > 0;
    return {
      ...base,
      // Not checked has a shape of its own, so it is not taken for unchanged.
      level: checked ? 'for_the_record' : 'worth_knowing',
      result: checked ? COPY.results.unchanged : COPY.results.unchecked,
      changed: checked ? COPY.noChange : COPY.noLook,
      seen: [],
      seenBy: readBy,
    };
  });

  // Ninety days back from midday touch 91 dates.
  const daysShown = plan === 'pro' ? Math.min(rows.length, PRO_HISTORY_DAYS) : rows.length;
  const strip = stripOf(days, checks, input, name);
  return {
    ...headOf(days, name),
    rows,
    daysShown,
    strip,
    stripStart: stripStartOf(days, strip, name),
    robots: robotsOf(days, name, clock, sent),
    history: historyOf(plan, daysShown),
  };
}

/**
 * The status line in one sentence, for `StatusLine` to draw: an open incident first, then whether
 * today was checked. Null on Free, which is not watched.
 */
export function timelineStatus(
  input: TimelineInput,
  openIncidents: number,
  href: { timeline: string; incident: string; checkNow: string },
): StatusLineView | null {
  if (input.plan === 'free') return null;
  const { status } = COPY;
  if (openIncidents > 0) {
    return {
      state: 'urgent',
      sentence: status.incident(openIncidents),
      action: { label: status.openIncident, href: href.incident },
    };
  }
  const today = daysOf(kept(input))[0]!;
  const at = checkedAt(today);
  if (at === null) {
    return {
      state: 'unchecked',
      sentence: status.unchecked,
      action: { label: status.checkNow, href: href.checkNow },
    };
  }
  const clock = hourMinuteZoned(at, input.zone);
  const found = today.events.length;
  return {
    state: 'unchanged',
    sentence: isChanged(today)
      ? status.changedQuietly(clock)
      : found > 0
        ? status.firstCheck(clock, found)
        : status.unchanged(clock),
    action: { label: status.openTimeline, href: href.timeline },
  };
}
