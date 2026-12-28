/**
 * The render step of one check: pick the pages, render each twice (static side, then rendered side),
 * measure, and estimate the site. A page that is not rendered carries the reason and the check goes on:
 * a client that throws is read as `network_error`, and a word count that throws as `measure_failed`.
 * Nothing is written to disk.
 *
 * TWO PHASES. The graded phase renders `selectRenders`' picks (sample.ts). Once it has settled, the
 * empty-root phase renders `selectEmptyRoots`' picks (empty-root.ts), less any URL the graded phase
 * took. Each phase runs the COST rules below on its own: its own reservation from today's budget, its
 * own allowance, its own stop and its own settle. The graded phase's allowance is the check's cap or
 * what its pages could reserve, whichever is less; the empty-root phase's is what the cap leaves after
 * the graded phase counted, or what its own pages could reserve, whichever is less. When today's
 * budget refused the graded phase or threw, the empty-root phase does not ask it, and each of its
 * pages carries the graded phase's reason. A throw out of an empty-root page leaves every page of that
 * phase `phase_threw` once the phase has settled, and the check goes on. So the graded phase's pages,
 * and the estimate drawn from them alone, are what they would be with no empty-root phase; the
 * empty-root phase adds its wall time after them, and its browser time to `browser_ms`.
 *
 * REPLACEMENTS (issue #595). With `maxReplacementRenders` and `groups` (a check at the
 * fair-rules grade version), pages are rendered after both phases while a Readable floor is unmet
 * (group-sample.ts `selectReplacements`): each round renders what would meet the floors, and the next
 * round looks again at what was measured. The rounds end when no floor holds, no page can help, the
 * check has made its most, or a page could not be asked for (time, the check's cap, today's budget).
 * They come after the empty-root phase, so they take none of its allowance, and today's budget is
 * asked once per round. A page that could not be asked for is not recorded and not counted.
 *
 * COST. Today's budget is asked once per phase, before any of its pages, to reserve the phase's
 * allowance. When it refuses or throws, no page of the phase renders and each carries the reason.
 * When it grants, the pages reserve their two renders from that allowance, here and not from the
 * budget: a page that finds no room waits while another page of the phase is in flight, and when none
 * is, rendering stops for the rest of the phase. A render counts the browser time Browser Run reports
 * for it, or, when that is not known, the request timeout, which is also its reservation. A render can
 * report more than its reservation, so a phase can end above its allowance by that excess on the pages
 * in flight. After the phase's last page, the budget is settled once, at what the phase counted. Which
 * pages a binding cap leaves unrendered depends on how long the earlier renders took. A throw out of a
 * graded page is passed on after its phase settled, and the empty-root phase does not run.
 *
 * A CONTINUATION. A check deferred and resumed runs this step in each run, and each run's outcome
 * replaces the last at the same path. A continuation is given the earlier runs' outcome (`earlier`):
 * a page they rendered is kept, not rendered again, when either phase picks it, or, unpicked, while it
 * is still a graded candidate (an empty-root page: still an empty-root candidate); any other rendered
 * page is dropped and counted. Only the pages left are rendered, so today's budget is asked for those
 * alone, and the check's cap is what the earlier runs' `browser_ms` leaves. `browser_ms` is the
 * check's total over its runs. A continuation whose earlier outcome could not be read renders as a
 * first run, and its outcome says so (`resumed.earlier_unreadable`). The replacements of every run
 * count toward the check's most (`replacement_renders`); one that failed in an earlier run is carried
 * on and not asked for again.
 *
 * RATE LIMITS. At most `inFlight` requests are open at once (RENDER_MAX_IN_FLIGHT in the environment,
 * read by inFlightFromEnv). A 429 is retried no sooner than its Retry-After asks, in seconds or as a
 * date, or with exponential backoff when it gives neither, up to RENDER_RETRY.attempts tries; a page
 * asked to wait longer than RENDER_RETRY.max_ms is left `rate_limited` without retrying sooner.
 */
import { defaultAdmit, NotAdmitted, type Admit } from './admission.js';
import { usableCap, type DailyBudget, type RenderCaps } from './budget.js';
import {
  MAX_REPLY_BYTES,
  REQUEST_TIMEOUT_MS,
  type BrowserRunClient,
  type RenderReply,
  type RenderSide,
} from './client.js';
import { siteEstimate, type SiteEstimate } from './estimate.js';
import type { RenderLinks } from './links.js';
import { measureReading, readRendered, type RenderedReading, type WithoutJs } from './page.js';
import { selectEmptyRoots, type EmptyRootCandidate } from './empty-root.js';
import { selectGroupRenders, selectReplacements, type GroupPickedFor } from './group-sample.js';
import { preferOriginals } from './originals.js';
import { oncePerUrl, selectRenders, type PickedFor, type RenderCandidate } from './sample.js';
import type { JsTextState } from './state.js';

/** The environment variable that sets how many requests one check keeps open at once. */
export const IN_FLIGHT_ENV = 'RENDER_MAX_IN_FLIGHT';
/** Requests open at once in one check when the environment does not set a valid number. */
export const RENDER_IN_FLIGHT_DEFAULT = 2;
/** The most the environment may set; our choice. */
export const RENDER_IN_FLIGHT_MAX = 10;
/** A whole number from 1 to RENDER_IN_FLIGHT_MAX, or RENDER_IN_FLIGHT_DEFAULT. */
const validInFlight = (n: number): number =>
  Number.isInteger(n) && n >= 1 && n <= RENDER_IN_FLIGHT_MAX ? n : RENDER_IN_FLIGHT_DEFAULT;
/** RENDER_MAX_IN_FLIGHT as digits from 1 to RENDER_IN_FLIGHT_MAX; anything else is the default. */
export function inFlightFromEnv(env: Record<string, string | undefined>): number {
  const v = env[IN_FLIGHT_ENV]?.trim() ?? '';
  return /^[0-9]+$/.test(v) ? validInFlight(Number(v)) : RENDER_IN_FLIGHT_DEFAULT;
}
export const RENDER_RETRY = { attempts: 5, base_ms: 2000, max_ms: 60_000 } as const;
/**
 * What one render reserves from its phase's allowance before it runs: the request timeout, which is also
 * what a render of unknown browser time is counted at, so such a render never counts above it.
 */
export const RESERVE_PER_RENDER_MS = REQUEST_TIMEOUT_MS;

/**
 * How long the synchronous measuring of a page's two replies is allowed for, by their size: 18.5 s
 * was measured for two 10 MiB replies (20 MiB), rounded up to 1 s per MiB. It blocks the event loop,
 * so no timer can stop it once it starts. Not measured on Vercel's CPU.
 */
export const measureAllowanceMs = (chars: number): number => (chars / (1024 * 1024)) * 1000;

/** Why a picked page has no `without_js`, and what each reason means (the spec renders this). */
export const NOT_RENDERED = {
  not_configured: 'The environment holds no Browser Run account or token.',
  caps_not_configured: 'A cost cap is not a positive whole number of seconds, so nothing renders.',
  not_admitted:
    'Admission refused the URL. `detail` is the policy rule, `resolution`, `unparseable`, or `error` for an admission that threw something else.',
  check_cap:
    "The phase's allowance could not take a page's two renders with no page of the phase in flight; rendering stopped for this page and the phase's pages after it.",
  daily_cap:
    "Today's budget refused the phase's allowance, asked for once before any of its pages; no page of the phase rendered.",
  daily_budget_unavailable:
    "Today's budget threw when asked for the phase's allowance; no page of the phase rendered.",
  rate_limited: `Browser Run answered 429 on each of ${RENDER_RETRY.attempts} tries, or its Retry-After asked for a wait longer than ${RENDER_RETRY.max_ms} ms.`,
  timed_out: `Browser Run did not answer, or did not finish its reply, within ${REQUEST_TIMEOUT_MS / 1000} s.`,
  page_failed:
    'Browser Run answered 422, which its documentation gives for a page that timed out, crashed or errored.',
  api_error: 'Browser Run answered another error status.',
  bad_reply: 'The reply was not the documented `{success: true, result: "<html>"}`.',
  oversize: `The reply passed ${MAX_REPLY_BYTES / 1024 / 1024} MiB and was not read further.`,
  network_error:
    'The request failed or its reply could not be read, for a reason other than the timeout, or the client threw.',
  challenged: 'A side of the render matches a challenge title or marker listed in challenge.ts.',
  nothing_rendered: 'The rendered side has no words, so there is no share.',
  measure_failed: 'Counting the words of the two renders threw.',
  out_of_time:
    "The render step's deadline left too little time for this page's renders, so it was not started or not finished.",
  phase_threw:
    "A page of the empty-root phase, or of a replacement round, threw out of the render; each page of that phase or round is left unrendered, and the graded phase's pages stand.",
} as const;

export type NotRenderedReason = keyof typeof NOT_RENDERED;

/** The reasons that stop a phase rather than say what a page answered: the page was not asked for. */
export const NOT_ASKED: ReadonlySet<NotRenderedReason> = new Set([
  'not_configured',
  'caps_not_configured',
  'check_cap',
  'daily_cap',
  'daily_budget_unavailable',
  'out_of_time',
]);

interface Picked {
  url: string;
  template_key: string;
  /**
   * `empty_root` for a page of the empty-root phase (empty-root.ts); `original` for a page a fix was
   * first found on, on a check that re-checks it (originals.ts).
   */
  picked_for: PickedFor | GroupPickedFor | 'empty_root' | 'original';
}

export type RenderedPage =
  | (Picked & {
      rendered: true;
      without_js: WithoutJs;
      /**
       * The same-site link targets of the two sides (links.ts), for `js_only_navigation`. Absent on an
       * outcome stored before the render step kept them, and on a page whose links could not be read.
       * Never copied into `without_js`.
       */
      links?: RenderLinks;
      /**
       * The sides whose reply reached the render cap (client.ts `reachedRenderCap`): Browser Run
       * reported at least RENDER_TIMEOUT_MS of browser time for them, so they may have been read as
       * they stood while still loading. Absent when neither side did, and on every page of an outcome
       * stored before it was recorded. Never copied into `without_js`, and nothing measured reads it.
       */
      reached_render_cap?: RenderSide[];
    })
  | (Picked & { rendered: false; reason: NotRenderedReason; detail?: string });

/**
 * Whether a page of a stored render outcome reached the render cap: it was rendered and its
 * `reached_render_cap` names at least one side, each `static` or `rendered`. Anything else, including
 * an outcome stored before the field was recorded, reads as not.
 */
export function readReachedRenderCap(page: unknown): boolean {
  if (typeof page !== 'object' || page === null) return false;
  const p = page as { rendered?: unknown; reached_render_cap?: unknown };
  const sides = p.reached_render_cap;
  return (
    p.rendered === true &&
    Array.isArray(sides) &&
    sides.length > 0 &&
    sides.every((s) => s === 'static' || s === 'rendered')
  );
}

export interface RenderOutcome {
  /**
   * The graded phase's pages, the replacements, then the empty-root phase's, each in the order they
   * were picked.
   */
  pages: RenderedPage[];
  /**
   * Browser time counted against this check's caps, both sides of each rendered page of both phases:
   * what Browser Run reported, or the request timeout where that is not known.
   */
  browser_ms: number;
  estimate: SiteEstimate;
  /**
   * True when today's budget threw on a phase's closing settle. The day may then still count that
   * phase's whole allowance, which is at least what the phase used unless a render reported more than
   * its reservation; CC-20 decides how the store is corrected.
   */
  settle_failed: boolean;
  /**
   * How many replacement pages the check has asked for over its runs, rendered or not. Absent when the
   * check makes none (`maxReplacementRenders` or `groups` left out).
   */
  replacement_renders?: number;
  /**
   * Row 17: a full render (full.ts), the sample and every page after it up to 500. Absent on a
   * sampled render.
   */
  full?: true;
  /**
   * A continuation's render (`earlier` given): the earlier runs' rendered pages kept and dropped, and
   * whether their outcome could not be read. Absent on a first run.
   */
  resumed?: { kept: number; dropped: number; earlier_unreadable?: true };
}

export interface RenderCheckInput {
  /**
   * A continuation's earlier runs' stored outcome, or `'unreadable'` when it could not be read. Left
   * out on a first run.
   */
  earlier?: RenderOutcome | 'unreadable';
  candidates: readonly RenderCandidate[];
  /** Template keys of the site's open client-rendered fixes. */
  openFixTemplates: readonly string[];
  maxRenders: number;
  /**
   * Each candidate's Readable group, by URL (readable-groups.ts), for a check at the Readable-point
   * grade version: the graded phase then picks one page per group (group-sample.ts) and the estimate
   * is taken over the groups. Left out, it picks one page per template, as before.
   */
  groups?: ReadonlyMap<string, string>;
  /**
   * The fair-rules pick order, with at most this many open-fix picks (group-sample.ts); left out, or
   * without `groups`, open-fix templates are picked first, as before.
   */
  maxOpenFixRenders?: number;
  /**
   * The most pages rendered in place of failed picks while a Readable floor is unmet, over all the
   * check's runs (group-sample.ts `selectReplacements`); none when left out, or without `groups`.
   */
  maxReplacementRenders?: number;
  /**
   * The pages the site's rendered fixes were first found on, in the order to prefer them, on a check
   * that re-checks them (originals.ts). They take places within `maxRenders`, and are not part of the
   * estimate unless they are candidates too. Left out, the picks are as they were.
   */
  originals?: readonly RenderCandidate[];
  /** Every crawled page, for the empty-root phase (empty-root.ts); none when left out. */
  emptyRootCandidates?: readonly EmptyRootCandidate[];
  /** The most pages the empty-root phase renders; 0 when left out. */
  maxEmptyRootRenders?: number;
  /** Each page's state in the previous check, where it was measured there. */
  previousStates: ReadonlyMap<string, JsTextState>;
  /** Null when the environment holds no Browser Run credentials. */
  client: BrowserRunClient | null;
  admit?: Admit;
  caps: RenderCaps;
  daily: DailyBudget;
  /** Requests open at once; from inFlightFromEnv. An invalid number is read as the default. */
  inFlight?: number;
  sleep?: (ms: number) => Promise<void>;
  /**
   * When the step must be done, on `now`'s clock. A page, a side or a retry that could run past it is
   * not started, and the page records `out_of_time`. No deadline when left out.
   */
  deadlineAt?: number;
  now?: () => number;
  /**
   * Reads a page's two renders. Null, a refusal or a throw records `measure_failed`. Left out, the
   * reading runs here, on the calling thread, with no bound of its own; the pipeline passes the crawl
   * worker's reader, which stops a read at its deadline (`questions/042`, design C).
   */
  read?: RenderedReader;
}

/** Reads a page's two renders somewhere bounded; null when it could not. */
export type RenderedReader = (
  staticHtml: string,
  renderedHtml: string,
  pageUrl: string,
) => Promise<RenderedReading | null>;

const readHere: RenderedReader = async (s, r, url) => readRendered(s, r, url);

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const graded = (p: RenderCandidate) => p.kind === 'content' && p.status_code === 200 && p.is_html;

/**
 * What one page reserves from its phase's allowance (browser time, against the caps) before it
 * runs: both of its renders. The deadline is tested per request instead (`fits(REQUEST_TIMEOUT_MS)`
 * before each), so a step whose share is exactly two requests long can still render (QA B1 on #172):
 * a request starts only while it could still finish by the deadline.
 */
const PAGE_RESERVE_MS = 2 * RESERVE_PER_RENDER_MS;

export async function renderCheck(input: RenderCheckInput): Promise<RenderOutcome> {
  const chosen =
    input.groups === undefined
      ? selectRenders(input.candidates, input.openFixTemplates, input.maxRenders)
      : selectGroupRenders(
          input.candidates,
          input.groups,
          input.openFixTemplates,
          input.maxRenders,
          input.maxOpenFixRenders,
        );
  const originals = input.originals ?? [];
  const sample: readonly Picked[] =
    originals.length === 0
      ? chosen
      : preferOriginals(chosen, originals, input.maxRenders, input.groups);
  const inSample = new Set(sample.map((p) => p.url));
  // A URL the graded sample took is not rendered again.
  const emptyRoots = selectEmptyRoots(
    input.emptyRootCandidates ?? [],
    input.maxEmptyRootRenders ?? 0,
  ).filter((p) => !inSample.has(p.url));
  // Where each page is requested: the address the crawl read it at (sample.ts `read_at`).
  const addresses = new Map<string, string>();
  for (const c of [...input.candidates, ...originals, ...(input.emptyRootCandidates ?? [])]) {
    if (typeof c.read_at === 'string' && !addresses.has(c.url)) addresses.set(c.url, c.read_at);
  }
  const run = {
    ...input,
    admit: input.admit ?? defaultAdmit(),
    sleep: input.sleep ?? wait,
    read: input.read ?? readHere,
    addressOf: (url: string) => addresses.get(url) ?? url,
  };

  // A continuation: the pages the earlier runs rendered, and the browser time they used.
  const earlier = input.earlier === 'unreadable' ? undefined : input.earlier;
  const kept = new Map(earlier?.pages.flatMap((p) => (p.rendered ? [[p.url, p] as const] : [])));
  const earlierMs = earlier?.browser_ms ?? 0;
  const toRender = (picks: readonly Picked[]) => picks.filter((p) => !kept.has(p.url));
  /** The picks in their order: a kept page as the earlier runs measured it, the rest as rendered. */
  const merged = (picks: readonly Picked[], fresh: readonly RenderedPage[]): RenderedPage[] => {
    let i = 0;
    return picks.map((p) => {
      const k = kept.get(p.url);
      return k ? { ...k, picked_for: p.picked_for, template_key: p.template_key } : fresh[i++]!;
    });
  };

  const gradedPicks = toRender(sample);
  const gradedPhase = await renderPhase(run, gradedPicks, (n) =>
    Math.min(input.caps.perCheckMs - earlierMs, n * PAGE_RESERVE_MS),
  );
  if (gradedPhase.thrown) throw gradedPhase.thrown.reason;
  // The empty-root phase starts once the graded phase has settled, under its own allowance: what the
  // check's cap leaves after the graded phase, or what its own pages could reserve, whichever is less.
  // When today's budget refused the graded phase, or could not be read, it is not asked again.
  const emptyRootPicks = toRender(emptyRoots);
  const emptyRootPhase = await renderPhase(
    run,
    emptyRootPicks,
    (n) => Math.min(input.caps.perCheckMs - earlierMs - gradedPhase.browserMs, n * PAGE_RESERVE_MS),
    gradedPhase.stoppedAtBudget,
  );
  // A throw in the empty-root phase leaves that phase's pages unrendered; the graded phase stands.
  const emptyRootFresh = emptyRootPhase.thrown
    ? emptyRootPicks.map((p): RenderedPage => ({ ...p, rendered: false, reason: 'phase_threw' }))
    : emptyRootPhase.results;

  // The earlier runs' rendered pages neither phase picked: kept while still a candidate of their phase.
  const picked = new Set([...sample, ...emptyRoots].map((p) => p.url));
  const gradedUrls = new Set([...input.candidates, ...originals].filter(graded).map((c) => c.url));
  const emptyRootUrls = new Set((input.emptyRootCandidates ?? []).map((c) => c.url));
  const unpicked = [...kept.values()].filter((p) => !picked.has(p.url));
  const keptGraded = unpicked.filter((p) => p.picked_for !== 'empty_root' && gradedUrls.has(p.url));
  const keptEmptyRoot = unpicked.filter(
    (p) => p.picked_for === 'empty_root' && emptyRootUrls.has(p.url),
  );
  const gradedPicked = [...merged(sample, gradedPhase.results), ...keptGraded];
  const replacements = await renderReplacements(
    run,
    gradedPicked,
    picked,
    (n, usedMs) =>
      Math.min(
        input.caps.perCheckMs -
          earlierMs -
          gradedPhase.browserMs -
          emptyRootPhase.browserMs -
          usedMs,
        n * PAGE_RESERVE_MS,
      ),
    gradedPhase.stoppedAtBudget ?? emptyRootPhase.stoppedAtBudget,
  );
  const gradedResults = [...gradedPicked, ...replacements.pages];
  const emptyRootResults = [...merged(emptyRoots, emptyRootFresh), ...keptEmptyRoot];
  const keptCount = kept.size - unpicked.length + keptGraded.length + keptEmptyRoot.length;

  const shares = new Map(
    gradedResults.flatMap((r) => (r.rendered ? [[r.url, r.without_js.text_share] as const] : [])),
  );
  const groups = input.groups;
  const estimate = siteEstimate(
    oncePerUrl(input.candidates.filter(graded)).map((c) => ({
      template_key: groups === undefined ? c.template_key : (groups.get(c.url) ?? c.template_key),
      text_share: shares.get(c.url) ?? null,
    })),
    groups === undefined ? 'template' : 'group',
  );
  return {
    pages: [...gradedResults, ...emptyRootResults],
    browser_ms:
      earlierMs + gradedPhase.browserMs + emptyRootPhase.browserMs + replacements.browserMs,
    estimate,
    settle_failed:
      gradedPhase.settleFailed || emptyRootPhase.settleFailed || replacements.settleFailed,
    ...(replacements.asked !== null && { replacement_renders: replacements.asked }),
    ...(input.earlier !== undefined && {
      resumed: {
        kept: keptCount,
        dropped: kept.size - keptCount,
        ...(input.earlier === 'unreadable' && { earlier_unreadable: true as const }),
      },
    }),
  };
}

/** `renderCheck`'s input with its defaults filled in, as `renderPhase` takes it. */
type Run = RenderCheckInput & {
  admit: Admit;
  sleep: (ms: number) => Promise<void>;
  read: RenderedReader;
  addressOf: (url: string) => string;
};

/**
 * The replacement rounds (see the header). `results` is the graded phase's pages, with those kept from
 * earlier runs; `picked` the URLs either phase picked. Each round is a phase of its own: its
 * reservation, its allowance (`allowanceFor`, given what the earlier rounds used) and its settle.
 */
async function renderReplacements(
  input: Run,
  results: readonly RenderedPage[],
  picked: ReadonlySet<string>,
  allowanceFor: (pages: number, usedMs: number) => number,
  stoppedBefore: NotRenderedReason | null,
): Promise<{
  /** The replacements recorded: this run's, after those of earlier runs that failed. */
  pages: RenderedPage[];
  /** `RenderOutcome.replacement_renders`; null when the check makes none. */
  asked: number | null;
  browserMs: number;
  settleFailed: boolean;
}> {
  const most = input.maxReplacementRenders ?? 0;
  const groups = input.groups;
  if (most === 0 || groups === undefined)
    return { pages: [], asked: null, browserMs: 0, settleFailed: false };
  const earlier = input.earlier === 'unreadable' ? undefined : input.earlier;
  const candidateUrls = new Set(input.candidates.filter(graded).map((c) => c.url));
  const pages: RenderedPage[] = (earlier?.pages ?? []).filter(
    (p) =>
      !p.rendered &&
      p.picked_for === 'replacement' &&
      !picked.has(p.url) &&
      candidateUrls.has(p.url),
  );
  let asked = earlier?.replacement_renders ?? 0;
  let browserMs = 0;
  let settleFailed = false;
  const measured = new Set(results.flatMap((p) => (p.rendered ? [p.url] : [])));
  const tried = new Set([...picked, ...pages.map((p) => p.url)]);
  let stopped = stoppedBefore !== null;
  while (!stopped && asked < most) {
    const picks = selectReplacements(input.candidates, groups, measured, tried, most - asked);
    if (picks.length === 0) break;
    const used = browserMs;
    const round = await renderPhase(input, picks, (n) => allowanceFor(n, used));
    browserMs += round.browserMs;
    settleFailed ||= round.settleFailed;
    // A throw ends the rounds, as one ends the empty-root phase: the graded phase's pages stand.
    const ended = round.thrown
      ? picks.map((p): RenderedPage => ({ ...p, rendered: false, reason: 'phase_threw' }))
      : round.results;
    stopped = round.thrown !== undefined;
    for (const p of ended) {
      if (!p.rendered && NOT_ASKED.has(p.reason)) {
        stopped = true;
        continue;
      }
      asked += 1;
      tried.add(p.url);
      if (p.rendered) measured.add(p.url);
      pages.push(p);
    }
  }
  return { pages, asked, browserMs, settleFailed };
}

interface PhaseResult {
  /** The phase's pages, in the order they were picked. */
  results: RenderedPage[];
  browserMs: number;
  settleFailed: boolean;
  /** The first worker that threw, after the phase settled. */
  thrown: PromiseRejectedResult | undefined;
  /** `daily_cap` or `daily_budget_unavailable` when today's budget was asked and did not grant. */
  stoppedAtBudget: NotRenderedReason | null;
}

/**
 * One phase of a check's render: its own reservation from today's budget, its own allowance, its own
 * stop, and its own settle. Nothing a phase does reaches the pages of another.
 */
async function renderPhase(
  input: Run,
  sample: readonly Picked[],
  allowanceFor: (pages: number) => number,
  /** A reason the phase renders nothing, decided before it: today's budget is then not asked. */
  stoppedBefore: NotRenderedReason | null = null,
): Promise<PhaseResult> {
  const { admit, sleep } = input;
  let browserMs = 0;
  let checkHeld = 0;
  let stopped: NotRenderedReason | null =
    input.client === null
      ? 'not_configured'
      : !usableCap(input.caps.perCheckMs) || !usableCap(input.caps.perDayMs)
        ? 'caps_not_configured'
        : stoppedBefore;

  const now = input.now ?? Date.now;
  /** Whether work that may take `ms` ends by the step's deadline. */
  const fits = (ms: number) => input.deadlineAt === undefined || now() + ms <= input.deadlineAt;

  /**
   * `work`, or `'late'` once a page could no longer finish by the deadline. Admission has no timeout
   * of its own. What it decides is not changed: a page it has not admitted is not rendered.
   */
  async function beforeDeadline<T>(work: Promise<T>): Promise<T | 'late'> {
    if (input.deadlineAt === undefined) return work;
    // A refusal that lands after the wait ended has nobody to hear it.
    work.catch(() => undefined);
    const left = input.deadlineAt - REQUEST_TIMEOUT_MS - now();
    if (left < 0) return 'late';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), left);
    });
    try {
      return await Promise.race([work, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  const notRendered = (p: Picked, reason: NotRenderedReason, detail?: string): RenderedPage =>
    detail === undefined
      ? { ...p, rendered: false, reason }
      : { ...p, rendered: false, reason, detail };

  /** One side of a page, retried on 429. Every reply's browser time is added to the page's `used`. */
  async function side(url: string, s: RenderSide, used: { ms: number }) {
    // A retry must leave room for this side and, from the static side, the rendered one after it.
    const sidesLeft = s === 'static' ? 2 : 1;
    for (let attempt = 0; ; attempt += 1) {
      let reply: RenderReply;
      try {
        reply = await input.client!.content(url, s);
      } catch {
        reply = {
          ok: false,
          reason: 'network_error',
          retryAfterMs: null,
          browserMs: REQUEST_TIMEOUT_MS,
        };
      }
      used.ms += reply.browserMs;
      if (reply.ok || reply.reason !== 'rate_limited' || attempt + 1 >= RENDER_RETRY.attempts) {
        return reply;
      }
      const waitMs =
        reply.retryAfterMs ?? Math.min(RENDER_RETRY.base_ms * 2 ** attempt, RENDER_RETRY.max_ms);
      if (waitMs > RENDER_RETRY.max_ms) return reply;
      if (!fits(waitMs + sidesLeft * REQUEST_TIMEOUT_MS)) return reply;
      await sleep(waitMs);
    }
  }

  /**
   * The check's own reservations, kept here: what the pages in flight hold and what settled pages used,
   * against the allowance reserved from today's budget. Nothing in this loop awaits between the test
   * for room and the wait for it, so a page that settles cannot be missed by one about to wait.
   */
  let rendering = 0;
  const forRoom: (() => void)[] = [];
  const untilRoom = () => new Promise<void>((resolve) => forRoom.push(resolve));

  async function reserve(allowanceMs: number): Promise<NotRenderedReason | null> {
    for (;;) {
      if (stopped) return stopped;
      if (!fits(REQUEST_TIMEOUT_MS)) return (stopped = 'out_of_time');
      if (checkHeld + PAGE_RESERVE_MS <= allowanceMs) {
        checkHeld += PAGE_RESERVE_MS;
        rendering += 1;
        return null;
      }
      if (rendering === 0) return (stopped = 'check_cap');
      await untilRoom();
    }
  }

  async function renderPage(p: Picked, allowanceMs: number): Promise<RenderedPage> {
    if (stopped) return notRendered(p, stopped);
    try {
      if ((await beforeDeadline(admit(input.addressOf(p.url)))) === 'late') {
        return notRendered(p, (stopped = 'out_of_time'));
      }
    } catch (e) {
      return notRendered(p, 'not_admitted', e instanceof NotAdmitted ? e.rule : 'error');
    }
    const refused = await reserve(allowanceMs);
    if (refused) return notRendered(p, refused);

    const used = { ms: 0 };
    try {
      return await renderReserved(p, used);
    } finally {
      browserMs += used.ms;
      checkHeld += used.ms - PAGE_RESERVE_MS;
      rendering -= 1;
      forRoom.splice(0).forEach((resolve) => resolve());
    }
  }

  async function renderReserved(p: Picked, used: { ms: number }): Promise<RenderedPage> {
    // Both sides at the one address the crawl read the page at; the page keeps its URL as its key.
    const at = input.addressOf(p.url);
    const staticSide = await side(at, 'static', used);
    if (!staticSide.ok) return notRendered(p, staticSide.reason);
    if (!fits(REQUEST_TIMEOUT_MS)) return notRendered(p, 'out_of_time');
    const renderedSide = await side(at, 'rendered', used);
    if (!renderedSide.ok) return notRendered(p, renderedSide.reason);
    if (!fits(measureAllowanceMs(staticSide.html.length + renderedSide.html.length))) {
      return notRendered(p, 'out_of_time');
    }
    let reading: RenderedReading | null;
    try {
      reading = await input.read(staticSide.html, renderedSide.html, at);
    } catch {
      reading = null;
    }
    if (reading === null) return notRendered(p, 'measure_failed');
    const m = measureReading(reading, input.previousStates.get(p.url) ?? null);
    if (!m.measured) return notRendered(p, m.reason);
    // A page whose links cannot be read keeps its measurement and carries no links: it is not
    // evidence for js_only_navigation, and nothing else reads them.
    const capped = (
      [
        ['static', staticSide],
        ['rendered', renderedSide],
      ] as const
    ).flatMap(([s, reply]) => (reply.reachedCap ? [s] : []));
    return {
      ...p,
      rendered: true,
      without_js: m.without_js,
      ...(reading.links === null ? {} : { links: reading.links }),
      ...(capped.length ? { reached_render_cap: capped } : {}),
    };
  }

  /**
   * Today's budget is asked once a phase, before any of its pages: for the phase's whole allowance.
   * Refused, or unreadable, no page of the phase renders. Granted, it is settled once, at the browser
   * time the phase counted, after every page of the phase has finished.
   */
  const allowanceMs = allowanceFor(sample.length);
  let settleFailed = false;
  if (!stopped && sample.length > 0 && allowanceMs < PAGE_RESERVE_MS) stopped = 'check_cap';
  // Before the budget is asked, so a phase with no time for one request reserves nothing.
  if (!stopped && sample.length > 0 && !fits(REQUEST_TIMEOUT_MS)) stopped = 'out_of_time';
  let reserved = false;
  let stoppedAtBudget: NotRenderedReason | null = null;
  if (!stopped && sample.length > 0) {
    try {
      reserved = (await input.daily.reserve(allowanceMs, input.caps.perDayMs)) === true;
      if (!reserved) stopped = stoppedAtBudget = 'daily_cap';
    } catch {
      stopped = stoppedAtBudget = 'daily_budget_unavailable';
    }
  }

  const results: RenderedPage[] = new Array(sample.length);
  let next = 0;
  const worker = async () => {
    while (next < sample.length) {
      const i = next++;
      results[i] = await renderPage(sample[i]!, allowanceMs);
    }
  };
  // Every worker is waited for, even after one throws, so no request is still open when the budget
  // is settled; a throw is passed on only after the settle. The other workers go on taking pages from
  // the queue until it is empty, and the results of the check are then discarded with the throw.
  const ran = await Promise.allSettled(
    Array.from(
      {
        length: Math.min(validInFlight(input.inFlight ?? RENDER_IN_FLIGHT_DEFAULT), sample.length),
      },
      worker,
    ),
  );

  if (reserved) {
    try {
      await input.daily.settle(allowanceMs, browserMs);
    } catch {
      settleFailed = true;
    }
  }
  const thrown = ran.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  return { results, browserMs, settleFailed, thrown, stoppedAtBudget };
}
