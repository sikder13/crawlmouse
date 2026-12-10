/**
 * The crawl-in-progress screen as data: one frame for each state of the replayed stream. Pure, so
 * the frame at a moment is the same on the server, in the browser, with motion and without.
 */
import type { CrawlerResult } from '@crawlmouse/types/v2';
import { clock } from '../format';
import { toneOf } from '../letters';
import { aiLetterBasis } from '../sentences';
import { mapIsComplete, type CheckPhase, type CrawlState, type FetchEvent } from '../progress';
import { capitalise, count, numberWord, plural } from '../words';
import { SITEMAP_URL_CAP } from '../sitemap-cap';
import { layoutInput } from '../map-layout';
import { drawnCount } from '../map-cap';
import { FREE_FIXES } from './free-fixes';
import type { GradeView } from './result';
import type { Tier } from '../../entitlement-v2';
import { ACCOUNT_NAV, AGENCY_NAV } from './account-actions';

/** The step names, as the locked screen words them: past tense once done, otherwise ongoing. */
export const STEP_LABELS: Record<CheckPhase, { done: string; ongoing: string }> = {
  robots_and_sitemap: {
    done: 'Read robots.txt and the sitemap',
    ongoing: 'Reading robots.txt and the sitemap',
  },
  homepage: {
    done: 'Fetched the homepage as a browser',
    ongoing: 'Fetching the homepage as a browser',
  },
  crawl: { done: 'Crawled pages and mapped links', ongoing: 'Crawling pages and mapping links' },
  // FACTS B8: "Fetching each page as 6 crawlers" → "Fetching a sample of pages as each AI crawler".
  crawler_tests: {
    done: 'Fetched a sample of pages as each AI crawler',
    ongoing: 'Fetching a sample of pages as each AI crawler',
  },
  without_js: {
    done: 'Measured text without JavaScript',
    ongoing: 'Measuring text without JavaScript',
  },
  grading: { done: 'Graded', ongoing: 'Grading' },
};

/** The status panel's heading, by the step under way. */
const HEADINGS: Record<CheckPhase, string> = {
  robots_and_sitemap: 'Reading robots.txt',
  homepage: 'Fetching the homepage',
  crawl: 'Crawling',
  crawler_tests: 'Testing AI crawlers',
  without_js: 'Measuring text',
  grading: 'Grading',
};

/** What discovery's robots.txt request answered, as the screen says it. */
const ROBOTS_LINES: Record<
  NonNullable<NonNullable<CrawlState['discovery']>['robots_txt']>,
  string
> = {
  found: 'robots.txt found',
  not_found: 'No robots.txt',
  unreadable: 'robots.txt could not be read',
};

/**
 * One line for each field discovery recorded; a field it did not record is not named. The sitemap
 * count is what discovery read, which stops at SITEMAP_URL_CAP and at its deadline, so the line
 * says "read", and says so when the cap was reached.
 */
function discoveryLines(d: CrawlState['discovery']): string[] {
  if (d === null) return [];
  const lines: string[] = [];
  if (d.robots_txt !== null) lines.push(ROBOTS_LINES[d.robots_txt]);
  if (d.sitemap_urls !== null) {
    lines.push(
      d.sitemap_urls === 0
        ? 'Sitemap: no URLs read'
        : d.sitemap_urls >= SITEMAP_URL_CAP
          ? `Sitemap: ${count(d.sitemap_urls)} URLs read, the most an audit reads`
          : `Sitemap: ${count(d.sitemap_urls)} ${plural(d.sitemap_urls, 'URL', 'URLs')} read`,
    );
  }
  return lines;
}

/** How many fetch lines the log shows: the locked screen's five. */
export const LOG_LINES = 5;

export interface CrawlContext {
  domain: string;
  /** The AI crawlers the check tests, in the order the panel lists them. */
  crawlers: Pick<CrawlerResult, 'ua' | 'scored'>[];
  /** The breadcrumb's first link (`crawlCrumb`); "Free audit" when the page gives none. */
  crumb?: CrawlCrumb;
}

/** The running page's breadcrumb link: where the reader came from. */
export interface CrawlCrumb {
  label: string;
  href: string;
}

/** The crumb of a reader with no paid account: signed out, without an account, or on Free. */
export const FREE_AUDIT_CRUMB: CrawlCrumb = { label: 'Free audit', href: '/' };

/**
 * The running page's breadcrumb for a reader's tier (CTO note 105): "Free audit" for a reader with
 * none or on Free; on a paid plan, the first link of the reader's own rail ("Sites" on Pro,
 * "Clients" on Agency), which names no plan.
 */
export function crawlCrumb(tier: Tier | null): CrawlCrumb {
  if (tier === 'pro') return { label: ACCOUNT_NAV[0].label, href: ACCOUNT_NAV[0].href };
  if (tier === 'agency') return { label: AGENCY_NAV[0].label, href: AGENCY_NAV[0].href };
  return FREE_AUDIT_CRUMB;
}

export interface CrawlFrame {
  /** Above the domain and beside it: the locked "Auditing" while it runs, then what became of it. */
  title: { eyebrow: string; note: string };
  /** Whether there is still an audit to cancel. */
  cancellable: boolean;
  /** "In line" while the check waits for a free crawler; otherwise the step under way. */
  heading: string;
  /**
   * While the check waits for a free crawler, how long it has waited: "Waiting for a free crawler
   * · 1:30". No position: the worker serves whichever check asks first once a slot frees, so a
   * place in a line would be invented. Null when not waiting.
   */
  waiting: string | null;
  /** What discovery found, one line for each field it recorded ("robots.txt found"). */
  discovery: string[];
  /** "0:47". */
  clock: string;
  /** "0:47 elapsed", or "2:11 in all" once it has ended. */
  elapsed: string;
  finished: boolean;
  /**
   * Whether the map has its last pages: grading has begun, which the stages reach only after the
   * crawl and both tests, or the stream has ended. Every page, link and class is in by then: the
   * reducer rejects a change to the map after (progress.ts, reduce).
   */
  mapComplete: boolean;
  /** Once it has ended: how long it took, and whether every page it found was crawled. */
  revealLabel: string | null;
  /** Once it has ended: how many fixes were found and how many the free result opens. */
  outcome: string | null;
  /** Pages crawled of the estimate; null, and nothing drawn, until there is an estimate. */
  bar: { value: number; max: number; text: string } | null;
  pagesText: string;
  linksText: string;
  steps: { key: CheckPhase; label: string; state: 'done' | 'now' | 'next' }[];
  findings: { key: string; title: string; at: string }[];
  log: {
    heading: string;
    /** `request` as shown, a long path shortened; `full` with the whole path, for screen readers. */
    lines: { key: string; request: string; full: string; answer: string; time: string }[];
  };
  /** Whether the crawler tests have begun: the verdict panel waits until then. */
  testsStarted: boolean;
  verdicts: {
    ua: string;
    scored: boolean;
    /** Requested as this crawler, its verdict not yet landed. */
    testing: boolean;
    verdict: CrawlerResult['verdict'] | null;
    evidence: CrawlerResult['evidence_class'] | null;
  }[];
  grades: [GradeView, GradeView] | null;
  /**
   * For a screen reader's status message: once graded, the reveal as one sentence; a stream that
   * ended without grades, how it ended ("Stopped in 1:55."); until then, nothing.
   */
  announcement: string;
}

/**
 * The most characters a log line shows: what the desktop log panel holds in its monospace face,
 * less a little (a 62-character line measured 434px against the panel's 400). A line that would be
 * longer has its path cut, by as much as it takes. On a phone the log shows each path whole and
 * wraps the line (CrawlScreen).
 */
export const LOG_LINE_MAX = 56;

/** The shortest a path is cut to, however much else the line holds. */
const LOG_PATH_MIN = 12;

/**
 * "/journal/…season": a long path's first folder and as much of its end as fits, the middle marked
 * as left out. The end starts at a word ('-' or '/'), so no word is cut in two; it may be shorter
 * than the room left. Where no whole word of the end fits beside the folder, the folder goes
 * ("/…trail-stoves"); a last word longer than all the room is the one case cut inside a word, its
 * end kept. Some of the page's own name is always shown.
 */
export function shortPath(path: string, max: number): string {
  // By code point, the repo's safe cut; a URL's pathname is percent-encoded ASCII in any case.
  const chars = [...path];
  if (chars.length <= max) return path;
  const endFrom = (kept: number) => {
    let from = chars.length - (max - 1 - kept);
    while (from < chars.length && !/[-/]/.test(chars[from - 1] ?? '')) from++;
    return from;
  };
  // The first folder ("/journal/") when it leaves room for some of the end, else the root slash.
  const folder = chars.indexOf('/', 1);
  let head = folder > 0 && folder + 1 <= max - 5 ? folder + 1 : 1;
  let start = endFrom(head);
  if (start >= chars.length) {
    head = 1;
    start = endFrom(head);
  }
  if (start >= chars.length) start = chars.length - (max - 2);
  return `${chars.slice(0, head).join('')}…${chars.slice(start).join('')}`;
}

/**
 * A log line in parts: what was requested, what came back, and how long it took. The requester
 * (`identity`: a crawler's token, `browser` or `render`) is named in the line only when the lines
 * shown do not share one; otherwise the heading names it.
 */
function logLine(
  f: Omit<FetchEvent, 'type'>,
  shared: boolean,
): { request: string; full: string; answer: string; time: string } {
  const whole = new URL(f.url).pathname;
  // No-break spaces keep a number with its unit, and a "·" with what it follows, when a phone's
  // narrow log wraps the line: a wrapped row never starts with the separator.
  const time = `· ${count(f.ms)}\u00a0ms`;
  const who = shared ? '' : `${f.identity} `;
  const answer =
    f.purpose === 'crawl'
      ? `→ ${f.status}\u00a0· ${count(f.links)}\u00a0${plural(f.links, 'link', 'links')}`
      : `→ ${f.status}`;
  // The room the path has: the line's budget less everything else on it and its two spaces.
  const rest = [...`${who}GET  ${answer} ${time}`].length;
  const path = shortPath(whole, Math.max(LOG_PATH_MIN, LOG_LINE_MAX - rest));
  return { request: `${who}GET ${path}`, full: `${who}GET ${whole}`, answer, time };
}

/** Whose requests the log is showing: one requester named once, or none, each line naming its own. */
function logHeading(lines: Omit<FetchEvent, 'type'>[]): { heading: string; shared: boolean } {
  const who = new Set(lines.map((f) => f.identity));
  if (!lines.length) return { heading: 'Recent fetches', shared: true };
  if (who.size > 1) return { heading: 'Recent fetches', shared: false };
  const only = [...who][0]!;
  const heading =
    only === 'browser'
      ? 'Recent fetches · as a browser'
      : only === 'render'
        ? 'Recent fetches · rendered in a browser'
        : `Recent fetches · as ${only}`;
  return { heading, shared: true };
}

export function crawlFrame(state: CrawlState, ctx: CrawlContext): CrawlFrame {
  const now = state.steps.find((s) => s.state === 'now');
  // With no step under way and the stream not ended, the last step done is still what it is on
  // (the grades can land a moment before the stream says it has ended).
  const last = state.steps.filter((s) => s.state === 'done').at(-1);
  const finished = state.ended !== null;
  const waitingSince = finished ? null : state.waiting_since_ms;
  const heading = finished
    ? state.ended === 'partial'
      ? 'Finished, partly'
      : state.ended === 'failed'
        ? 'Stopped'
        : 'Finished'
    : waitingSince !== null
      ? 'In line'
      : now
        ? HEADINGS[now.phase]
        : last
          ? HEADINGS[last.phase]
          : 'Starting';
  const estimate = state.pages_estimated;
  const recent = state.fetches.slice(-LOG_LINES);
  const pagesText = finished
    ? state.ended !== 'finished' && estimate !== null
      ? `${count(state.pages_crawled)} of about ${count(estimate)} pages`
      : `${count(state.pages_crawled)} ${plural(state.pages_crawled, 'page', 'pages')} crawled`
    : estimate === null
      ? `${count(state.pages_crawled)} ${plural(state.pages_crawled, 'page', 'pages')}`
      : `${count(state.pages_crawled)} of about ${count(estimate)} pages`;
  const n = state.findings.length;
  const open = Math.min(n, FREE_FIXES);
  const revealLabel = !finished
    ? null
    : state.ended === 'partial' && estimate !== null
      ? `Finished in ${clock(state.elapsed_ms)}, with ${count(state.pages_crawled)} of about ${count(estimate)} pages crawled`
      : `${heading} in ${clock(state.elapsed_ms)}`;
  // Revealed once the stream has ended and only if it did not fail: the reveal says how it ended,
  // and the panels it replaces leave when it does. A stream that fails after its grades landed
  // says it stopped, and shows none of them.
  const grades =
    finished && state.ended !== 'failed' && state.grades ? gradeViews(state.grades) : null;
  return {
    title: !finished
      ? {
          eyebrow: 'Auditing',
          // Rendered from the state: how long it has run and what it has read, never a forecast. No
          // count is said before one has arrived: "0 pages so far" read as a stalled crawl while the
          // row already held 1,850 (journey 6b). "counting pages" is the length of a small count's
          // words, so the note does not rewrap when the first count lands (motion.spec.ts's shift).
          note: `${clock(state.elapsed_ms)} elapsed, ${
            state.pages_crawled > 0
              ? `${count(state.pages_crawled)} ${plural(state.pages_crawled, 'page', 'pages')} so far`
              : 'counting pages'
          }. You can leave this page; the result keeps building.`,
        }
      : state.ended === 'failed'
        ? { eyebrow: 'Audit stopped', note: 'It stopped before it could finish.' }
        : { eyebrow: 'Audited', note: 'The result is ready.' },
    cancellable: !finished,
    heading,
    waiting:
      waitingSince === null
        ? null
        : `Waiting for a free crawler · ${clock(Math.max(0, state.elapsed_ms - waitingSince))}`,
    discovery: discoveryLines(state.discovery),
    clock: clock(state.elapsed_ms),
    elapsed: `${clock(state.elapsed_ms)} ${finished ? 'in all' : 'elapsed'}`,
    finished,
    mapComplete: mapIsComplete(state),
    revealLabel,
    outcome: !finished
      ? null
      : n === 0
        ? 'Nothing to fix'
        : `${capitalise(numberWord(n))} ${plural(n, 'fix', 'fixes')} found; ${
            open === n
              ? n === 1
                ? 'it is'
                : n === 2
                  ? 'both are'
                  : 'all are'
              : `the first ${numberWord(open)} are`
          } open, free`,
    bar: (() => {
      // D3: pages crawled of the estimate, never printed as a percent, absent with no estimate.
      // A crawl that finished reached every page it found, so its bar is full whatever the
      // estimate said; one cut short stays at its share of the estimate.
      const max = state.ended === 'finished' ? state.pages_crawled : estimate;
      return max ? { value: Math.min(state.pages_crawled, max), max, text: pagesText } : null;
    })(),
    pagesText,
    linksText: finished
      ? `${count(state.links_found)} ${plural(state.links_found, 'link', 'links')}`
      : `${count(state.links_found)} ${plural(state.links_found, 'link', 'links')} found so far`,
    steps: state.steps.map((s) => ({
      key: s.phase,
      label: s.state === 'done' ? STEP_LABELS[s.phase].done : STEP_LABELS[s.phase].ongoing,
      state: s.state,
    })),
    findings: [...state.findings].reverse().map((f) => ({
      key: f.fingerprint,
      title: f.title,
      at: clock(findingTime(state, f.fingerprint)),
    })),
    log: (() => {
      const { heading, shared } = logHeading(recent);
      return {
        heading,
        lines: recent.map((f, i) => ({
          key: `${state.fetches.length - recent.length + i}`,
          ...logLine(f, shared),
        })),
      };
    })(),
    testsStarted: state.steps.some((s) => s.phase === 'crawler_tests' && s.state !== 'next'),
    verdicts: ctx.crawlers.map((c) => {
      const v = Object.hasOwn(state.verdicts, c.ua) ? state.verdicts[c.ua] : undefined;
      return {
        ua: c.ua,
        scored: c.scored,
        testing: !v && state.fetches.some((f) => f.purpose === 'test' && f.identity === c.ua),
        verdict: v?.verdict ?? null,
        evidence: v?.evidence_class ?? null,
      };
    }),
    grades,
    announcement: grades
      ? `${revealLabel}. ${grades
          .map((g) =>
            g.withheld ? `${g.label} withheld` : `${g.label} ${g.letter}, ${g.score} of 100`,
          )
          .join('. ')}.`
      : // A stream that stops without grades says so: its panels leave the map as it ends.
        revealLabel
        ? `${revealLabel}.`
        : '',
  };
}

function findingTime(state: CrawlState, fingerprint: string): number {
  return state.findings.find((f) => f.fingerprint === fingerprint)!.at_ms;
}

function gradeViews(g: NonNullable<CrawlState['grades']>): [GradeView, GradeView] {
  const t = g.technical_seo;
  const ai = g.ai_readability;
  return [
    {
      label: 'Technical SEO',
      letter: t.grade,
      score: t.score,
      tone: t.grade ? toneOf(t.grade) : 'default',
      withheld: t.grade === null,
      summary: '',
      basis: null,
    },
    ai.withheld
      ? {
          label: 'AI readability',
          letter: null,
          score: null,
          tone: 'default',
          withheld: true,
          summary: '',
          basis: aiLetterBasis(ai),
        }
      : {
          label: 'AI readability',
          letter: ai.grade,
          score: ai.total,
          tone: toneOf(ai.grade),
          withheld: false,
          summary: '',
          basis: aiLetterBasis(ai),
        },
  ];
}

/** What a real check's screen knows beyond the stream's state. */
export interface LiveCondition {
  /** Whether the stream is connected, or was until a moment ago. */
  reachable: boolean;
  cancelFailed: boolean;
  /** No frame for SILENT_MS: the page is read again and its stored count drawn (note 019). */
  stored?: boolean;
}

/** What a check's page says when a cancel did not go through: the running page and the deferred one. */
export const CANCEL_FAILED = 'The audit could not be cancelled. Try again.';

/** What the screen says while it draws the stored count because the stream went silent (note 019). */
export const STORED_NOTICE =
  'Live updates have stopped, so the count shown is the one stored with the audit, read again every 15 seconds. The audit keeps running.';

/**
 * What a real check's screen says about its stream and its map, each sentence only when it is so:
 * the stream cannot be reached; the map shows fewer pages than the count of pages fetched (a row
 * the stream could not draw, or a batch it could not read); a cancel did not go through.
 */
export function liveNotices(state: CrawlState, live: LiveCondition): string[] {
  const notices: string[] = [];
  if (live.stored && state.ended === null) notices.push(STORED_NOTICE);
  else if (!live.reachable && state.ended === null) {
    notices.push(
      `The live view lost its connection, and is trying again. The audit keeps running; the counts here are the last received.`,
    );
  }
  // What the map draws: the pages a link from the home page reaches (layoutInput), at most
  // LIVE_MAP_MAX_NODES of them (map-cap.ts), not every page the screen holds: a page no link has
  // reached yet is held and not drawn.
  const drawn = drawnCount(layoutInput(state.nodes).length);
  if (state.pages_crawled > drawn) {
    notices.push(
      `The map shows ${count(drawn)} of the ${count(state.pages_crawled)} ${plural(state.pages_crawled, 'page', 'pages')} fetched so far.`,
    );
  }
  if (live.cancelFailed) notices.push(CANCEL_FAILED);
  return notices;
}
