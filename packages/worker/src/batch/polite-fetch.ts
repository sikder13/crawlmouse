import { REDIRECT_STATUSES as REDIRECT_STATUS_LIST } from '@crawlmouse/types/v2';
import {
  MAX_BODY_BYTES,
  type FetchOutcome,
  type Fetcher,
  type Hop,
  type RedirectStop,
} from '../fetch/fetcher.js';
import type { Identity } from '../identities.js';
import { MAX_URL_LENGTH } from '../rows/bounded.js';
import { siteKeyOf } from '../politeness/site-key.js';
import {
  RETRIES_ON_429,
  stopClassOf,
  type SiteStop,
  type Sites,
  type StopClass,
} from '../politeness/sites.js';
import { paceSignalOf } from '../politeness/pace.js';
import type { Budget, BudgetKind } from './budget.js';
import type { BatchPacing } from './pacing.js';

/**
 * A request as the batch makes it: paced by the site's limiter, taken from the batch budget, refused
 * while the site is stopped, and with redirects followed one paced request at a time. Every hop is a
 * request in its own right, so a redirect chain cannot exceed the site's rate.
 */

export const MAX_REDIRECTS = 5;
/** The contract's redirect statuses: a hop the worker follows is one a row's schema accepts. */
const REDIRECT_STATUSES = new Set(REDIRECT_STATUS_LIST);

export interface FetchContext {
  sites: Sites;
  fetcher: Fetcher;
  budget: Budget;
  /** Each politeness key this batch requested, with its registrable domain (`batch/run.ts`). */
  asked?: Map<string, string>;
  /** The pace each site was asked at, for the batch's result. */
  pacing?: BatchPacing;
  /** Aborted once a budget is spent, so the batch's queued requests are dropped without a start. */
  abort: AbortController;
}

export type NotRequested =
  | { reason: 'budget'; budget: BudgetKind }
  | { reason: 'site_stopped'; site: string; stop: SiteStop };

/**
 * A request's outcome. `cut` is set when a redirect chain was stopped by the batch or a site stop
 * before its target could be checked: the response received is kept, and the reason goes alongside.
 */
export type Requested =
  /** `answeredBy`: the URL of the last request made, whose outcome is the one `fetch` holds. */
  { fetch: FetchOutcome; cut?: NotRequested; answeredBy: string } | { notRequested: NotRequested };

/** Whether a redirect target may be requested, and if not, why. */
export type RedirectGate =
  | { allowed: true }
  | { stop: 'robots_disallowed' | 'robots_unreadable' | 'origin_limit' }
  | { notRequested: NotRequested };

export interface RequestPolicy {
  /** `stop`: a redirect to another registrable domain is recorded, not requested. */
  offSite: 'stop' | 'follow';
  /** robots.txt's say on a redirect target. Omitted: every target may be requested. */
  gate?: (url: string) => Promise<RedirectGate>;
  /** The decoded body cap for each request, when it is below MAX_BODY_BYTES. */
  maxBytes?: number;
  /** How much of each body to keep and read, when less than the fetcher keeps. */
  keepBytes?: number;
  /** `false`: a redirect is returned as it answered and its Location is not requested. */
  follow?: boolean;
  /**
   * `false`: a 429 to this request does not count towards stopping the site, and its answer, whatever
   * it is, does not change the site's pace. For requests the batch makes beside its pages (the
   * declaration files), so a path a site rate-limits on its own cannot stop the crawl of its pages,
   * and for requests under a crawler's name, whose answer is a verdict about that crawler.
   */
  countsTowardStop?: boolean;
  /**
   * `true`: a 429 is asked again, up to RETRIES_ON_429 times, once the site's wait is over, so a
   * request to slow down does not cost the page (inbox 048). For the pages a batch crawls and tests.
   */
  retryOn429?: boolean;
}

function locationOf(f: FetchOutcome): string | null {
  if (f.status === null || !REDIRECT_STATUSES.has(f.status)) return null;
  const v = f.headers.location;
  return (Array.isArray(v) ? v[0] : v) ?? null;
}

async function oneRequest(
  ctx: FetchContext,
  url: string,
  identity: Identity,
  ceiling: number,
  keepBytes: number | undefined,
  countsTowardStop: boolean,
): Promise<FetchOutcome | NotRequested> {
  const site = ctx.sites.keyOf(url);
  // A stop is kept per class: the crawler tests' does not stop our crawl (R3b).
  const cls = stopClassOf(identity.role);
  const before = refusal(ctx, site, cls);
  if (before) return before;
  const limiter = ctx.sites.limiter(site);
  const scheduled = await limiter.schedule(
    async () => {
      const atStart = refusal(ctx, site, cls);
      if (atStart) return atStart;
      const spent = ctx.budget.take();
      if (spent) {
        ctx.abort.abort();
        return { reason: 'budget', budget: spent } satisfies NotRequested;
      }
      ctx.asked?.set(site, siteKeyOf(url));
      ctx.pacing?.started(site, limiter.gapMs());
      const limits = ctx.budget.requestLimits();
      const f = await ctx.fetcher(url, identity, {
        ...limits,
        maxBytes: Math.min(limits.maxBytes, ceiling),
        ...(keepBytes !== undefined && { keepBytes }),
      });
      ctx.budget.addBytes(f.bytes);
      // Cut off by what the batch had left, rather than by the request's own ceiling.
      if (f.error === 'too_large' && limits.maxBytes < ceiling) {
        ctx.budget.cutByBytes();
        ctx.abort.abort();
      }
      let slowed = false;
      if (countsTowardStop) {
        const header = f.headers['retry-after'];
        const after = Array.isArray(header) ? header[0] : header;
        if (f.status === 429) {
          ctx.sites.record429(site, cls, after);
          slowed = true;
        } else {
          // A redirect points on rather than answering, so the run of 429s goes on through it.
          if (f.status !== null && !REDIRECT_STATUSES.has(f.status))
            ctx.sites.recordAnswer(site, cls);
          const signal = paceSignalOf(f, limits.deadlineMs);
          ctx.sites.recordPace(site, signal, after);
          slowed = signal === 'struggling';
        }
      }
      ctx.pacing?.answered(site, limiter.gapMs(), slowed);
      return f;
    },
    ctx.abort.signal,
    ctx.budget.endsAt(),
  );
  if (scheduled.ran) return scheduled.value;
  // Dropped: the batch was stopped, or the site cannot be asked again before the batch's time ends.
  if (!ctx.budget.exhausted) {
    ctx.budget.outOfTime();
    ctx.abort.abort();
  }
  return { reason: 'budget', budget: ctx.budget.exhausted! };
}

function refusal(ctx: FetchContext, site: string, cls: StopClass): NotRequested | null {
  const stop = ctx.sites.stopOf(site, cls);
  if (stop) return { reason: 'site_stopped', site, stop };
  const spent = ctx.budget.exhausted;
  return spent ? { reason: 'budget', budget: spent } : null;
}

export async function politeFetch(
  ctx: FetchContext,
  url: string,
  identity: Identity,
  policy: RequestPolicy,
): Promise<Requested> {
  const retries = policy.retryOn429 ? RETRIES_ON_429 : 0;
  let last: (Requested & { fetch: FetchOutcome }) | null = null;
  for (let attempt = 0; ; attempt++) {
    let answeredBy = url;
    const r = await followChain(ctx, url, identity, policy, (u) => (answeredBy = u));
    // A retry that could not be made keeps the 429 the page did answer, with why it was not asked again.
    if ('notRequested' in r) return last ? { ...last, cut: r.notRequested } : r;
    last = { ...r, answeredBy };
    if (r.fetch.status !== 429 || attempt >= retries) return last;
  }
}

async function followChain(
  ctx: FetchContext,
  url: string,
  identity: Identity,
  policy: RequestPolicy,
  answered: (url: string) => void,
): Promise<{ fetch: FetchOutcome; cut?: NotRequested } | { notRequested: NotRequested }> {
  const hops: Hop[] = [];
  let current = url;
  // The redirect response that led to `current`, once there is one.
  let previous: FetchOutcome | null = null;
  for (;;) {
    const r = await oneRequest(
      ctx,
      current,
      identity,
      policy.maxBytes ?? MAX_BODY_BYTES,
      policy.keepBytes,
      policy.countsTowardStop ?? true,
    );
    if ('reason' in r) {
      if (!previous) return { notRequested: r };
      // A hop already answered: keep its response, and say why the chain went no further.
      const fetch = {
        ...previous,
        url,
        hops,
        finalUrl: current,
        redirectStop: 'batch_stopped' as const,
      };
      return { fetch, cut: r };
    }
    answered(current);
    if (policy.follow === false) return { fetch: { ...r, url, hops } };
    const location = locationOf(r);
    let next: string | null = null;
    try {
      next = location === null ? null : new URL(location, current).toString();
    } catch {
      next = null; // an unparseable Location ends the chain at the redirect response
    }
    if (next === null) return { fetch: { ...r, url, hops } };
    if (next.length > MAX_URL_LENGTH) {
      // Neither requested nor kept: the hop records an empty Location, and there is no final URL.
      hops.push({ from: current, status: r.status!, location: '' });
      return { fetch: { ...r, url, hops, finalUrl: null, redirectStop: 'url_too_long' } };
    }

    hops.push({ from: current, status: r.status!, location: next });
    let stop: RedirectStop | null = null;
    if (hops.length > MAX_REDIRECTS) stop = 'too_many';
    else if (!/^https?:$/.test(new URL(next).protocol)) stop = 'not_web';
    // The JWT names a site on its default port; a redirect may not move the chain to another one.
    else if (new URL(next).port !== new URL(url).port) stop = 'other_port';
    else if (policy.offSite === 'stop' && siteKeyOf(next) !== siteKeyOf(url)) stop = 'off_site';
    else if (policy.gate) {
      const gate = await policy.gate(next);
      if ('notRequested' in gate) {
        const fetch = { ...r, url, hops, finalUrl: next, redirectStop: 'batch_stopped' as const };
        return { fetch, cut: gate.notRequested };
      }
      if ('stop' in gate) stop = gate.stop;
    }
    if (stop) return { fetch: { ...r, url, hops, finalUrl: next, redirectStop: stop } };
    previous = r;
    current = next;
  }
}
