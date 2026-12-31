/**
 * The incident engine's decisions (issue #678). Pure: it takes what a look or a check left behind and
 * answers which incidents end and which causes are sighted. incident-functions.ts reads and stores.
 *
 * | Level            | What                                                                        |
 * | ---------------- | --------------------------------------------------------------------------- |
 * | `urgent`         | a search crawler blocked or refused on watched pages; a page losing over    |
 * |                  | half of its text                                                            |
 * | `worth_knowing`  | a grade letter moving; a proven fix reopening; one page changing for one    |
 * |                  | search crawler                                                              |
 * | `for_the_record` | a robots.txt change that moves no crawler on a watched page; any change for |
 * |                  | a training crawler                                                          |
 *
 * Orphan pages, and any change not in the table, are left to the old alerts.
 *
 * - A search crawler is any in the registry outside `ai_training`. A site with no watched page is
 *   judged on its home page.
 * - Search crawlers blocked together are one cause, so one rule makes one incident.
 * - An urgent change is judged again by each later read that still shows it, until an incident answers
 *   for it. That is how the next look decides after a confirm read that failed.
 * - A crawler let in opens no incident: it is on the Timeline, and it ends the open incident about it.
 * - 429s and pages that turn all our requests away (`OURS`) say nothing about a crawler.
 */
import { isAllowedByRobots } from '@crawlmouse/engine';
import { CRAWLER_REGISTRY_V2, stableId } from '@crawlmouse/engine/v2/pipeline';
import type { Change, Verdict } from '@crawlmouse/types/v2';
import { z } from 'zod';
import { OURS } from './daily-look';
import { buildFiveParts, howSeen, type FiveParts } from './five-parts';
import type { IncidentWhat } from './incident-sentence';
import type { Cause, Incident, Level } from './incidents';
import type { LookKind } from './look-store';
import { rulesOf } from './robots-hourly';
import { verdictClass, type VerdictClass } from './sentinel';
import type { PageState } from './watched-pages-look';

const TRAINING: ReadonlySet<string> = new Set(
  CRAWLER_REGISTRY_V2.filter((c) => c.group === 'ai_training').map((c) => c.token),
);
const TOKENS = CRAWLER_REGISTRY_V2.map((c) => c.token);

/** A page lost most of its text when it holds under this share of the words it had. */
const MOST_TEXT = 1 / 2;
export const lostMostText = (before: number, now: number): boolean => now < before * MOST_TEXT;

const BLOCKING: ReadonlySet<string> = new Set<VerdictClass>(['blocked', 'refused']);
/** Whether a verdict is the site blocking or refusing a crawler, robots.txt apart. */
export const blocksCrawler = (v: Verdict): boolean =>
  v !== 'disallowed_by_robots' && !OURS.has(v) && BLOCKING.has(verdictClass(v));

/** What a cause key holds, as a JSON list, so that a later read can ask whether it still stands. */
const CauseKeySchema = z.union([
  z.tuple([z.literal('blocked'), z.enum(['robots', 'page']), z.array(z.string()).min(1)]),
  /** The crawler that read the text (null: a browser), the words before, and the page. */
  z.tuple([z.literal('text'), z.string().nullable(), z.number(), z.string()]),
  /** A crawler, what it became, and where: `robots`, `site` or a page's path. */
  z.tuple([z.literal('moved'), z.string(), z.string(), z.string()]),
  z.tuple([z.literal('grade'), z.string(), z.string(), z.string()]),
  z.tuple([z.literal('fix'), z.string()]),
  z.tuple([z.literal('robots_edit'), z.string()]),
]);
export type CauseKey = z.infer<typeof CauseKeySchema>;

export function readCauseKey(key: string): CauseKey | null {
  try {
    return CauseKeySchema.safeParse(JSON.parse(key)).data ?? null;
  } catch {
    return null;
  }
}

/** What an urgent incident is about, from its cause key; null for a key that is not an urgent one's. */
export function whatOf(causeKey: string): IncidentWhat | null {
  const key = readCauseKey(causeKey);
  if (key?.[0] === 'text') return { condition: 'text_loss', page: key[3] };
  if (key?.[0] !== 'blocked') return null;
  const [first, ...more] = key[2];
  if (more.length === 0) return { condition: 'block', crawler: first! };
  return { condition: 'block', crawler: `${first} and ${more.length} more`, several: true };
}

/** What a confirm read looks for: every crawler named still blocked, or the text still gone. */
export type Condition =
  | { kind: 'blocked'; via: 'robots' | 'page'; uas: string[]; paths: string[] }
  | { kind: 'text'; ua: string | null; path: string; words: number };

/** A watched page as it was last read; a site with none has its home page, with no state. */
export interface WatchedState {
  path: string;
  state: PageState | null;
  readAt: string | null;
}

export interface CheckFacts {
  finishedAt: string;
  verdicts: Readonly<Record<string, Verdict>>;
  /** The words each identity read on each page tested; only of the check judged and the one before. */
  words: readonly { ua: string | null; path: string; words: number }[];
}

export interface Evidence {
  siteId: string;
  /** The site's changes, newest first, as `readEvents` gives them. */
  history: readonly Change[];
  /** The ids of those this look or check found. */
  own: ReadonlySet<string>;
  pages: readonly WatchedState[];
  /** Whether this look reads the watched pages, so that a block still there is seen again. */
  readsPages: boolean;
  /** The last robots.txt stored. `readAt` is null unless this look is the one that read it. */
  robots: { body: string; readAt: string | null };
  checks: ReadonlyMap<string, CheckFacts>;
  /** The check that finished, when one did. */
  checkId: string | null;
  /** The page the daily look reads for each template. */
  templates: ReadonlyMap<string, string>;
  /** Fixes proven fixed, and found again by the check their change names. */
  reopened: ReadonlySet<string>;
}

interface Found {
  change: Change;
  level: Level;
  key: CauseKey;
  /** What it is about: a newer change about the same thing replaces it. */
  topic: string;
  /** For a crawler's access: who, where (as in `moved`), and what it became. */
  access: { ua: string; scope: string; to: VerdictClass } | null;
  /** Pages it was seen on, when it names any. */
  paths: string[];
  /** A grade back up: no incident of its own when one answers for the grade. */
  restores: boolean;
}

const pathsOf = (e: Evidence): string[] => e.pages.map((p) => p.path);

/** The paths of `paths` that one crawler's rules, as `Allow:` and `Disallow:` lines, close to it. */
function closed(rules: readonly string[], ua: string, paths: readonly string[]): string[] {
  const of = (name: string) =>
    rules.filter((r) => r.startsWith(name)).map((r) => r.replace(name, ''));
  const group = { allow: of('Allow: '), disallow: of('Disallow: ') };
  return paths.filter((p) => !isAllowedByRobots({ sitemaps: [], rules: { '*': group } }, ua, p));
}

/** The paths of `paths` a robots.txt closes to a crawler. */
export const closedByRobots = (body: string, ua: string, paths: readonly string[]): string[] =>
  closed(rulesOf(body).get(ua) ?? [], ua, paths);

type Access = { ua: string; scope: string; to: VerdictClass; paths: string[]; urgent: boolean };

function access(change: Change, a: Access): Found {
  const { ua, scope, to } = a;
  const training = TRAINING.has(ua);
  const urgent = a.urgent && !training && BLOCKING.has(to);
  return {
    change,
    level: urgent ? 'urgent' : training || to === 'allowed' ? 'for_the_record' : 'worth_knowing',
    key: urgent
      ? ['blocked', scope === 'robots' ? 'robots' : 'page', [ua]]
      : ['moved', ua, to, scope],
    topic: `${ua} ${scope}`,
    access: { ua, scope, to },
    paths: a.paths,
    restores: false,
  };
}

function text(change: Change, ua: string | null, path: string, was: number, now: number): Found[] {
  if (!lostMostText(was, now)) return [];
  return [
    {
      change,
      level: ua !== null && TRAINING.has(ua) ? 'for_the_record' : 'urgent',
      key: ['text', ua, was, path],
      topic: `text ${ua ?? ''} ${path}`,
      access: null,
      paths: [path],
      restores: false,
    },
  ];
}

const lines = (c: Change) => ({ before: c.before ?? [], after: c.after ?? [] });

function robotsEdit(change: Change, went: readonly string[], came: readonly string[]): Found {
  const id = (a: readonly string[], b: readonly string[]) => stableId('robots_edit', said(a, b));
  const said = (a: readonly string[], b: readonly string[]) => JSON.stringify([a, b]);
  return {
    change,
    level: 'for_the_record',
    key: ['robots_edit', id(went, came)],
    topic: `robots_edit ${[said(went, came), said(came, went)].sort()[0]}`,
    access: null,
    paths: [],
    restores: false,
  };
}

/**
 * A look's robots.txt change. The row quotes the rules that went and came, and the stored file gives
 * the rest, whichever side of the change it holds.
 */
function robotsRow(c: Change, e: Evidence): Found[] {
  const { before: went, after: came } = lines(c);
  const stored = rulesOf(e.robots.body);
  const paths = pathsOf(e);
  let touched = false;
  const out = (c.ua === null ? TOKENS : [c.ua]).flatMap((ua) => {
    const rules = stored.get(ua) ?? [];
    const was = closed([...rules.filter((r) => !came.includes(r)), ...went], ua, paths);
    const now = closed([...rules.filter((r) => !went.includes(r)), ...came], ua, paths);
    const newly = now.filter((p) => !was.includes(p));
    if (newly.length === 0 && was.length === now.length) return [];
    touched = true;
    if (newly.length === 0 && now.length > 0) return [];
    const to = newly.length > 0 ? 'blocked' : 'allowed';
    return [access(c, { ua, scope: 'robots', to, paths: newly, urgent: true })];
  });
  if (!touched) return [robotsEdit(c, went, came)];
  // One rule for every crawler is told once, by the search crawlers it moved.
  const search = out.filter((f) => !TRAINING.has(f.access!.ua));
  return c.ua === null && search.length > 0 ? search : out;
}

/** Whether a class read on a page is robots.txt's doing: then it is robots.txt's cause, not the page's. */
const scopeOf = (e: Evidence, ua: string, path: string, to: string): string =>
  to === 'blocked' && closedByRobots(e.robots.body, ua, [path]).length > 0 ? 'robots' : path;

/** What a line names and what it became, either side of its last separator. */
const halves = (line: string, at: string): [string, string] => {
  const parts = line.split(at);
  const now = parts.pop() ?? '';
  return [parts.join(at), now];
};

/** A watched page's row: a line each for its status, its words and each crawler that moved. */
function pageRow(c: Change, e: Evidence): Found[] {
  const { before, after } = lines(c);
  return after.flatMap((line, i) => {
    const [field, now] = halves(line, ' ');
    if (field === 'words') {
      return text(c, null, c.where, Number(halves(before[i] ?? '', ' ')[1]), Number(now));
    }
    if (!TOKENS.includes(field)) return [];
    const to = now as VerdictClass;
    const scope = scopeOf(e, field, c.where, to);
    return [access(c, { ua: field, scope, to, paths: [c.where], urgent: true })];
  });
}

/** The daily look's row for one crawler: a line for each page template it moved on. */
function dailyRow(c: Change, e: Evidence): Found[] {
  const { before, after } = lines(c);
  const watched = pathsOf(e);
  const pathOf = (template: string) => e.templates.get(template) ?? template;
  return after.flatMap((line, i) => {
    const [template, now] = halves(line, ': ');
    const path = pathOf(template);
    if (c.subject === 'text_without_js') {
      const was = parseInt(halves(before[i] ?? '', ': ')[1], 10);
      return text(c, c.ua, path, was, parseInt(now, 10));
    }
    const to = now as VerdictClass;
    // One page nobody watches is one page changing; more than one is the crawler losing the site.
    const urgent = after.length > 1 || watched.includes(path);
    return [
      access(c, { ua: c.ua!, scope: scopeOf(e, c.ua!, path, to), to, paths: [path], urgent }),
    ];
  });
}

/** A check's row for one crawler, read from the two checks' verdicts. */
function checkRow(c: Change, e: Evidence): Found[] {
  const now = e.checks.get(c.check_id)?.verdicts[c.ua!];
  if (now === undefined || OURS.has(now)) return [];
  const to = verdictClass(now);
  const was = e.checks.get(c.previous_check_id ?? '')?.verdicts[c.ua!];
  const viaRobots = [now, was].includes('disallowed_by_robots');
  const scope = now === 'disallowed_by_robots' || (viaRobots && to === 'allowed');
  return [
    access(c, { ua: c.ua!, scope: scope ? 'robots' : 'site', to, paths: pathsOf(e), urgent: true }),
  ];
}

/** Whether a look recorded the robots.txt edit a check found, since the check before. */
function lookToldEdit(c: Change, e: Evidence): boolean {
  const since = e.checks.get(c.previous_check_id ?? '')?.finishedAt;
  return e.history.some(
    (x) =>
      isLookRobots(x) &&
      Date.parse(x.detected_at) <= Date.parse(c.detected_at) &&
      (since === undefined || Date.parse(x.detected_at) > Date.parse(since)),
  );
}
const isLookRobots = (c: Change): boolean =>
  c.look_id != null && c.subject === 'crawler_access' && c.evidence?.pointer === '/robots.txt';

/** The pages that lost their text between the two checks of a row that says a template did. */
function checkText(c: Change, e: Evidence): Found[] {
  const now = e.checks.get(c.check_id)?.words ?? [];
  const was = e.checks.get(c.previous_check_id ?? '')?.words ?? [];
  return was.flatMap((w) => {
    const n = w.ua === null ? now.find((x) => x.ua === null && x.path === w.path) : undefined;
    return n ? text(c, null, w.path, w.words, n.words) : [];
  });
}

const letter = (grade: string) => grade.charAt(0);

/** What one change comes to: nothing for one the engine leaves alone. */
function classify(c: Change, e: Evidence): Found[] {
  if (c.subject === 'orphans' || c.kind === 'baseline' || c.about_host != null) return [];
  if (c.subject === 'grade') {
    return c.grade_deltas.flatMap((g) => {
      const [from, to] = [letter(g.from_grade), letter(g.to_grade)];
      if (from === to) return [];
      return [
        {
          change: c,
          level: 'worth_knowing' as const,
          key: ['grade', g.grade, from, to] as CauseKey,
          topic: `grade ${g.grade}`,
          access: null,
          paths: [],
          restores: to < from,
        },
      ];
    });
  }
  const found =
    c.subject === 'page_state'
      ? pageRow(c, e)
      : c.subject === 'text_without_js'
        ? c.look_id != null
          ? dailyRow(c, e)
          : c.kind === 'opened'
            ? checkText(c, e)
            : []
        : c.subject !== 'crawler_access'
          ? []
          : isLookRobots(c)
            ? robotsRow(c, e)
            : c.look_id != null && c.ua !== null
              ? dailyRow(c, e)
              : c.ua !== null
                ? checkRow(c, e)
                : c.cause?.diff && !lookToldEdit(c, e)
                  ? [robotsEdit(c, c.cause.diff.removed, c.cause.diff.added)]
                  : [];
  if (found.length > 0 || c.fix_id === null || c.kind !== 'opened') return found;
  if (!e.reopened.has(c.fix_id)) return [];
  return [
    {
      change: c,
      level: 'worth_knowing',
      key: ['fix', c.fix_id],
      topic: `fix ${c.fix_id}`,
      access: null,
      paths: [],
      restores: false,
    },
  ];
}

/** The levels of one change, for a reader of the mapping alone. */
export const levelsOf = (c: Change, e: Evidence): Level[] => classify(c, e).map((f) => f.level);

const after = (a: string, b: string) => Date.parse(a) > Date.parse(b);

/**
 * Whether the engine has a cause for this check's change, so that the old alerts leave it to the
 * incidents (issue #703): one of its own, or for a robots.txt edit the one a look told first.
 */
export function hasCause(c: Change, e: Evidence): boolean {
  if (classify(c, e).length > 0) return true;
  const edit = c.subject === 'crawler_access' && c.look_id == null && c.ua === null;
  return edit && c.cause?.diff != null && lookToldEdit(c, e);
}

/** Whether what a change says is this incident's cause: a crawler's, a page's text, or its own key. */
function about(key: CauseKey, i: Incident): boolean {
  const k = readCauseKey(i.cause_key);
  if (key[0] === 'blocked') {
    return k?.[0] === 'blocked' && k[1] === key[1] && key[2].some((ua) => k[2].includes(ua));
  }
  if (key[0] === 'text') return k?.[0] === 'text' && k[1] === key[1] && k[3] === key[3];
  return i.cause_key === JSON.stringify(key);
}

/** Whether a change makes one of these incidents. */
export const madeOne = (c: Change, e: Evidence, incidents: readonly Incident[]): boolean =>
  classify(c, e).some((f) => incidents.some((i) => about(f.key, i)));

/** The change behind an incident: the newest about its cause, by when it was last seen. */
export function changeBehind(i: Incident, e: Evidence): Change | null {
  const seen = (c: Change) => !after(c.detected_at, i.last_seen_at);
  return e.history.find((c) => seen(c) && madeOne(c, e, [i])) ?? null;
}
const latest = (times: readonly string[]): string | null =>
  times.reduce<string | null>((a, b) => (a === null || after(b, a) ? b : a), null);

/** A page's class for a crawler, unless robots.txt is what blocks it there. */
const pageBlocks = (e: Evidence, p: WatchedState, ua: string): boolean => {
  const to = p.state?.crawlers[ua];
  return to !== undefined && BLOCKING.has(to) && scopeOf(e, ua, p.path, to) !== 'robots';
};

/** When a read after the change still showed it; null when none did, or none was taken. */
function stillAt(f: Found, e: Evidence): string | null {
  const check = e.checkId === null ? undefined : e.checks.get(e.checkId);
  const later = (at: string | null | undefined) =>
    at != null && after(at, f.change.detected_at) ? at : null;
  if (f.key[0] === 'text') {
    const [, ua, words, path] = f.key;
    const page = e.pages.find((p) => p.path === path);
    const now = ua === null ? page?.state?.words : null;
    const gone = e.readsPages && now != null && lostMostText(words, now);
    return gone ? later(page!.readAt) : null;
  }
  if (f.access === null) return null;
  const { ua, scope } = f.access;
  if (scope === 'robots') {
    const shut = closedByRobots(e.robots.body, ua, pathsOf(e)).length > 0;
    return shut ? later(e.robots.readAt) : null;
  }
  if (scope === 'site') {
    const v = check?.verdicts[ua];
    return v !== undefined && blocksCrawler(v) ? later(check!.finishedAt) : null;
  }
  const page = e.pages.find((p) => p.path === scope);
  return e.readsPages && page && pageBlocks(e, page, ua) ? later(page.readAt) : null;
}

/** When a successful read after the incident was last seen showed its condition gone; null if none did. */
function endedAt(i: Incident, e: Evidence, found: readonly Found[]): string | null {
  const key = readCauseKey(i.cause_key);
  if (key === null) return null;
  const since = (at: string | null | undefined) =>
    at != null && after(at, i.last_seen_at) ? at : null;
  const check = e.checkId === null ? undefined : e.checks.get(e.checkId);
  const newest = (topic: string) => found.find((f) => f.topic === topic);
  /** robots.txt as this look read it, or as a look's own change says it now is. */
  const robotsOpen = (ua: string): string | null => {
    if (e.robots.readAt !== null) {
      return closedByRobots(e.robots.body, ua, pathsOf(e)).length === 0 ? e.robots.readAt : null;
    }
    const f = newest(`${ua} robots`);
    return f?.access?.to === 'allowed' ? f.change.detected_at : null;
  };

  switch (key[0]) {
    case 'blocked': {
      const times = key[2].map((ua) => {
        if (key[1] === 'robots') return since(robotsOpen(ua));
        if (e.pages.some((p) => pageBlocks(e, p, ua))) return null;
        const mine = new Map<string, Found>();
        for (const f of found) {
          if (f.access?.ua !== ua || f.access.scope === 'robots') continue;
          if (!mine.has(f.topic)) mine.set(f.topic, f);
        }
        // Challenged is not let in, so it ends nothing.
        const shut = [...mine.values()].filter((f) => f.access!.to !== 'allowed');
        const v = check?.verdicts[ua];
        const open = v !== undefined && verdictClass(v) === 'allowed';
        if (open && shut.every((f) => !after(f.change.detected_at, check!.finishedAt))) {
          return since(check!.finishedAt);
        }
        return shut.length > 0
          ? null
          : since(latest([...mine.values()].map((f) => f.change.detected_at)));
      });
      return times.includes(null) ? null : latest(times as string[]);
    }
    case 'text': {
      const [, ua, words, path] = key;
      const page = e.pages.find((p) => p.path === path);
      const read = page?.state;
      if (ua === null && read && read.words !== null && (read.status ?? 0) < 400) {
        const at = lostMostText(words, read.words) ? null : since(page!.readAt);
        if (at !== null) return at;
      }
      const tested = check?.words.find((w) => w.ua === ua && w.path === path);
      return tested && !lostMostText(words, tested.words) ? since(check!.finishedAt) : null;
    }
    case 'moved': {
      const [, ua, to, scope] = key;
      const f = newest(`${ua} ${scope}`);
      const told = f && f.access!.to !== to ? since(f.change.detected_at) : null;
      if (told !== null) return told;
      if (scope === 'robots' && to === 'blocked') return since(robotsOpen(ua));
      const v = scope === 'site' ? check?.verdicts[ua] : undefined;
      if (v === undefined || OURS.has(v) || verdictClass(v) === 'unknown') return null;
      return verdictClass(v) === to ? null : since(check!.finishedAt);
    }
    case 'grade': {
      const f = newest(`grade ${key[1]}`);
      if (!f) return null;
      const now = f.key[3] as string;
      const back = key[2] < key[3] ? now <= key[2] : now >= key[2];
      return back ? since(f.change.detected_at) : null;
    }
    case 'fix': {
      const c = e.history.find((x) => x.fix_id === key[1]);
      return c?.kind === 'resolved' ? since(c.detected_at) : null;
    }
    case 'robots_edit': {
      const own = found.find((f) => f.key[0] === 'robots_edit' && f.key[1] === key[1]);
      const f = own && newest(own.topic);
      return f && f.key[1] !== key[1] ? since(f.change.detected_at) : null;
    }
  }
}

export interface Sight {
  cause: Cause;
  at: string;
  parts: FiveParts;
  /** What the confirm read of an urgent one looks for; null for the other levels. */
  condition: Condition | null;
  /** The newest change it rests on. */
  change: Change;
}

export interface Plan {
  recover: { id: string; at: string }[];
  /** A grade that moved on: the newer move takes the incident's place. */
  supersede: { id: string; at: string }[];
  sight: Sight[];
}

/** Whether an incident already answers for something seen at `since`: open, accepted, or ended since. */
const answers = (i: Incident, since: string): boolean =>
  i.closed_at === null || i.close_reason === 'accepted' || !after(since, i.closed_at);

/** What a look or a check comes to, given every incident the site has had. */
export function decide(e: Evidence, incidents: readonly Incident[]): Plan {
  const found = e.history.flatMap((c) => classify(c, e));
  const plan: Plan = { recover: [], supersede: [], sight: [] };
  const ending = new Set<string>();
  for (const i of incidents) {
    if (i.closed_at !== null) continue;
    const at = endedAt(i, e, found);
    if (at === null) continue;
    ending.add(i.id);
    plan.recover.push({ id: i.id, at });
  }

  const cause = (key: CauseKey, level: Level): Cause => ({
    site_id: e.siteId,
    cause_key: JSON.stringify(key),
    level,
  });
  /** Seen again: the open incident keeps its own key and level. */
  const again = (i: Incident, f: Found, at: string) => {
    if (i.closed_at !== null || ending.has(i.id)) return;
    const key = readCauseKey(i.cause_key)!;
    const { site_id, cause_key, level } = i;
    const seen = { cause: { site_id, cause_key, level }, at, parts: partsOf(key, [f], e) };
    plan.sight.push({ ...seen, condition: conditionOf(key, [f], e), change: f.change });
  };

  const seen = new Set<string>();
  const blocked = { robots: [] as Found[], page: [] as Found[] };
  const times = new Map<Found, string>();
  for (const f of found) {
    if (seen.has(f.topic)) continue;
    seen.add(f.topic);
    // A crawler let in is no problem to open: the recoveries above ended the incident about it, if any.
    if (f.access?.to === 'allowed') continue;
    // An hourly look is a whole day's, so a later read of it may show again what an earlier one found.
    const still = f.level === 'urgent' ? stillAt(f, e) : null;
    const at = still ?? (e.own.has(f.change.id) ? f.change.detected_at : null);
    if (at === null) continue;
    const since = f.change.detected_at;
    const { key } = f;

    if (key[0] === 'blocked') {
      const known = incidents.find((i) => {
        const k = readCauseKey(i.cause_key);
        const names = k?.[0] === 'blocked' && k[1] === key[1] && k[2].includes(key[2][0]!);
        return names && answers(i, since);
      });
      if (known) again(known, f, at);
      else {
        times.set(f, at);
        blocked[key[1]].push(f);
      }
      continue;
    }
    if (key[0] === 'text') {
      const known = incidents.find((i) => {
        const k = readCauseKey(i.cause_key);
        return k?.[0] === 'text' && k[1] === key[1] && k[3] === key[3] && answers(i, since);
      });
      if (known) {
        again(known, f, at);
        continue;
      }
    }
    if (key[0] === 'grade') {
      for (const i of incidents) {
        const k = readCauseKey(i.cause_key);
        if (i.closed_at !== null || ending.has(i.id) || k?.[0] !== 'grade') continue;
        if (k[1] === key[1] && k[3] !== key[3] && after(since, i.last_seen_at)) {
          plan.supersede.push({ id: i.id, at });
        }
      }
    }
    if (f.restores) {
      // What it puts right began at the change before it, which an incident may have answered for.
      const began = found.find((x) => x.topic === f.topic && after(since, x.change.detected_at));
      const from = began?.change.detected_at ?? since;
      if (incidents.some((i) => sameGrade(i, f) && answers(i, from))) continue;
    }
    const mine = cause(key, f.level);
    const ended = incidents.some(
      (i) => i.cause_key === mine.cause_key && i.closed_at !== null && answers(i, since),
    );
    if (ended) continue;
    const condition = f.level === 'urgent' ? conditionOf(key, [f], e) : null;
    plan.sight.push({ cause: mine, at, parts: partsOf(key, [f], e), condition, change: f.change });
  }

  for (const via of ['robots', 'page'] as const) {
    const group = blocked[via];
    if (group.length === 0) continue;
    const uas = [...new Set(group.map((f) => f.access!.ua))].sort();
    const key: CauseKey = ['blocked', via, uas];
    plan.sight.push({
      cause: cause(key, 'urgent'),
      at: latest(group.map((f) => times.get(f)!))!,
      parts: partsOf(key, group, e),
      condition: conditionOf(key, group, e),
      change: group[0]!.change,
    });
  }
  return plan;
}

/** Whether an incident is about another move of the grade `f` says is back. */
function sameGrade(i: Incident, f: Found): boolean {
  const k = readCauseKey(i.cause_key);
  if (k?.[0] !== 'grade' || i.cause_key === JSON.stringify(f.key)) return false;
  return f.key[0] === 'grade' && k[1] === f.key[1];
}

function conditionOf(key: CauseKey, group: readonly Found[], e: Evidence): Condition | null {
  if (key[0] === 'text') return { kind: 'text', ua: key[1], path: key[3], words: key[2] };
  if (key[0] !== 'blocked') return null;
  const paths = [...new Set(group.flatMap((f) => f.paths))];
  return {
    kind: 'blocked',
    via: key[1],
    uas: [...key[2]],
    paths: paths.length > 0 ? paths : pathsOf(e),
  };
}

const LISTED = 5;
const list = (items: readonly string[]): string => {
  const shown = items.filter((_, i) => i < LISTED);
  const rest = items.length - shown.length;
  if (rest > 0) return `${shown.join(', ')} and ${rest} more`;
  return shown.length < 2
    ? shown.join('')
    : `${shown.filter((_, i) => i < shown.length - 1).join(', ')} and ${shown.at(-1)}`;
};
const GRADES: Readonly<Record<string, string>> = {
  technical_seo: 'Technical SEO',
  ai_readability: 'AI readability',
};
const BECAME: Readonly<Record<string, string>> = {
  blocked: 'is blocked from',
  refused: 'is refused',
  challenged: 'is challenged on',
};

/** The five parts, each built from what the change and the reads say. */
function partsOf(key: CauseKey, group: readonly Found[], e: Evidence): FiveParts {
  const { change } = group[0]!;
  const paths = [...new Set(group.flatMap((f) => f.paths))];
  const pages = paths.length > 0 ? list(paths) : change.where;
  const found = change.cause?.text;
  const twice = group[0]!.level === 'urgent' ? ', twice, two minutes apart' : '';
  switch (key[0]) {
    case 'blocked': {
      const [, via, uas] = key;
      const rule = (change.after ?? change.cause?.diff?.added ?? []).find((l) =>
        /^disallow:/i.test(l),
      );
      const who = list(uas);
      const are = uas.length === 1 ? 'is' : 'are';
      return buildFiveParts(
        via === 'robots'
          ? {
              what_changed: `${who} ${are} blocked by robots.txt`,
              where: pages,
              likely_cause: rule
                ? `robots.txt now says "${rule}" for ${who}`
                : (found ?? 'A rule in robots.txt disallows these pages'),
              next_step: `Remove the robots.txt rule that disallows ${who}`,
              what_tested: `robots.txt, for ${who} on ${pages}${twice}`,
            }
          : {
              what_changed: `${who} ${are} blocked or refused by the site`,
              where: pages,
              likely_cause: found ?? 'A firewall or server rule turns this crawler away',
              next_step: `Allow ${who} in your firewall or CDN`,
              what_tested: `${pages}, asked for as ${who}${twice}`,
            },
      );
    }
    case 'text': {
      const [, ua, words, path] = key;
      const as = ua ?? 'a browser without JavaScript';
      return buildFiveParts({
        what_changed: `${path} lost most of its text: it had ${words} words`,
        where: path,
        likely_cause: found ?? 'The page was emptied, or its text now needs JavaScript to appear',
        next_step: `Open ${path} with JavaScript off and put its text back in the HTML`,
        what_tested: `${path}, read as ${as}${twice}`,
      });
    }
    case 'moved': {
      const [, ua, to, scope] = key;
      const page = scope === 'robots' || scope === 'site' ? 'the site' : scope;
      return buildFiveParts({
        what_changed: `${ua} ${BECAME[to] ?? 'changed on'} ${page}`,
        where: scope === 'robots' ? 'robots.txt' : pages,
        likely_cause:
          found ??
          (scope === 'robots'
            ? 'A rule in robots.txt changed'
            : 'The site answers this crawler differently'),
        next_step: `Check that you meant to treat ${ua} this way`,
        what_tested: scope === 'robots' ? `robots.txt, for ${ua}` : `${pages}, asked for as ${ua}`,
      });
    }
    case 'grade': {
      const [, grade, from, to] = key;
      const name = GRADES[grade] ?? grade;
      return buildFiveParts({
        what_changed: `${name} moved from ${from} to ${to}`,
        where: change.where,
        likely_cause: found ?? 'The pages changed between the two audits',
        next_step: to > from ? `Open the ${name} fixes and start with the first` : 'Nothing to do',
        what_tested: `${change.pages_affected} pages, compared with the audit before`,
      });
    }
    case 'fix':
      return buildFiveParts({
        what_changed: `A problem that was fixed is back: ${change.summary}`,
        where: change.where,
        likely_cause: found ?? 'A later change to the site undid the fix',
        next_step: 'Open the fix and apply it again',
        what_tested: `${change.pages_affected} pages, with the test that proved the fix`,
      });
    case 'robots_edit':
      return buildFiveParts({
        what_changed: 'robots.txt changed, and no crawler gained or lost a watched page',
        where: 'robots.txt',
        likely_cause: found ?? 'Someone edited robots.txt',
        next_step: 'Nothing, if you made this change',
        what_tested: `robots.txt, for ${TOKENS.length} crawlers on ${list(pathsOf(e))}`,
      });
  }
}

const SOURCE_OF_LOOK: Readonly<Record<Exclude<LookKind, 'manual_look'>, string>> = {
  daily_look: 'daily_look',
  hourly_robots_day: 'hourly_robots_read',
  deploy_look: 'deploy_look',
  rival_look: 'rival_look',
};
export const MANUAL_LOOK_SEEN = 'You pressed Check now';

/**
 * How a change was seen, in words. A row with no source is told by its look's kind. Null, so the line
 * is left out, when neither says or the source has no label.
 */
export function seenBy(change: Pick<Change, 'source' | 'look_id'>, kind: LookKind | null) {
  if (change.source != null) return howSeen(change);
  if (change.look_id == null || kind === null) return null;
  return kind === 'manual_look' ? MANUAL_LOOK_SEEN : howSeen({ source: SOURCE_OF_LOOK[kind] });
}
