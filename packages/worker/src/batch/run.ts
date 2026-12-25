import { RequestTiming } from './timing.js';
import { canonicalizeUrl } from '@crawlmouse/engine/worker';
import { BatchPartialSchema, type BatchResult, type RobotsEvidence } from '@crawlmouse/types/v2';
import type { Clock } from '../clock.js';
import type { Fetcher } from '../fetch/fetcher.js';
import { CANARY, CRAWL, CRAWLERS } from '../identities.js';
import { siteKeyOf } from '../politeness/site-key.js';
import type { Sites } from '../politeness/sites.js';
import { bounded, CAPS } from '../rows/bounded.js';
import { bodyExcerpt, storedUrl, userAgentOf } from '../rows/evidence.js';
import { LOCAL_VANTAGE, type Vantage } from '../vantage.js';
import { runAccess } from './access.js';
import { Budget } from './budget.js';
import { runCrawl } from './crawl.js';
import { DeclarationCache, fetchDeclarations } from './declarations.js';
import { Findings } from './findings.js';
import { inlineReader, type PageReader } from '../reader/read.js';
import { BatchPacing } from './pacing.js';
import type { FetchContext } from './polite-fetch.js';
import { batchIdOf, urlsOf, type BatchRequest } from './request.js';
import { BatchRobots, type OriginRules, type RobotsCache } from './site-rules.js';

/** Runs one batch to its result. Shared state (sites, robots cache) lives in `deps` and outlives it. */

export interface BatchDeps {
  clock: Clock;
  sites: Sites;
  fetcher: Fetcher;
  robotsCache: RobotsCache;
  /** Reads pages; the server passes the reader thread. Inline when not given, as tests run it. */
  reader?: PageReader;
  /** Where requests leave from; off Fly and unreleased when not given, as tests run it. */
  vantage?: Vantage;
  /** What origins answered for their declaration files, across batches; this batch's own when not given. */
  declarationCache?: DeclarationCache;
}

/**
 * The result's shapes are the contract's (`packages/types/src/v2/worker-batch.ts`): RobotsEvidence,
 * Finding and BatchResult, so a consumer parses a result with BatchResultSchema without this package.
 */
export type { BatchResult, RobotsEvidence };

/** What both kinds of result carry: the keys the two variants share. */
type ResultCommon = Omit<BatchResult, 'kind'>;

export interface Progress {
  urls_done: number;
  urls_total: number;
  requests: number;
  /** Pages fetched so far, counted as the result counts them: `outcome === 'fetched'`. */
  pages: number;
  /** Link edges read so far: the result's `link_edges`, as they arrive. */
  links: number;
  /** Whether the batch's first URL was served to us: the homepage, in a check's first batch. */
  homepage_read: boolean;
}

/** A finished page as the live screen shows it, with the fields its stored row will hold. */
export interface LivePage {
  url: string;
  status: number;
  ms: number;
  links: number;
  identity: string;
  /** Its first links, bounded (crawl.ts); the stored batch brings the rest. */
  edges: { from: string; to: string; js_only: boolean }[];
}

/** What one finished page adds to `Progress`. An access batch reads no page into the map. */
export interface PageCounts {
  pages: number;
  links: number;
  /** Null for a page the map would not draw: not fetched, or its links not read. */
  live: LivePage | null;
  /** This is the batch's first URL, and it was served to us. */
  homepage: boolean;
}

export async function runBatch(
  req: BatchRequest,
  deps: BatchDeps,
  onProgress: (p: Progress, live?: LivePage) => void = () => undefined,
): Promise<BatchResult> {
  const startedAt = deps.clock.now();
  const budget = new Budget(req.budget, deps.clock);
  const timing = new RequestTiming(deps.clock);
  const pacing = new BatchPacing();
  const ctx: FetchContext = {
    sites: deps.sites,
    fetcher: timing.wrap(deps.fetcher),
    budget,
    asked: new Map(),
    pacing,
    abort: new AbortController(),
  };
  const findings = new Findings();
  const tokens =
    req.kind === 'access' ? [...CRAWLERS.map((c) => c.robotsToken!), CANARY.robotsToken!] : [];
  const robots = new BatchRobots(ctx, deps.robotsCache, tokens);
  const requested = urlsOf(req);
  // R1: a continuation's batch asks its sites more gently, robots.txt included. Sites.pace only
  // ever slows a site.
  if (req.pace) {
    for (const key of new Set(requested.map((u) => deps.sites.keyOf(u)))) {
      deps.sites.pace(key, req.pace.min_gap_ms);
    }
  }
  let urlsDone = 0;
  let pagesRead = 0;
  let linksRead = 0;
  let homepageRead = false;
  const pageDone = (read?: PageCounts) => {
    pagesRead += read?.pages ?? 0;
    linksRead += read?.links ?? 0;
    homepageRead ||= read?.homepage ?? false;
    onProgress(
      {
        urls_done: ++urlsDone,
        urls_total: requested.length,
        requests: budget.used.requests,
        pages: pagesRead,
        links: linksRead,
        homepage_read: homepageRead,
      },
      read?.live ?? undefined,
    );
  };
  // robots.txt for every origin first: one that blocks the site keeps the whole batch from fetching.
  const blocked = await robots.preload(requested);
  if (blocked && 'reason' in blocked) findings.notRequested(blocked);
  const run = {
    ctx,
    robots,
    findings,
    clock: deps.clock,
    reader: deps.reader ?? inlineReader,
    checkId: req.check_id,
    blocked,
    pageDone,
    vantage: deps.vantage ?? LOCAL_VANTAGE,
  };

  const done =
    req.kind === 'access' ? await runAccess(run, req.pages) : await runCrawl(run, req.urls);
  const origins = (await robots.all()).filter((o): o is OriginRules => !('reason' in o));
  for (const o of origins) findings.origin(o);
  if (budget.exhausted) findings.budgetSpent(budget.exhausted);
  // The batch's own sites, and any other key of those sites a redirect reached (F-018).
  const ownSites = new Set(requested.map((u) => siteKeyOf(u)));
  const keys = new Set(requested.map((u) => deps.sites.keyOf(u)));
  for (const [key, site] of ctx.asked!) if (ownSites.has(site)) keys.add(key);
  for (const site of keys) {
    // The stop of this batch's own class: the crawler tests' stop is not the crawl's (R3b).
    const stop = deps.sites.stopOf(site, req.kind === 'crawl' ? 'crawl' : 'tests');
    if (stop && stop.at >= startedAt) findings.stopped(site, stop);
  }
  const reasons = findings.partialReasons();
  // After the pages and after their accounting: a declaration takes from the same budget and limiter,
  // so a spent budget leaves a declaration unrequested, never a page, and what became of each is on
  // its own record, not in the batch's coverage, findings or partial reasons.
  const declarations =
    req.kind === 'crawl'
      ? await fetchDeclarations(
          { ...run, cache: deps.declarationCache ?? new DeclarationCache(deps.clock) },
          req.urls[0]!,
        )
      : [];
  const common: ResultCommon = {
    batch_id: batchIdOf(req),
    check_id: req.check_id,
    site_id: req.site_id,
    started_at: new Date(startedAt).toISOString(),
    finished_at: new Date(deps.clock.now()).toISOString(),
    requests: budget.used.requests,
    bytes: budget.used.bytes,
    coverage: { urls_requested: requested.length, urls_complete: done.complete },
    partial: BatchPartialSchema.parse(reasons.length ? { reasons } : null),
    findings: findings.list(),
    robots: origins.map(robotsEvidence),
    declarations,
    timing: timing.summary(),
    pacing: pacing.list(),
  };
  if ('rows' in done) return { ...common, kind: 'access', access_tests: done.rows };
  // Compared in the canonical spelling the edges use, so a page already crawled is not rediscovered.
  // A chain's last Location counts only when it was requested: a stopped redirect's was not.
  const crawled = new Set([...requested, ...done.landed].map((u) => canonicalizeUrl(u)));
  // Named as first linked (F-252), so the next batch asks the address the site wrote.
  const discovered = [...new Set(done.link_edges.map((e) => e.to_url))]
    .filter((u) => !crawled.has(u))
    .map((u) => done.linked.get(u) ?? u);
  return {
    ...common,
    kind: 'crawl',
    pages: done.pages,
    link_edges: done.link_edges,
    discovered_urls: discovered,
    external_links: done.external,
  };
}

function robotsEvidence(o: OriginRules): RobotsEvidence {
  const f = o.reading.fetch;
  return {
    origin: bounded(o.origin, CAPS.origin),
    identity_sent: userAgentOf(f, CRAWL),
    state: o.reading.state,
    why: 'why' in o.reading ? o.reading.why : null,
    status: f.status,
    final_url: storedUrl(f.finalUrl),
    fetched_at: new Date(f.startedAt).toISOString(),
    from_cache: o.fromCache,
    crawl_delay_s: o.crawlDelayS,
    body_excerpt: bodyExcerpt(f),
    // readRobots keeps the file only from a body that was not cut, so a kept file is the whole file.
    body: o.reading.state === 'rules' ? o.reading.file : null,
    body_complete: o.reading.state === 'rules' && o.reading.file !== null,
  };
}
