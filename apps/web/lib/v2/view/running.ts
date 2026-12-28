import type { CheckPhase, CrawlState } from '../progress';
import { PHASES } from '../progress';
import { runLayoutInput } from './run-map';
import { BIG_AUDITS_AT_ONCE } from '../pipeline/big-audits';
import { SITEMAP_URL_CAP } from '../sitemap-cap';
import { numberWord } from '../words';

/**
 * The words of the running check (Running 3, note 031: the design file's `words()` and `side()`),
 * read from the stream's state. Every count and path is the state's own; nothing is estimated.
 */

/** Each step's name in the strip under the map, and in "Step 3 of 6 · Every page". */
export const RUN_STEPS: Record<CheckPhase, string> = {
  robots_and_sitemap: 'robots.txt and sitemap',
  homepage: 'Homepage',
  crawl: 'Every page',
  crawler_tests: 'AI crawler tests',
  without_js: 'Text without JavaScript',
  grading: 'Grades',
};

/** The line under the heading while a step is under way. */
export const RUN_LINES: Record<CheckPhase, string> = {
  robots_and_sitemap: 'Reading robots.txt and the sitemap.',
  homepage: 'Fetching the homepage as a browser.',
  crawl: 'Following every internal link from the homepage.',
  crawler_tests:
    'Asking for a sample of these pages as each AI crawler. Their answers are in the result.',
  without_js: 'Measuring how much text arrives without JavaScript.',
  grading: 'Working out the two grades.',
};

const ROBOTS: Record<NonNullable<NonNullable<CrawlState['discovery']>['robots_txt']>, string> = {
  found: 'robots.txt found',
  not_found: 'No robots.txt',
  unreadable: 'robots.txt could not be read',
};

/** How long without a page coming back before the slow line shows: three empty reads of the stream. */
export const SLOW_AFTER_MS = 10_000;

/** "audit" for a visitor who is not signed in, "check" for an account's site. */
export type RunNoun = 'audit' | 'check';

export interface RunWords {
  eyebrow: string;
  heading: string;
  line: string;
  /** Said only when no page has come back for SLOW_AFTER_MS while pages are being read. */
  slow: string | null;
}

export const count = (n: number): string => n.toLocaleString('en-US');

/** "0:47", "2:11", "12:05". */
export const runClock = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** The step the check is on: the latest that has started. Null before the first starts. */
export function currentStep(state: CrawlState): CheckPhase | null {
  let at: CheckPhase | null = null;
  for (const s of state.steps) if (s.state !== 'next') at = s.phase;
  return at;
}

/** When the last page read for the map came back, on the stream's clock; null before the first. */
function lastReadAt(state: CrawlState): number | null {
  for (let i = state.fetches.length - 1; i >= 0; i--) {
    const f = state.fetches[i]!;
    if (f.purpose === 'crawl') return f.at_ms;
  }
  return null;
}

/** What discovery found, as one clause: "robots.txt found, 214 URLs in the sitemap". */
function discoveryClause(d: NonNullable<CrawlState['discovery']>): string | null {
  const parts: string[] = [];
  if (d.robots_txt !== null) parts.push(ROBOTS[d.robots_txt]);
  if (d.sitemap_urls !== null) {
    const n = d.sitemap_urls;
    // Discovery stops reading at the cap, so at the cap the count is what it read, not the sitemap's.
    // The words name the sitemap: how many pages the crawl reads is a limit of its own, and lower.
    parts.push(
      n >= SITEMAP_URL_CAP
        ? `${count(n)} sitemap addresses read, as many as an audit reads from a sitemap`
        : `${count(n)} ${n === 1 ? 'URL' : 'URLs'} in the sitemap`,
    );
  }
  return parts.length === 0 ? null : parts.join(', ');
}

/**
 * `place`: a queued big audit's place in line, as the page last read it. It is said only before the
 * first step: once the stream shows one, the check has started and the page's reading is old.
 */
export function runWords(
  state: CrawlState,
  host: string,
  noun: RunNoun,
  place: number | null = null,
): RunWords {
  const end = runClock(state.elapsed_ms);
  if (state.ended === 'finished') {
    return {
      eyebrow: 'Finished',
      heading: `The ${noun} of ${host} finished in ${end}.`,
      line: 'The result is ready.',
      slow: null,
    };
  }
  if (state.ended === 'partial') {
    // The stream does not say why it is partial (the page cap, the time or the site), so neither does
    // this; the result names the reason from `coverage.stopped` (S-511).
    return {
      eyebrow: 'Finished, partly',
      heading: `The ${noun} of ${host} finished, partly, in ${end}.`,
      line: 'The map shows every page we read.',
      slow: null,
    };
  }
  if (state.ended === 'failed') {
    return {
      eyebrow: 'Stopped',
      heading: `The ${noun} of ${host} stopped before it could finish.`,
      line: 'The map shows every page we read.',
      slow: null,
    };
  }
  if (state.waiting_since_ms !== null) {
    // What discovery found is said while the check waits (CC-42A decisions 4 and 5).
    const found = state.discovery ? discoveryClause(state.discovery) : null;
    return {
      eyebrow: 'In line',
      heading: `${host} starts in a moment.`,
      line: `Waiting for a free crawler: ${runClock(state.elapsed_ms - state.waiting_since_ms)} so far.${found ? ` ${found}.` : ''}`,
      slow: null,
    };
  }
  const step = currentStep(state);
  if (step === null && place !== null) {
    return {
      eyebrow: 'In line',
      heading: `${host} has not started yet.`,
      line: `Number ${count(place)} in line. At most ${numberWord(BIG_AUDITS_AT_ONCE)} large ${noun}s run at once, and this one starts by itself when its turn comes. Large ${noun}s usually take 20 to 60 minutes each.`,
      slow: null,
    };
  }
  if (step === null) {
    return {
      eyebrow: 'Starting',
      heading: `Checking ${host}`,
      line: RUN_LINES.robots_and_sitemap,
      slow: null,
    };
  }
  let line = RUN_LINES[step];
  if ((step === 'robots_and_sitemap' || step === 'homepage') && state.discovery) {
    const found = discoveryClause(state.discovery);
    if (found) line = step === 'homepage' ? `${line} ${found}.` : `${found}.`;
  }
  let slow: string | null = null;
  const last = lastReadAt(state);
  if ((step === 'crawl' || step === 'homepage') && last !== null) {
    const quiet = state.elapsed_ms - last;
    if (quiet >= SLOW_AFTER_MS) {
      slow = `No page has come back for ${runClock(quiet)}. A slow site makes the ${noun} take longer; if it stops answering, the ${noun} stops and says so.`;
    }
  }
  return {
    eyebrow: `Step ${PHASES.indexOf(step) + 1} of ${PHASES.length} · ${RUN_STEPS[step]}`,
    heading: `Checking ${host}`,
    line,
    slow,
  };
}

/** The strip of six steps. Once the check has finished, partly or wholly, every step is done. */
export function runSteps(
  state: CrawlState,
): { key: CheckPhase; label: string; state: 'done' | 'now' | 'next' }[] {
  const over = state.ended === 'finished' || state.ended === 'partial';
  return state.steps.map((s) => ({
    key: s.phase,
    label: RUN_STEPS[s.phase],
    state: over ? 'done' : s.state,
  }));
}

/** "Just read /collections/packs 200 · 125 ms · 38 links": the last page read; none once it has ended. */
export function runTick(state: CrawlState): { path: string; meta: string } | null {
  if (state.ended !== null) return null;
  for (let i = state.fetches.length - 1; i >= 0; i--) {
    const f = state.fetches[i]!;
    if (f.purpose !== 'crawl') continue;
    const u = new URL(f.url);
    return {
      path: `${u.pathname}${u.search}`,
      meta: `${f.status} · ${count(f.ms)} ms · ${count(f.links)} ${f.links === 1 ? 'link' : 'links'}`,
    };
  }
  return null;
}

export interface EarlyWords {
  /** What the text is: a fix, or what the first page read showed. */
  label: string;
  text: string;
  /** "and 3 more so far"; null for a single fix, and for what a page showed. */
  more: string | null;
}

/**
 * The first real finding of a running check, from pages already read. A fix once a stored batch shows
 * one: the first the stream sent, so it does not change as others land, which are counted beside it.
 * Until then, what the first page read answered, so a site with nothing wrong shows its own data too.
 * Null before any page is read, and once the check has ended: the result then takes over.
 */
export function runEarly(state: CrawlState): EarlyWords | null {
  if (state.ended !== null) return null;
  const first = state.findings[0];
  if (first) {
    const others = state.findings.length - 1;
    return {
      label: 'First fix found',
      text: first.title,
      more: others === 0 ? null : `and ${count(others)} more so far`,
    };
  }
  const page = state.fetches.find((f) => f.purpose === 'crawl');
  if (!page) return null;
  const u = new URL(page.url);
  const name = u.pathname === '/' && u.search === '' ? 'The homepage' : `${u.pathname}${u.search}`;
  const links = page.links === 0 ? 'no' : count(page.links);
  return {
    label: 'Found so far',
    text:
      page.status >= 400
        ? `${name} answered with an error (${page.status}).`
        : `${name} has ${links} internal ${page.links === 1 ? 'link' : 'links'} in its HTML.`,
    more: null,
  };
}

export type KeyItem = 'read' | 'found' | 'linked' | 'javascript' | 'no_link' | 'error';

export const KEY_WORDS: Record<KeyItem, string> = {
  read: 'page read',
  found: 'found, not read yet',
  linked: 'first link found to a page',
  javascript: 'a link only JavaScript makes',
  no_link: 'no link to it found yet',
  error: 'answered with an error',
};

/**
 * The map's key names only what is on the map now (OPERATING-RULES §10: rendered from the data).
 * The homepage is the first page read; any other page read with no link found to it came from the
 * sitemap.
 */
export function runKey(state: CrawlState): KeyItem[] {
  // The map's own input, so the key and the map cannot disagree about a page.
  const map = runLayoutInput(state);
  const key: KeyItem[] = [];
  if (map.read.size > 0) key.push('read');
  if (map.input.length > map.read.size) key.push('found');
  if (map.input.some((n) => n.parent !== null)) key.push('linked');
  if (map.input.some((n) => n.parent !== null && n.via === 'javascript')) key.push('javascript');
  if (map.input.some((n) => n.depth === null && map.read.has(n.id) && !map.errors.has(n.id))) {
    key.push('no_link');
  }
  if (map.errors.size > 0) key.push('error');
  return key;
}
