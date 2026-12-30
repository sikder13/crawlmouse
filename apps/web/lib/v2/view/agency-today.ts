/**
 * The Today board as data (issue #647): every client site in one table, the ones that need the reader
 * first. Pure over `TodayClient` rows: the account's own (`lib/v2/monitor/today-clients.ts`), or the
 * previews' from `lib/fixtures/v2/today.ts`.
 *
 * Every count and sentence is worked out from the rows. A site whose last look was missed, or that no
 * look has read, is "Not checked": it is never counted or shown as unchanged, whatever was true before.
 */
import type { Verdict } from '@crawlmouse/types/v2';
import { TODAY_COPY as COPY } from '../copy/agency-today';
import { calendarDays, dayDate, dayDateTime, hourMinute, hourMinuteZoned, listOf } from '../format';
import { capitalise, count, numberWord, plural } from '../words';
import { EVERY_CLIENT_HREF } from './account-actions';
import type { ShellView } from './account-shell';
import type { HeadlineAction } from './dashboard-pro';

/**
 * What a look found different: a crawler's access, the words a page gave one, or a stored record's own
 * sentence. The stored records do not hold the counts the first two are written from.
 */
export type TodayFinding =
  | {
      kind: 'access';
      crawlers: readonly string[];
      /** Which rule stops them: the verdict the word "blocked" rests on (FACTS I2). */
      verdict: Extract<Verdict, 'disallowed_by_robots' | 'blocked_by_ua_rule'>;
      /** Where the crawlers' answers show up: "ChatGPT search". */
      surface: string;
      pages: number;
      watched: number;
    }
  | {
      kind: 'words';
      path: string;
      crawler: string;
      before: { words: number; at: string };
      after: { words: number; at: string };
    }
  | {
      kind: 'recorded';
      text: string;
      /** The verdicts a "blocked" in `text` rests on (FACTS I2); none where the record names none. */
      verdicts: readonly Verdict[];
    };

/** Why a look read nothing, where the site gave no status. */
export type MissedWhy = keyof typeof COPY.missed;

/** Why a site has no recent look that ended. */
export type NoLookWhy = 'paused' | 'first_soon' | 'none_yet' | 'stopped';

export interface TodayClient {
  id: string;
  host: string;
  /**
   * The last look: read, or missed; or none, because none has run or none runs now. A manual look is
   * never the missed one. `tries` and `next` are said only where they are known.
   */
  look:
    | { outcome: 'read'; at: string }
    | { outcome: 'missed'; at: string; status: number; tries?: number; next?: string }
    | { outcome: 'missed'; at: string; why: MissedWhy }
    | { outcome: 'none'; why: NoLookWhy; last: string | null };
  /** The site's open change, if it has one; `changed` where nothing has decided its level. */
  open: {
    severity: 'urgent' | 'changed' | 'worth_knowing';
    since: string;
    finding: TodayFinding;
  } | null;
  /** A change the last look saw end. */
  recovery: {
    at: string;
    since: string;
    finding: Extract<TodayFinding, { kind: 'access' | 'recorded' }>;
  } | null;
  /** When anything last changed on the site; null where no change is recorded. */
  lastChangeAt: string | null;
  /** Who was told, as a sentence. */
  told: string;
  /**
   * What the row offers, or null for nothing; no `href` where its page is not built, and the control
   * is then disabled.
   */
  action: { label: string; href: string | null } | null;
  /** Whether the reader may ask for a look of the site now; left out where nothing can be asked for. */
  mayLook?: boolean;
}

/** A result pill's state: each one draws a glyph beside its word (rule 7). */
type ResultState = 'ok' | 'warn' | 'bad' | 'unverified';

export type TodayGroup =
  | 'urgent'
  | 'changed'
  | 'worth_knowing'
  | 'recovered'
  | 'not_checked'
  | 'unchanged';

/** The board's order: what needs the reader, then what is worth knowing, then the quiet rows. */
export const TODAY_ORDER: readonly TodayGroup[] = [
  'urgent',
  'changed',
  'worth_knowing',
  'recovered',
  'not_checked',
  'unchanged',
];

export interface TodayRowView {
  key: string;
  group: TodayGroup;
  host: string;
  result: { state: ResultState; label: string };
  what: string;
  /** The verdicts `what` rests its "blocked" on. */
  verdicts: Verdict[];
  since: string;
  told: string;
  action: { label: string; href: string | null } | null;
  /** The site a "Check now" on this row looks at; null where the row has none. */
  look: { siteId: string } | null;
}

export interface TodayHeadline {
  situation: string;
  meta: string;
  title: string;
  lead: string;
  actions: HeadlineAction[];
  evidence: null;
}

export interface TodayView {
  shell: ShellView;
  headline: TodayHeadline;
  verdicts: Verdict[];
  table: { title: string; summary: string; rows: TodayRowView[] };
  everyClient: { label: string; href: string };
}

/**
 * Which group a site is in. An open change stays first even when its last look was missed: it is not
 * known to be over. Then the look that read nothing, before anything an earlier look had found.
 */
export function todayGroup(c: TodayClient): TodayGroup {
  if (c.open) return c.open.severity;
  if (c.look.outcome !== 'read') return 'not_checked';
  if (c.recovery) return 'recovered';
  return 'unchanged';
}

const PILL: Record<TodayGroup, { state: ResultState; label: string }> = {
  urgent: { state: 'bad', label: COPY.results.changed },
  changed: { state: 'warn', label: COPY.results.changed },
  worth_knowing: { state: 'warn', label: COPY.results.changed },
  recovered: { state: 'ok', label: COPY.results.recovered },
  not_checked: { state: 'unverified', label: COPY.results.not_checked },
  unchanged: { state: 'ok', label: COPY.results.unchanged },
};

const RULE = {
  disallowed_by_robots: 'blocked by robots.txt',
  blocked_by_ua_rule: 'blocked by a rule',
} as const;

const days = (n: number) => `${count(n)} ${plural(n, 'day', 'days')}`;

function findingText(f: TodayFinding, zone: string): string {
  if (f.kind === 'recorded') return f.text;
  if (f.kind === 'access') {
    const are = plural(f.crawlers.length, 'is', 'are');
    return `${listOf(f.crawlers)} ${are} ${RULE[f.verdict]} on ${count(f.pages)} of ${count(f.watched)} watched pages.`;
  }
  return `${f.path} gave ${f.crawler} ${count(f.before.words)} words on ${dayDate(f.before.at, zone)} and ${count(f.after.words)} on ${dayDate(f.after.at, zone)}.`;
}

/** What the last scheduled look says of a site it did not read; null where it read it. */
function unreadText({ look }: TodayClient, zone: string): string | null {
  if (look.outcome === 'read') return null;
  if (look.outcome === 'none')
    return COPY.noLook[look.why](look.last === null ? null : dayDateTime(look.last, zone));
  const at = hourMinuteZoned(look.at, zone);
  if ('why' in look) return COPY.missed[look.why](at);
  const { status, tries, next } = look;
  const to =
    tries === undefined
      ? ''
      : ` to ${tries === 1 ? 'our one try' : `all ${count(tries)} of our tries`}`;
  const then = next === undefined ? '' : ` Next look ${hourMinuteZoned(next, zone)}.`;
  return `The site answered ${status}${to} at ${at}.${then}`;
}

function whatText(c: TodayClient, group: TodayGroup, now: string, zone: string): string {
  const { look } = c;
  const unread = unreadText(c, zone);
  if (c.open) {
    const missed =
      look.outcome === 'missed' ? `The ${hourMinuteZoned(look.at, zone)} look was missed.` : unread;
    return [findingText(c.open.finding, zone), missed].filter(Boolean).join(' ');
  }
  if (unread !== null) return unread;
  if (group === 'recovered') {
    const { finding: f, since, at } = c.recovery!;
    const lasted = calendarDays(since, at, zone);
    const time = lasted < 1 ? 'less than a day' : days(lasted);
    if (f.kind === 'recorded') return `${f.text} It lasted ${time}.`;
    const are = plural(f.crawlers.length, 'is', 'are');
    return `${listOf(f.crawlers)} ${are} allowed on ${count(f.pages)} of ${count(f.watched)} watched pages again. Blocked for ${time}.`;
  }
  if (c.lastChangeAt === null) return COPY.noChange;
  const quiet = calendarDays(c.lastChangeAt, now, zone);
  return quiet < 1 ? 'Nothing since yesterday.' : `Nothing for ${days(quiet)}.`;
}

/** When the row's state began; null where there is no such time: no look yet, or no change yet. */
function sinceOf(c: TodayClient, group: TodayGroup): string | null {
  if (c.open) return c.open.since;
  if (group === 'not_checked') return c.look.outcome === 'none' ? c.look.last : c.look.at;
  if (group === 'recovered') return c.recovery!.at;
  return c.lastChangeAt;
}

const verdictsOf = (f: TodayFinding | null): Verdict[] =>
  f?.kind === 'access' ? [f.verdict] : f?.kind === 'recorded' ? [...f.verdicts] : [];

function rowOf(c: TodayClient, now: string, zone: string): TodayRowView {
  const group = todayGroup(c);
  const finding = c.open?.finding ?? (group === 'recovered' ? c.recovery!.finding : null);
  const since = sinceOf(c, group);
  return {
    key: c.id,
    group,
    host: c.host,
    result: PILL[group],
    what: whatText(c, group, now, zone),
    verdicts: verdictsOf(finding),
    since:
      since === null
        ? COPY.noSince
        : group === 'unchanged'
          ? dayDate(since, zone)
          : dayDateTime(since, zone),
    told: c.told,
    action: c.action,
    look: group === 'not_checked' && c.mayLook === true ? { siteId: c.id } : null,
  };
}

/** "a", "a and b", "a, b, and c": clauses, with the comma before "and" the board writes. */
const CLAUSES = new Intl.ListFormat('en-US', { style: 'long', type: 'conjunction' });

/** "One client has a smaller change, one recovered, and one was not checked." */
function restSentence(n: Record<TodayGroup, number>): string | null {
  const said: [number, string][] = [
    [n.changed, 'changed'],
    [n.worth_knowing, plural(n.worth_knowing, 'has a smaller change', 'have a smaller change')],
    [n.recovered, 'recovered'],
    [n.not_checked, plural(n.not_checked, 'was not checked', 'were not checked')],
  ];
  const parts = said
    .filter(([k]) => k > 0)
    // The first clause names what is counted; the rest lean on it.
    .map(([k, does], i) =>
      [numberWord(k), i === 0 ? plural(k, 'client', 'clients') : null, does]
        .filter(Boolean)
        .join(' '),
    );
  return parts.length ? `${capitalise(CLAUSES.format(parts))}.` : null;
}

function firstSentence(c: TodayClient, zone: string): string {
  const { finding, since } = c.open!;
  if (finding.kind === 'access')
    return `${c.host} has been blocked in ${finding.surface} since ${dayDateTime(since, zone)}.`;
  return `${c.host}: ${findingText(finding, zone)}`;
}

/** The part of the day it is on the zone's clock: morning before 12:00, evening from 18:00. */
export function partOfDay(now: string, zone: string): string {
  const hour = Number(hourMinute(now, zone).split(':')[0]);
  return hour < 12 ? 'this morning' : hour < 18 ? 'this afternoon' : 'this evening';
}

/**
 * What needs the reader. Where nothing is urgent, it says so only when each change has a level and at
 * least one site was looked at: a change with no level may be urgent.
 */
function titleOf(
  total: number,
  n: Record<TodayGroup, number>,
  when: string,
  neverLooked: boolean,
): string {
  const clients = `${count(total)} ${plural(total, 'client', 'clients')}`;
  if (neverLooked) return COPY.neverLooked(total === 1 ? 'your client' : `your ${clients}`);
  const quiet =
    total === 1
      ? `Your client does not need you ${when}.`
      : `None of your ${clients} needs you ${when}.`;
  const need =
    n.urgent === 0
      ? n.changed > 0
        ? `${count(n.changed)} of ${clients} changed in the last day.`
        : quiet
      : `${count(n.urgent)} of ${clients} ${plural(n.urgent, 'needs', 'need')} you ${when}.`;
  const same = n.unchanged
    ? ` ${count(n.unchanged)} ${plural(n.unchanged, 'is', 'are')} unchanged.`
    : '';
  return need + same;
}

function sortedClients(clients: readonly TodayClient[]): TodayClient[] {
  // A site with no time to sort by goes last in its group.
  const at = (c: TodayClient) => {
    const since = sinceOf(c, todayGroup(c));
    return since === null ? Number.MAX_SAFE_INTEGER : Date.parse(since);
  };
  return [...clients].sort((a, b) => {
    const [ga, gb] = [todayGroup(a), todayGroup(b)];
    return (
      TODAY_ORDER.indexOf(ga) - TODAY_ORDER.indexOf(gb) ||
      // Within a group the longest-standing first; unchanged sites by name.
      (ga === 'unchanged' ? 0 : at(a) - at(b)) ||
      a.host.localeCompare(b.host)
    );
  });
}

/** The board's rows alone, in its order: what For agencies shows of the example clients. */
export const todayRows = (
  clients: readonly TodayClient[],
  { now, zone }: { now: string; zone: string },
): TodayRowView[] => sortedClients(clients).map((c) => rowOf(c, now, zone));

/** `shell` is the page's own frame; the rest is read from the rows, on the account's clock. */
export function agencyTodayView(
  clients: readonly TodayClient[],
  shell: ShellView,
  { now, zone }: { now: string; zone: string },
): TodayView {
  const everyClient = { label: COPY.everyClient, href: EVERY_CLIENT_HREF };
  const meta = dayDate(now, zone);
  if (clients.length === 0) {
    return {
      shell,
      headline: {
        situation: 'today-none',
        meta,
        title: COPY.none.title,
        lead: COPY.none.lead,
        actions: [{ label: COPY.none.action, href: EVERY_CLIENT_HREF, primary: true }],
        evidence: null,
      },
      verdicts: [],
      table: { title: COPY.tableLabel, summary: COPY.none.table, rows: [] },
      everyClient,
    };
  }

  const sorted = sortedClients(clients);
  const n = Object.fromEntries(
    TODAY_ORDER.map((g) => [g, sorted.filter((c) => todayGroup(c) === g).length]),
  ) as Record<TodayGroup, number>;
  const urgent = sorted.find((c) => todayGroup(c) === 'urgent') ?? null;
  const rows = sorted.map((c) => rowOf(c, now, zone));
  const summary: [TodayGroup, string][] = [
    ['urgent', 'urgent'],
    ['changed', 'changed'],
    ['worth_knowing', 'worth knowing'],
    ['recovered', 'recovered'],
    ['not_checked', 'not checked'],
    ['unchanged', 'unchanged'],
  ];
  // The title already counts the changes with no level when nothing is urgent.
  const rest = restSentence(urgent ? n : { ...n, changed: 0 });
  const lead = [urgent ? firstSentence(urgent, zone) : null, rest].filter(Boolean);
  const neverLooked = clients.every(
    (c) => !c.open && c.look.outcome === 'none' && c.look.last === null,
  );

  return {
    shell,
    headline: {
      situation: urgent ? 'today-urgent' : 'today-quiet',
      meta,
      title: titleOf(clients.length, n, partOfDay(now, zone), neverLooked),
      lead: neverLooked
        ? COPY.neverLookedLead
        : lead.length
          ? lead.join(' ')
          : n.changed > 0
            ? COPY.changedLead
            : 'Every client site was looked at, and nothing changed.',
      actions:
        urgent?.action?.href != null
          ? [
              {
                label: urgent.action.label,
                href: urgent.action.href,
                primary: true,
                context: `for ${urgent.host}, the first in the list`,
              },
            ]
          : [],
      evidence: null,
    },
    verdicts: urgent ? rows[0]!.verdicts : [],
    table: {
      title:
        clients.length === 1
          ? 'Your client'
          : `All ${count(clients.length)} clients, the ones that need you first`,
      summary: summary
        .filter(([g]) => n[g] > 0)
        .map(([g, label]) => `${count(n[g])} ${label}`)
        .join(' · '),
      rows,
    },
    everyClient,
  };
}
