/**
 * What CC-20b fetches next, as pure functions of what the check holds so far. None of them fetches.
 *
 * - nextCrawlBatch: the next crawl batch's URLs, or null when the crawl is done.
 * - sample: the staged access sample (ARCH-2 §4.2 n+2/n+3, ENGINE-GAP §8.4): stage 1 always, and
 *   stage 2 when the stage-1 rows show a difference.
 * - renderCandidates: what CC-14's renderCheck needs besides its client, caps and budget.
 *
 * `buildCheck` recomputes the sample and the empty-root picks from the same rows. It refuses an access
 * test of a page outside the sample, and a render of a page that is neither a sampled page the
 * graded phase may render (`renderable`) nor one of the empty-root picks (`plannedEmptyRoots`). It does
 * not recompute which of those sampled pages the graded phase picked under its cap.
 */
import type {
  AccessBatchResult,
  AccessTest,
  CrawlBatchResult,
  Fix,
  PageResult,
} from '@crawlmouse/types/v2';
import { inSiteScope } from '../../extract.js';
import { MAX_TEMPLATE_KEY_LENGTH, MAX_URL_LENGTH } from '../batch-bounds.js';
import { canonicalizeUrl } from '../../url-canonical.js';
import { CRAWLER_REGISTRY_V2 } from '../crawler-registry.js';
import {
  EMPTY_ROOT_MAX_RENDERS,
  emptyRoot,
  selectEmptyRoots,
  type EmptyRootCandidate,
} from '../render/empty-root.js';
import { readAddress } from '../packets/served-at.js';
import { OPEN_FIX_MAX_RENDERS, REPLACEMENT_MAX_RENDERS } from '../render/group-sample.js';
import { readableGroups } from '../render/readable-groups.js';
import { FREE_MAX_RENDERS, type RenderCandidate } from '../render/sample.js';
import type { RenderCheckInput } from '../render/run.js';
import type { JsTextState } from '../render/state.js';
import { isGraded } from '../grade/technical-seo.js';
import type { Assembled } from './assemble.js';
import { batchNumber, notAsked } from './batches.js';
import type { Seed } from './types.js';

/** URLs per crawl batch: the worker's MAX_URLS_PER_BATCH. */
export const CRAWL_BATCH_URLS = 50;
/**
 * Stage 1's bounds (ENGINE-GAP §8.4): at most STAGE1_TEMPLATES templates covered, counting the
 * homepage's and the challenged pages' own; at most STAGE1_CHALLENGED challenged pages; and at most
 * STAGE1_MAX_PAGES pages, which `sample` checks before each template page. The page bound is not
 * implied by the other two: challenged pages can share the homepage's template (a template key leaves
 * the query out). plan.test.ts builds that case.
 */
export const STAGE1_TEMPLATES = 24;
export const STAGE1_CHALLENGED = 2;
export const STAGE1_MAX_PAGES = 25;
/** Stage 2: the sample grows to this many pages in all, starting with these picks. */
export const STAGE2_MAX_PAGES = 50;
export const STAGE2_PICKS = { hubs: 5, deepest: 4, newest: 4 } as const;
/** Fix states in which a client-rendered fix still waits on its rendering (CC-14's open fixes). */
export const AWAITING_FIX_STATUSES: readonly Fix['status'][] = ['open', 'reopened', 'marked_done'];

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The next crawl batch: up to CRAWL_BATCH_URLS URLs nobody has asked for yet, or null when there are
 * none or the crawl has asked for `pageCap` URLs. The homepage seed comes first, then the sitemap
 * seeds as given, then the URLs the batches discovered, batch by batch in the order each found them.
 * When the homepage and the sitemap together are more than the cap, links come before the sitemap:
 * the homepage alone, then the URLs discovered, then sitemap seeds once no discovered URL is left.
 * Every URL is compared in canonical spelling; a URL a request landed on counts as asked for, and one a
 * stopped redirect only names (its row still answers 3xx) does not. Seeds on another host than the
 * homepage's are not crawled (`crawlableSeeds`).
 *
 * R1: `runFrom` is a continuation's first batch number. A row an earlier run's batch (numbered below
 * it) wrote for a URL it did not request (`not_requested`, as a batch cut short writes) is not an ask:
 * the URL is asked again, and the row does not count against `pageCap`. A row of the run's own batches
 * still counts as asked, so a run does not ask again what it could not ask a moment before. Without
 * `runFrom`, every row is an ask, as before.
 *
 * `originals` (issue #627): the pages the site's fixes were first found on, on a check that re-checks
 * them. They come right after the homepage and before the sitemap and the discovered URLs, whichever of
 * those is read first, and count toward `pageCap` like any other. One outside the site the worker would
 * fetch (`crawlableDiscovered`) is not asked. An original is stored in canonical spelling, so where the
 * sitemap lists the page it is asked in the sitemap's spelling (`askedAs`).
 */
export function nextCrawlBatch(
  seeds: readonly Seed[],
  crawl: readonly (Pick<CrawlBatchResult, 'discovered_urls'> &
    Partial<Pick<CrawlBatchResult, 'batch_id'>> & {
      pages: readonly Pick<
        CrawlBatchResult['pages'][number],
        'url' | 'outcome' | 'status_code' | 'final_url'
      >[];
    })[],
  pageCap: number,
  runFrom?: number,
  originals: readonly string[] = [],
): string[] | null {
  const asked = new Set<string>();
  let requested = 0;
  for (const b of crawl) {
    const earlier =
      runFrom !== undefined &&
      b.batch_id !== undefined &&
      batchNumber({ batch_id: b.batch_id }) < runFrom;
    for (const p of b.pages) {
      if (earlier && p.outcome === 'not_requested') continue;
      requested += 1;
      asked.add(canonicalizeUrl(p.url));
      const read = landedOn(p);
      if (read !== null) asked.add(read);
    }
  }
  const room = Math.min(CRAWL_BATCH_URLS, pageCap - requested);
  if (room <= 0) return null;
  const crawlable = crawlableSeeds(seeds);
  const homepage = crawlable.filter((s) => s.source === 'homepage').map((s) => s.url);
  const sitemap = crawlable.filter((s) => s.source === 'sitemap').map((s) => s.url);
  const home = [...homepage, ...originalSeeds(seeds, sitemap, originals)];
  const discovered = crawlableDiscovered(seeds, crawl);
  const unasked = (urls: readonly string[]) => urls.filter((u) => !asked.has(canonicalizeUrl(u)));
  // A sitemap larger than the cap would fill it with no linked page (inbox 083): read links outward
  // from the home page first, the home page alone in the first batch, and sitemap entries only once
  // no link is left to ask, so every page read is linked from one read before it.
  const linksFirst = homepage.length + sitemap.length > pageCap;
  const queue = !linksFirst
    ? [...home, ...sitemap, ...discovered]
    : unasked(home).length > 0
      ? home
      : unasked(discovered).length > 0
        ? discovered
        : sitemap;
  const next: string[] = [];
  for (const raw of queue) {
    const url = canonicalizeUrl(raw);
    if (asked.has(url)) continue;
    asked.add(url);
    next.push(askedAs(raw, url));
    if (next.length === room) break;
  }
  return next.length > 0 ? next : null;
}

/** The originals the crawler may ask for, in the order given, each as the sitemap spells it. */
function originalSeeds(
  seeds: readonly Seed[],
  sitemap: readonly string[],
  originals: readonly string[],
): string[] {
  if (originals.length === 0) return [];
  const spelled = new Map(sitemap.map((u) => [canonicalizeUrl(u), u]));
  return crawlableDiscovered(seeds, [{ discovered_urls: [...originals] }]).map(
    (u) => spelled.get(canonicalizeUrl(u)) ?? u,
  );
}

/**
 * The address a URL is requested at (F-252): the spelling the site wrote, in a link or its sitemap,
 * without its fragment, which is never sent. The canonical spelling drops a trailing slash, and a
 * server that answers `/about/` and not `/about` answers it 404; one that redirects pays a second
 * paced request. Pages are still compared, and their rows keyed, in canonical spelling: the worker
 * keys a row on the canonical spelling of the URL it was asked. A spelling past the worker's URL
 * limit is asked in its canonical spelling, which is within it.
 */
export function askedAs(raw: string, canonical: string = canonicalizeUrl(raw)): string {
  if (raw === canonical) return raw;
  const u = new URL(raw);
  u.hash = '';
  // Where the two would send the same request (the root's slash, a default port), the canonical one.
  if (u.href === new URL(canonical).href || u.href.length > MAX_URL_LENGTH) return canonical;
  return u.href;
}

/**
 * The seeds the crawl requests: the homepage's, and the sitemap's on the homepage's host and the
 * default port, within the worker's URL limit. A sitemap can list another host (www against the
 * apex), port, or a URL past that limit; those are neither crawled nor counted as discovered.
 */
export function crawlableSeeds(seeds: readonly Seed[]): Seed[] {
  const home = seeds.find((s) => s.source === 'homepage');
  const host = home ? new URL(home.url).hostname : null;
  return seeds.filter((s) => {
    if (s.source === 'homepage' || host === null) return true;
    const url = new URL(s.url);
    return (
      url.hostname === host && url.port === '' && canonicalizeUrl(s.url).length <= MAX_URL_LENGTH
    );
  });
}

/**
 * The URLs the batches discovered that the worker would fetch for the site (`inSiteScope`: its host or
 * the www twin, on the default port; within MAX_URL_LENGTH), batch by batch in the order each found
 * them. Any other link is neither crawled nor counted as discovered: a batch holding it would be
 * refused whole.
 */
export function crawlableDiscovered(
  seeds: readonly Seed[],
  crawl: readonly Pick<CrawlBatchResult, 'discovered_urls'>[],
): string[] {
  const home = seeds.find((s) => s.source === 'homepage');
  const site = home ? new URL(home.url) : null;
  return crawl
    .flatMap((b) => b.discovered_urls)
    .filter(
      (u) =>
        canonicalizeUrl(u).length <= MAX_URL_LENGTH &&
        (site === null || inSiteScope(new URL(u), site)),
    );
}

/**
 * Where a crawl row's request landed, in canonical spelling: its final URL when the row's own status is
 * not a redirect, so the URL was requested and answered. A stopped chain's row keeps the redirect's
 * status and names a Location nobody requested (worker crawl.ts `landed`).
 */
export function landedOn(
  p: Pick<CrawlBatchResult['pages'][number], 'final_url' | 'status_code'>,
): string | null {
  if (p.final_url === null || p.status_code === null) return null;
  if (p.status_code >= 300 && p.status_code < 400) return null;
  return canonicalizeUrl(p.final_url);
}

/**
 * The address to ask a crawled page at again (F-252), as an access test does: where its request
 * answered, when that is the same page (`/about` that answered at `/about/`), so the test asks what
 * the crawl was served rather than a spelling the server may answer 404. Otherwise, a page redirected
 * to another, a stopped redirect, or no answer, the row's own address.
 */
export function answeredAt(
  p: Pick<CrawlBatchResult['pages'][number], 'url' | 'final_url' | 'status_code'>,
): string {
  return p.final_url !== null && landedOn(p) === p.url ? askedAs(p.final_url, p.url) : p.url;
}

/**
 * The pages a check holds a crawler test of, which an access stage does not plan again: a page with a
 * crawler's row on it, measured or not (the build's own reading, build.ts `sampleDone`).
 *
 * R1: `runFrom` is a continuation's first batch number. A page an earlier run's batch (numbered below
 * it) wrote rows for with no request in any of them (`notAsked`: the batch was cut before the page)
 * is not counted, so the continuation tests it; readBatches then reads the later rows. A page on which
 * a request was made counts as tested however few of its crawlers were asked, so the continuation does
 * not post it (continued-build.test.ts, "never plans again a page a request was made on"). A page of
 * the run's own batches counts as tested, so a run does not test again what it could not test a
 * moment before. Without `runFrom`, a page with a crawler row counts, as before.
 */
export function testedPages(
  access: readonly Pick<AccessBatchResult, 'batch_id' | 'access_tests'>[],
  runFrom?: number,
): Set<string> {
  const tested = new Set<string>();
  for (const b of access) {
    const earlier = runFrom !== undefined && batchNumber(b) < runFrom;
    const byPage = new Map<string, AccessTest[]>();
    for (const t of b.access_tests) byPage.set(t.page_url, [...(byPage.get(t.page_url) ?? []), t]);
    for (const [url, rows] of byPage) {
      if (!rows.some((t) => t.identity_role === 'crawler')) continue;
      if (earlier && rows.every(notAsked)) continue;
      tested.add(url);
    }
  }
  return tested;
}

export type SampleReason =
  | 'homepage'
  | 'challenged'
  | 'template'
  | 'hub'
  | 'deepest'
  | 'newest'
  | 'template_fill'
  | 'tested_earlier';

export interface SampledPage {
  url: string;
  template_key: string;
  stage: 1 | 2;
  picked_for: SampleReason;
}

export interface Sample {
  stage1: SampledPage[];
  /** Null until stage 1's access rows are in; then whether they call for stage 2. */
  stage2_needed: boolean | null;
  /** The stage-2 pages, when stage 2 is needed; otherwise none. */
  stage2: SampledPage[];
}

const SERVED: ReadonlySet<string> = new Set(['allowed', 'allowed_thin']);
const SCORED = CRAWLER_REGISTRY_V2.filter((e) => e.scored).map((e) => e.token);

const byRank = (a: PageResult, b: PageResult) =>
  (b.pagerank_share ?? -1) - (a.pagerank_share ?? -1) || byText(a.url, b.url);

/**
 * The staged sample from the crawl. Only pages answering 200 with HTML are tested as crawlers, except
 * the challenged ones, which are the point. Stage 1: the homepage; up to STAGE1_CHALLENGED pages our
 * crawler was challenged on, by URL; then one page of each template, largest template first, its
 * highest-PageRank page, until STAGE1_TEMPLATES templates are covered (STAGE1_MAX_PAGES says why
 * that holds the stage to 25 pages).
 *
 * Stage 2 is needed when, on the stage-1 pages, a scored crawler's verdict on some page differs from
 * its verdict on the homepage (on the first stage-1 page when the homepage is not in the sample), or
 * a browser control was not served. A page the batch did not ask for is not compared. It adds the top hubs by PageRank, the deepest pages, the newest by
 * sitemap lastmod, then one page per template round-robin, largest template first, to STAGE2_MAX_PAGES.
 *
 * R1: a page an earlier run's crawler tests tested (`tested_earlier`) stays in the sample, so the
 * evidence that run paid for is kept and not asked for again. A continuation that crawls more can move
 * the templates' sizes and the PageRank the picks read, and a tested page the picks no longer hold
 * would be refused by `buildCheck`. Such a page joins stage 1 after its own picks, before stage 2 is
 * decided: the earlier run's verdicts on it are read as they were then.
 *
 * The bounds (R1 step 7): a kept page counts toward them. Stage 1 makes a pick (the homepage, a
 * challenged page, a template's page) only while its picks and the kept pages it has not picked come to
 * fewer than STAGE1_MAX_PAGES, and stage 2 fills to STAGE2_MAX_PAGES counting them, as it counts every
 * stage-1 page. So a continuation picks new pages only up to what the kept pages leave. The kept pages
 * are what an earlier sample posted; with at most STAGE2_MAX_PAGES of them the sample holds at most
 * STAGE2_MAX_PAGES (plan.property.test.ts, "keeps every kept page, picks new stage-1 pages only up
 * to…"). Why this rule: a kept page cannot be dropped (the build would refuse its tests), so the
 * bound gives way on new picks, the smallest change that keeps both. A check no continuation crawled
 * more has no kept page, the bound checks read as before, and it is sampled as before.
 */
export function sample(
  assembled: Pick<Assembled, 'pages' | 'rows' | 'homepage_url' | 'access_tests'> &
    Partial<Pick<Assembled, 'tested_earlier'>>,
): Sample {
  const { pages, rows, homepage_url } = assembled;
  // A page whose template key the worker would refuse in an access batch is not tested, whichever
  // way it would be picked.
  const testable = (p: PageResult) => p.template_key.length <= MAX_TEMPLATE_KEY_LENGTH;
  const eligible = pages.filter((p) => p.status_code === 200 && p.is_html && testable(p));
  const picked: SampledPage[] = [];
  const taken = new Set<string>();
  const covered = new Set<string>();
  const take = (p: PageResult, stage: 1 | 2, picked_for: SampleReason) => {
    if (taken.has(p.url)) return;
    taken.add(p.url);
    covered.add(p.template_key);
    picked.push({ url: p.url, template_key: p.template_key, stage, picked_for });
  };
  // R1: the kept pages hold places in stage 1 before any pick is made (see above).
  const earlier = assembled.tested_earlier ?? new Set<string>();
  const kept = pages.filter((p) => earlier.has(p.url));
  const keptLeft = () => kept.filter((p) => !taken.has(p.url)).length;
  const room1 = () => picked.length + keptLeft() < STAGE1_MAX_PAGES;
  const home = eligible.find((p) => p.url === homepage_url);
  if (home && room1()) take(home, 1, 'homepage');
  pages
    .filter((p) => rows.get(p.url)?.response === 'challenged' && testable(p))
    .slice(0, STAGE1_CHALLENGED)
    .forEach((p) => room1() && take(p, 1, 'challenged'));
  const templates = templatesBySize(eligible);
  for (const [key, members] of templates) {
    if (!room1() || covered.size >= STAGE1_TEMPLATES) break;
    if (!covered.has(key)) take(members[0]!, 1, 'template');
  }
  kept.forEach((p) => take(p, 1, 'tested_earlier'));
  const stage1 = [...picked];

  const stage2_needed = stage2Needed(stage1, assembled.access_tests, homepage_url);
  if (!stage2_needed) return { stage1, stage2_needed, stage2: [] };

  const room = () => picked.length < STAGE2_MAX_PAGES;
  const rest = () => eligible.filter((p) => !taken.has(p.url));
  const pick = (list: PageResult[], n: number, why: SampleReason) =>
    list.slice(0, n).forEach((p) => room() && take(p, 2, why));
  pick([...rest()].sort(byRank), STAGE2_PICKS.hubs, 'hub');
  pick(
    rest()
      .filter((p) => p.depth !== null)
      .sort((a, b) => b.depth! - a.depth! || byText(a.url, b.url)),
    STAGE2_PICKS.deepest,
    'deepest',
  );
  pick(
    rest()
      .filter((p) => p.sitemap_lastmod !== null)
      .sort((a, b) => byText(b.sitemap_lastmod!, a.sitemap_lastmod!) || byText(a.url, b.url)),
    STAGE2_PICKS.newest,
    'newest',
  );
  const queues = templatesBySize(rest()).map(([, members]) => [...members]);
  while (room() && queues.some((q) => q.length > 0)) {
    for (const q of queues) if (room() && q.length > 0) take(q.shift()!, 2, 'template_fill');
  }
  return { stage1, stage2_needed, stage2: picked.slice(stage1.length) };
}

/** Templates largest first (ties by key), each with its pages by PageRank. */
function templatesBySize(pages: readonly PageResult[]): [string, PageResult[]][] {
  const groups = new Map<string, PageResult[]>();
  for (const p of pages) groups.set(p.template_key, [...(groups.get(p.template_key) ?? []), p]);
  return [...groups.entries()]
    .map(([k, ms]) => [k, ms.sort(byRank)] as [string, PageResult[]])
    .sort((a, b) => b[1].length - a[1].length || byText(a[0], b[0]));
}

/**
 * The rows a stage measured. When it left anything unasked, its last request is left out too if it
 * measured nothing: the batch asks one request at a time, and a worker release before S-511 cut the one
 * in flight when the time ended to what was left, so it failed with timing. Every row that shows that
 * request carries its moment (a control's, shown on each crawler's row of the page).
 */
function measured(rows: readonly AccessTest[]): AccessTest[] {
  const asked = rows.filter((t) => !notAsked(t));
  if (asked.length === rows.length) return asked;
  const last = asked.reduce((at, t) => Math.max(at, Date.parse(t.tested_at)), 0);
  return asked.filter((t) => t.verdict !== 'not_measured' || Date.parse(t.tested_at) !== last);
}

/**
 * Stage 2 looks closer at a difference stage 1 found. A row nothing was asked for shows none, and
 * asking for more pages cannot finish a batch that ran out of time, so those rows are left out.
 *
 * A check whose stage 2 was already asked for under the rule that counted them keeps it, so its tests
 * stay inside the sample `buildCheck` recomputes.
 */
function stage2Needed(
  stage1: readonly SampledPage[],
  tests: readonly AccessTest[],
  homepage: string,
): boolean | null {
  const on = new Set(stage1.map((p) => p.url));
  const stage2Ran = tests.some((t) => !on.has(t.page_url));
  const stage1Rows = tests.filter((t) => on.has(t.page_url));
  const needed = differs(stage1, measured(stage1Rows), homepage);
  if (needed !== true && stage2Ran) return differs(stage1, tests, homepage);
  // With stage-1 rows but none of them measured, there is no difference to look at.
  return needed ?? (stage1Rows.length > 0 ? false : null);
}

/** Null when no stage-1 page has a row. */
function differs(
  stage1: readonly SampledPage[],
  tests: readonly AccessTest[],
  homepage: string,
): boolean | null {
  const on = new Set(stage1.map((p) => p.url));
  const rows = tests.filter((t) => on.has(t.page_url));
  if (rows.length === 0) return null;
  if (rows.some((t) => t.identity_role === 'control' && !SERVED.has(t.verdict))) return true;
  const reference = on.has(homepage) ? homepage : stage1[0]!.url;
  return SCORED.some((ua) => {
    const verdicts = rows.filter((t) => t.identity_role === 'crawler' && t.ua === ua);
    const at = verdicts.find((t) => t.page_url === reference)?.verdict;
    return at !== undefined && verdicts.some((t) => t.verdict !== at);
  });
}

/** CC-14's RenderCheckInput, less what only the network step holds: client, caps, budget, pacing. */
export type RenderPlan = Pick<
  RenderCheckInput,
  | 'candidates'
  | 'openFixTemplates'
  | 'maxRenders'
  | 'previousStates'
  | 'groups'
  | 'maxOpenFixRenders'
  | 'maxReplacementRenders'
  | 'originals'
> &
  Required<Pick<RenderCheckInput, 'emptyRootCandidates' | 'maxEmptyRootRenders'>>;

/**
 * `read_at` when the crawl read the page at another address than its URL; nothing otherwise. `null`
 * when the crawl's 200 answered at an address a render does not request (another host, http, another
 * port, credentials): the render would read whatever answers at the URL instead, so it does not render
 * the page (sample.ts `renderable`).
 */
const readAtOf = (p: Pick<PageResult, 'url' | 'final_url' | 'status_code'>) => {
  const at = readAddress(p.url, p);
  if (p.status_code === 200 && p.final_url !== null && at !== p.final_url) return { read_at: null };
  return at === p.url ? {} : { read_at: at };
};

/**
 * Every crawled page as a candidate for the empty-root phase (render/empty-root.ts), with its crawl
 * row's `content_features.client_rendered` (false when the row has none). A page is a PageResult only
 * when our crawler fetched it under our robots.txt group.
 */
export function emptyRootPool(
  assembled: Pick<Assembled, 'pages' | 'content'>,
): EmptyRootCandidate[] {
  return assembled.pages.map((p) => ({
    url: p.url,
    template_key: p.template_key,
    kind: p.kind,
    status_code: p.status_code,
    is_html: p.is_html,
    pagerank_share: p.pagerank_share,
    fetched_under_our_robots: true,
    ...readAtOf(p),
    client_rendered: assembled.content.get(p.url)?.client_rendered === true,
  }));
}

/**
 * The URLs of the empty-root pages the empty-root phase can render: `selectEmptyRoots` over this
 * crawl, at EMPTY_ROOT_MAX_RENDERS. What `buildCheck` admits a render of besides the sample.
 */
export const plannedEmptyRoots = (assembled: Pick<Assembled, 'pages' | 'content'>): Set<string> =>
  new Set(selectEmptyRoots(emptyRootPool(assembled), EMPTY_ROOT_MAX_RENDERS).map((p) => p.url));

/** The URLs of the crawled pages `emptyRoot` holds for: the pages that make a template present. */
export const emptyRootUrls = (assembled: Pick<Assembled, 'pages' | 'content'>): Set<string> =>
  new Set(
    emptyRootPool(assembled)
      .filter(emptyRoot)
      .map((p) => p.url),
  );

/**
 * The template keys the site's fixes of `type` still waiting on rendering name (AWAITING_FIX_STATUSES),
 * once each, sorted: what that type's rendered-page detector gives a record to whether or not the
 * template is present.
 */
export function awaitingTemplates(
  fixes: readonly Pick<Fix, 'type' | 'status' | 'template_key'>[],
  type: 'client_rendered_template' | 'js_only_navigation',
): string[] {
  return [
    ...new Set(
      fixes
        .filter((f) => f.type === type && AWAITING_FIX_STATUSES.includes(f.status))
        .flatMap((f) => (f.template_key === null ? [] : [f.template_key])),
    ),
  ].sort();
}

/**
 * The template keys the site's client-rendered fixes still waiting on rendering name: what the graded
 * phase renders first, and what the client-rendered detector gives a record to whether or not the
 * template is present.
 */
export const awaitingShellTemplates = (
  fixes: readonly Pick<Fix, 'type' | 'status' | 'template_key'>[],
): string[] => awaitingTemplates(fixes, 'client_rendered_template');

const candidateOf = (p: PageResult): RenderCandidate => ({
  url: p.url,
  template_key: p.template_key,
  kind: p.kind,
  status_code: p.status_code,
  is_html: p.is_html,
  pagerank_share: p.pagerank_share,
  // A page is a PageResult only when our crawler fetched it under our robots.txt group.
  fetched_under_our_robots: true,
  ...readAtOf(p),
});

/** The graded pages of the crawl among `originals`, as render candidates, in the order given. */
export function originalCandidates(
  assembled: Pick<Assembled, 'pages'>,
  originals: readonly string[],
): RenderCandidate[] {
  if (originals.length === 0) return [];
  const graded = new Map(assembled.pages.filter(isGraded).map((p) => [p.url, p]));
  return [...new Set(originals)].flatMap((url) => {
    const p = graded.get(url);
    return p === undefined ? [] : [candidateOf(p)];
  });
}

/**
 * The render step's input: the sampled pages (so every graded-phase candidate is a sampled page), the
 * templates of the site's client-rendered fixes still waiting on rendering, FREE_MAX_RENDERS, the
 * pages' states in the previous check, which CC-20b reads from that check's PageResults, and, for the
 * empty-root phase, every crawled page with EMPTY_ROOT_MAX_RENDERS.
 *
 * With `readablePoint` (a check at the Readable-point grade version, build/readable-point.ts), the
 * graded-phase candidates are every graded page of the finished crawl instead of the sampled ones, and
 * `groups` gives each its Readable group, so the graded phase picks one page per group, largest first
 * (render/group-sample.ts). Without it the plan is today's, and carries no `groups`.
 *
 * With `fairRules` as well (a check at the fair-rules grade version, issue #595), the groups come before
 * the open-fix templates, which take at most OPEN_FIX_MAX_RENDERS, and up to REPLACEMENT_MAX_RENDERS
 * more graded pages are rendered while a Readable floor is unmet. That version has `readablePoint` on
 * too: without the groups `fairRules` changes nothing here.
 */
export function renderCandidates(
  assembled: Pick<Assembled, 'pages' | 'content'>,
  sampled: readonly SampledPage[],
  fixes: readonly Pick<Fix, 'type' | 'status' | 'template_key'>[],
  previousStates: ReadonlyMap<string, JsTextState>,
  options: {
    readablePoint?: boolean;
    fairRules?: boolean;
    /** The pages to prefer on a re-check, most wanted first (render/originals.ts); none when left out. */
    originals?: readonly string[];
  } = {},
): RenderPlan {
  const inSample = new Set(sampled.map((s) => s.url));
  const graded = assembled.pages.filter(isGraded);
  const pool =
    options.readablePoint === true ? graded : assembled.pages.filter((p) => inSample.has(p.url));
  const candidates = pool.map(candidateOf);
  const originals = originalCandidates(assembled, options.originals ?? []);
  const openFixTemplates = awaitingShellTemplates(fixes);
  return {
    candidates,
    openFixTemplates,
    maxRenders: FREE_MAX_RENDERS,
    previousStates,
    ...(options.readablePoint === true ? { groups: readableGroups(graded) } : {}),
    ...(options.readablePoint === true && options.fairRules === true
      ? {
          maxOpenFixRenders: OPEN_FIX_MAX_RENDERS,
          maxReplacementRenders: REPLACEMENT_MAX_RENDERS,
        }
      : {}),
    ...(originals.length > 0 ? { originals } : {}),
    emptyRootCandidates: emptyRootPool(assembled),
    maxEmptyRootRenders: EMPTY_ROOT_MAX_RENDERS,
  };
}
