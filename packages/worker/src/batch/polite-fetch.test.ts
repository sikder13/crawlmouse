import http from 'node:http';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFetcher, MAX_REQUEST_MS, type Fetcher } from '../fetch/fetcher.js';
import { CRAWL } from '../identities.js';
import { START_GAP_MS } from '../politeness/limiter.js';
import {
  BACKOFF_FIRST_MS,
  MAX_WAIT_MS,
  RETRIES_ON_429,
  STOP_AFTER_429S,
  Sites,
} from '../politeness/sites.js';
import { InstantClock } from '../test-support/clock.js';
import { fakeFetcher, type FakeResponse } from '../test-support/fake-fetcher.js';
import { Budget, type BudgetLimits } from './budget.js';
import { politeFetch, type FetchContext } from './polite-fetch.js';

afterEach(() => vi.restoreAllMocks());

const roomy: BudgetLimits = { max_requests: 100, max_bytes: 10_000_000, max_seconds: 600 };

function context(
  fetcher: Fetcher,
  clock: InstantClock,
  limits: BudgetLimits = roomy,
): FetchContext {
  return {
    sites: new Sites(clock),
    fetcher,
    budget: new Budget(limits, clock),
    abort: new AbortController(),
  };
}

const redirect = (location: string, status = 302): FakeResponse => ({
  status,
  headers: { location },
  body: '',
});

describe('politeFetch: redirects', () => {
  it('follows a same-site chain one paced request at a time', async () => {
    const clock = new InstantClock();
    const routes: Record<string, FakeResponse> = {
      'https://example.com/a': redirect('https://www.example.com/b', 301),
      'https://www.example.com/b': redirect('/c'),
    };
    const fetcher = fakeFetcher(clock, (url) => routes[url] ?? { status: 200 });
    const r = await politeFetch(context(fetcher, clock), 'https://example.com/a', CRAWL, {
      offSite: 'stop',
    });
    expect(fetcher.calls.map((c) => c.url)).toEqual([
      'https://example.com/a',
      'https://www.example.com/b',
      'https://www.example.com/c',
    ]);
    const starts = fetcher.calls.map((c) => c.at);
    expect([starts[1]! - starts[0]!, starts[2]! - starts[1]!]).toEqual([500, 500]);
    expect(r).toMatchObject({
      fetch: {
        url: 'https://example.com/a',
        finalUrl: 'https://www.example.com/c',
        status: 200,
        redirectStop: null,
      },
    });
    if ('fetch' in r) expect(r.fetch.hops).toHaveLength(2);
  });

  it('records an off-site redirect without requesting it', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, (url) =>
      url.includes('example.com') ? redirect('https://waitroom.example.net/q') : { status: 200 },
    );
    const r = await politeFetch(context(fetcher, clock), 'https://example.com/', CRAWL, {
      offSite: 'stop',
    });
    expect(fetcher.calls).toHaveLength(1);
    expect(r).toMatchObject({
      fetch: { status: 302, finalUrl: 'https://waitroom.example.net/q', redirectStop: 'off_site' },
    });
  });

  it('follows an off-site redirect when told to (robots.txt)', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, (url) =>
      url.includes('example.com')
        ? redirect('https://cdn.example.net/robots.txt')
        : { status: 200 },
    );
    await politeFetch(context(fetcher, clock), 'https://example.com/robots.txt', CRAWL, {
      offSite: 'follow',
    });
    expect(fetcher.calls.map((c) => c.url)).toEqual([
      'https://example.com/robots.txt',
      'https://cdn.example.net/robots.txt',
    ]);
  });

  it('does not request a redirect target robots.txt disallows, or whose robots.txt cannot be read', async () => {
    for (const stop of ['robots_disallowed', 'robots_unreadable'] as const) {
      const clock = new InstantClock();
      const fetcher = fakeFetcher(clock, (url) =>
        url.endsWith('/a') ? redirect('/private') : { status: 200 },
      );
      const r = await politeFetch(context(fetcher, clock), 'https://example.com/a', CRAWL, {
        offSite: 'stop',
        gate: async () => ({ stop }),
      });
      expect(fetcher.calls).toHaveLength(1);
      expect(r).toMatchObject({
        fetch: { redirectStop: stop, finalUrl: 'https://example.com/private' },
      });
    }
  });

  it('keeps the redirect response when the budget or a stop kept its target from being checked', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, (url) =>
      url.endsWith('/a') ? redirect('/b') : { status: 200 },
    );
    const r = await politeFetch(context(fetcher, clock), 'https://example.com/a', CRAWL, {
      offSite: 'stop',
      gate: async () => ({ notRequested: { reason: 'budget', budget: 'requests' } }),
    });
    // The redirect response was received, so it is kept; the reason the chain stopped goes alongside.
    expect(r).toMatchObject({
      fetch: { status: 302, redirectStop: 'batch_stopped', finalUrl: 'https://example.com/b' },
      cut: { reason: 'budget', budget: 'requests' },
    });
  });

  it('stops after five redirects', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, () => redirect('/loop'));
    const r = await politeFetch(context(fetcher, clock), 'https://example.com/loop', CRAWL, {
      offSite: 'stop',
    });
    expect(fetcher.calls).toHaveLength(6);
    expect(r).toMatchObject({ fetch: { redirectStop: 'too_many' } });
  });
});

describe('politeFetch: budgets and stops', () => {
  it('refuses the request after the request budget is spent, and drops queued ones without a start', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, () => ({ status: 200 }));
    const ctx = context(fetcher, clock, { ...roomy, max_requests: 2 });
    const results = await Promise.all(
      ['a', 'b', 'c', 'd'].map((p) =>
        politeFetch(ctx, `https://example.com/${p}`, CRAWL, { offSite: 'stop' }),
      ),
    );
    expect(fetcher.calls).toHaveLength(2);
    expect(results.slice(2)).toEqual([
      { notRequested: { reason: 'budget', budget: 'requests' } },
      { notRequested: { reason: 'budget', budget: 'requests' } },
    ]);
    expect(ctx.abort.signal.aborted).toBe(true);
    expect(ctx.sites.limiter('example.com').started).toBe(3);
  });

  it('never gives a request more bytes than the batch has left', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, () => ({ status: 200, body: 'x'.repeat(700) }));
    const ctx = context(fetcher, clock, { ...roomy, max_bytes: 1000 });
    await politeFetch(ctx, 'https://example.com/a', CRAWL, { offSite: 'stop' });
    await politeFetch(ctx, 'https://example.com/b', CRAWL, { offSite: 'stop' });
    expect(fetcher.calls.map((c) => c.limits.maxBytes)).toEqual([1000, 300]);
  });

  it('gives a request started just inside the time budget its whole ceiling (S-511)', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, () => ({ status: 200 }));
    const ctx = context(fetcher, clock, { ...roomy, max_seconds: 10 });
    clock.advance(9_999);
    await politeFetch(ctx, 'https://example.com/', CRAWL, { offSite: 'stop' });
    expect(fetcher.calls.map((c) => c.limits.deadlineMs)).toEqual([MAX_REQUEST_MS]);
  });

  it('refuses the request once the time budget is spent', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, () => ({ status: 200 }));
    const ctx = context(fetcher, clock, { ...roomy, max_seconds: 10 });
    clock.advance(10_000);
    expect(await politeFetch(ctx, 'https://example.com/', CRAWL, { offSite: 'stop' })).toEqual({
      notRequested: { reason: 'budget', budget: 'seconds' },
    });
    expect(fetcher.calls).toHaveLength(0);
  });

  it('stops requesting a site once six answers in a row were 429, after waiting and slowing', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, () => ({ status: 429, body: '' }));
    const ctx = context(fetcher, clock);
    // Each page is asked for three times: once, then twice more after waiting.
    for (let i = 0; i < 2; i++)
      await politeFetch(ctx, `https://www.example.com/${i}`, CRAWL, {
        offSite: 'stop',
        retryOn429: true,
      });
    const r = await politeFetch(ctx, 'https://example.com/next', CRAWL, {
      offSite: 'stop',
      retryOn429: true,
    });
    expect(r).toMatchObject({
      notRequested: {
        reason: 'site_stopped',
        site: 'example.com',
        stop: { reason: 'six_consecutive_429_responses' },
      },
    });
    expect(fetcher.calls).toHaveLength(STOP_AFTER_429S);
  });
});

describe('politeFetch: a site that asks us to slow down (inbox 048)', () => {
  const page = 'https://example.com/a';

  it('waits out Retry-After and asks for the same page again', async () => {
    const clock = new InstantClock();
    let n = 0;
    const fetcher = fakeFetcher(clock, () =>
      n++ === 0 ? { status: 429, headers: { 'retry-after': '10' }, body: '' } : { status: 200 },
    );
    const r = await politeFetch(context(fetcher, clock), page, CRAWL, {
      offSite: 'stop',
      retryOn429: true,
    });
    expect(r).toMatchObject({ fetch: { status: 200 } });
    expect(fetcher.calls.map((c) => c.url)).toEqual([page, page]);
    expect(fetcher.calls[1]!.at - fetcher.calls[0]!.at).toBeGreaterThanOrEqual(10_000);
  });

  it('waits an HTTP-date Retry-After out too', async () => {
    const clock = new InstantClock();
    let n = 0;
    const fetcher = fakeFetcher(clock, () =>
      n++ === 0
        ? {
            status: 429,
            headers: { 'retry-after': new Date(clock.now() + 7_000).toUTCString() },
            body: '',
          }
        : { status: 200 },
    );
    await politeFetch(context(fetcher, clock), page, CRAWL, { offSite: 'stop', retryOn429: true });
    expect(fetcher.calls[1]!.at - fetcher.calls[0]!.at).toBeGreaterThanOrEqual(6_000);
  });

  it('backs off without Retry-After, and then goes on at half the pace', async () => {
    const clock = new InstantClock();
    let n = 0;
    const fetcher = fakeFetcher(clock, () =>
      n++ === 0 ? { status: 429, body: '' } : { status: 200 },
    );
    const ctx = context(fetcher, clock);
    await politeFetch(ctx, page, CRAWL, { offSite: 'stop', retryOn429: true });
    await politeFetch(ctx, 'https://example.com/b', CRAWL, { offSite: 'stop', retryOn429: true });
    const [first, again, next] = fetcher.calls.map((c) => c.at);
    expect(again! - first!).toBeGreaterThanOrEqual(BACKOFF_FIRST_MS);
    expect(next! - again!).toBeGreaterThanOrEqual(2 * START_GAP_MS);
  });

  it('waits no longer than MAX_WAIT_MS however long Retry-After asks', async () => {
    const clock = new InstantClock();
    let n = 0;
    const fetcher = fakeFetcher(clock, () =>
      n++ === 0 ? { status: 429, headers: { 'retry-after': '3600' }, body: '' } : { status: 200 },
    );
    await politeFetch(context(fetcher, clock), page, CRAWL, { offSite: 'stop', retryOn429: true });
    expect(fetcher.calls[1]!.at - fetcher.calls[0]!.at).toBe(MAX_WAIT_MS);
  });

  it('returns the 429 once the page was asked for three times, without stopping the site', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, () => ({ status: 429, body: '' }));
    const ctx = context(fetcher, clock);
    const r = await politeFetch(ctx, page, CRAWL, { offSite: 'stop', retryOn429: true });
    expect(r).toMatchObject({ fetch: { status: 429 } });
    expect(fetcher.calls).toHaveLength(1 + RETRIES_ON_429);
    expect(ctx.sites.stopOf('example.com', 'crawl')).toBeNull();
  });

  it('starts the run of 429s again after any other answer', async () => {
    const clock = new InstantClock();
    // Two 429s, a 200, then 429s: a stop needs STOP_AFTER_429S in a row.
    const answers = [429, 429, 200, ...Array.from({ length: STOP_AFTER_429S - 1 }, () => 429)];
    let n = 0;
    const fetcher = fakeFetcher(clock, () => ({ status: answers[n++] ?? 200, body: '' }));
    const ctx = context(fetcher, clock);
    for (let i = 0; i < 3; i++)
      await politeFetch(ctx, `https://example.com/${i}`, CRAWL, {
        offSite: 'stop',
        retryOn429: true,
      });
    expect(ctx.sites.stopOf('example.com', 'crawl')).toBeNull();
  });

  it('crawls the whole of a site that rate-limits after 16 pages and asks for 10 s', async () => {
    const clock = new InstantClock();
    let served = 0;
    let blockedUntil = 0;
    // The site serves 16 requests, then answers 429 with Retry-After 10 until ten seconds have passed.
    const fetcher = fakeFetcher(clock, () => {
      if (clock.now() < blockedUntil)
        return { status: 429, headers: { 'retry-after': '10' }, body: '' };
      if (++served % 16 === 0) blockedUntil = clock.now() + 10_000;
      return { status: 200 };
    });
    const ctx = context(fetcher, clock, { ...roomy, max_requests: 1_000 });
    const statuses: (number | null)[] = [];
    for (let i = 0; i < 60; i++) {
      const r = await politeFetch(ctx, `https://example.com/p${i}`, CRAWL, {
        offSite: 'stop',
        retryOn429: true,
      });
      statuses.push('fetch' in r ? r.fetch.status : null);
    }
    expect(statuses.filter((s) => s === 200)).toHaveLength(60);
    expect(ctx.sites.stopOf('example.com', 'crawl')).toBeNull();
  });

  it('does not ask again for a request that does not opt in, such as robots.txt', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, () => ({ status: 429, body: '' }));
    const r = await politeFetch(context(fetcher, clock), page, CRAWL, { offSite: 'stop' });
    expect(r).toMatchObject({ fetch: { status: 429 } });
    expect(fetcher.calls).toHaveLength(1);
  });

  it('leaves the declaration reads out of it: no wait, no retry, no stop', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, () => ({
      status: 429,
      headers: { 'retry-after': '10' },
      body: '',
    }));
    const ctx = context(fetcher, clock);
    for (let i = 0; i < STOP_AFTER_429S; i++)
      await politeFetch(ctx, `https://example.com/llms${i}.txt`, CRAWL, {
        offSite: 'stop',
        countsTowardStop: false,
      });
    expect(fetcher.calls).toHaveLength(STOP_AFTER_429S);
    expect(ctx.sites.stopOf('example.com', 'crawl')).toBeNull();
  });
});

describe('politeFetch: a 429 that could not be asked again (review of the back-off)', () => {
  const page = 'https://example.com/a';

  it('keeps the 429 a page answered when the stop lands on its retry, and says why', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, () => ({ status: 429, body: '' }));
    const ctx = context(fetcher, clock);
    for (let i = 1; i < STOP_AFTER_429S; i++) ctx.sites.record429('example.com', 'crawl', '0');
    const r = await politeFetch(ctx, page, CRAWL, { offSite: 'stop', retryOn429: true });
    expect(r).toMatchObject({
      fetch: { status: 429 },
      cut: { reason: 'site_stopped', stop: { reason: 'six_consecutive_429_responses' } },
    });
    expect(fetcher.calls).toHaveLength(1);
  });

  it('keeps the 429 when the batch has no time left to wait it out, and does not run past its time', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, () => ({
      status: 429,
      headers: { 'retry-after': '60' },
      body: '',
    }));
    const ctx = context(fetcher, clock, { ...roomy, max_seconds: 30 });
    const start = clock.now();
    const r = await politeFetch(ctx, page, CRAWL, { offSite: 'stop', retryOn429: true });
    expect(r).toMatchObject({
      fetch: { status: 429 },
      cut: { reason: 'budget', budget: 'seconds' },
    });
    const next = await politeFetch(ctx, 'https://example.com/b', CRAWL, { offSite: 'stop' });
    expect(next).toMatchObject({ notRequested: { reason: 'budget', budget: 'seconds' } });
    expect(fetcher.calls).toHaveLength(1);
    expect(clock.now() - start).toBeLessThan(30_000);
  });

  it('doubles the back-off with each 429 in a row when no Retry-After is sent', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, () => ({ status: 429, body: '' }));
    await politeFetch(context(fetcher, clock), page, CRAWL, { offSite: 'stop', retryOn429: true });
    const [a, b, c] = fetcher.calls.map((x) => x.at);
    expect(b! - a!).toBe(BACKOFF_FIRST_MS);
    expect(c! - b!).toBe(2 * BACKOFF_FIRST_MS);
  });

  it('does not end the run of 429s on a request that failed, or on a redirect', async () => {
    const clock = new InstantClock();
    const answers: FakeResponse[] = [
      ...Array.from({ length: STOP_AFTER_429S - 2 }, () => ({ status: 429, body: '' })),
      { error: 'network' },
      { status: 302, headers: { location: 'https://example.com/c' }, body: '' },
      { status: 429, body: '' },
    ];
    let n = 0;
    const fetcher = fakeFetcher(clock, () => answers[n++] ?? { status: 429, body: '' });
    const ctx = context(fetcher, clock);
    // STOP_AFTER_429S - 2 pages of 429, one that fails, one whose redirect lands on a 429, and one more 429.
    for (let i = 0; i < STOP_AFTER_429S + 1; i++) {
      await politeFetch(ctx, `https://example.com/${i}`, CRAWL, { offSite: 'stop' });
    }
    expect(fetcher.calls.map((c) => c.url)).toContain('https://example.com/c');
    expect(ctx.sites.stopOf('example.com', 'crawl')).toMatchObject({
      reason: 'six_consecutive_429_responses',
    });
  });

  it('does not slow the site for a 429 that does not count, such as a declaration read', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, () => ({ status: 429, body: '' }));
    const ctx = context(fetcher, clock);
    await politeFetch(ctx, 'https://example.com/llms.txt', CRAWL, {
      offSite: 'stop',
      countsTowardStop: false,
    });
    expect(ctx.sites.limiter('example.com').gapMs()).toBe(START_GAP_MS);
  });
});

describe('politeFetch: the pace adapts to the site (E-3)', () => {
  const gapsOf = (calls: { at: number }[]) => calls.slice(1).map((c, i) => c.at - calls[i]!.at);
  const ask = (ctx: FetchContext, host: string, i: number, counts = true) =>
    politeFetch(ctx, `https://${host}/${i}`, CRAWL, {
      offSite: 'stop',
      countsTowardStop: counts,
    });

  it('speeds up on a site that answers fast, to 5 requests per second and no more', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, () => ({ status: 200 }));
    const ctx = context(fetcher, clock);
    for (let i = 0; i < 60; i++) await ask(ctx, 'example.com', i);
    const gaps = gapsOf(fetcher.calls);
    expect(gaps[0]).toBe(500);
    expect(Math.min(...gaps)).toBe(200);
    expect(gaps.at(-1)).toBe(200);
  });

  /** A fetcher whose 6th answer is `bad`, taking `ttfb` to its first byte; every other one is fast. */
  const oneBad = (clock: InstantClock, bad: FakeResponse, ttfb = 5) => {
    let n = 0;
    const fake = fakeFetcher(clock, () => (++n === 6 ? bad : { status: 200 }));
    const fetcher: Fetcher = async (url, identity, limits) => {
      const f = await fake(url, identity, limits);
      return n === 6 && f.status !== null
        ? { ...f, timing: { ...f.timing, ttfb_ms: ttfb, total_ms: ttfb + 5 } }
        : f;
    };
    return { fetcher, calls: fake.calls };
  };

  it.each([
    ['a 429', { status: 429, headers: { 'retry-after': '7' }, body: '' }, 5, 7_000],
    ['a 503', { status: 503, headers: { 'retry-after': '7' }, body: '' }, 5, 7_000],
    ['a 503 with no Retry-After', { status: 503, body: '' }, 5, 900],
    ['a connection reset', { error: 'network' as const }, 5, 900],
    ['a timeout', { error: 'timeout' as const }, 5, 900],
    ['a slow response', { status: 200 }, 4_000, 900],
  ])('slows down after %s, and waits as long as it asks', async (_name, bad, ttfb, wait) => {
    const clock = new InstantClock();
    const { fetcher, calls } = oneBad(clock, bad, ttfb);
    const ctx = context(fetcher, clock);
    for (let i = 0; i < 9; i++) await ask(ctx, 'example.com', i);
    // Five fast answers brought the gap to 450 ms; the sixth answer doubles it.
    expect(gapsOf(calls)).toEqual([500, 500, 500, 500, 500, wait, 900, 900]);
  });

  it('keeps a struggling host’s wait and gap to that host', async () => {
    const clock = new InstantClock();
    const fetcher = fakeFetcher(clock, (url) =>
      url.includes('bad.test')
        ? { status: 503, headers: { 'retry-after': '1' }, body: '' }
        : { status: 200 },
    );
    const ctx = context(fetcher, clock);
    for (let i = 0; i < 5; i++) await ask(ctx, 'bad.test', i);
    for (let i = 0; i < 40; i++) await ask(ctx, 'example.com', i);
    expect(ctx.sites.limiter('bad.test').gapMs()).toBe(5_000);
    expect(ctx.sites.limiter('example.com').gapMs()).toBe(200);
    const good = fetcher.calls.filter((c) => c.url.includes('example.com'));
    expect(Math.max(...gapsOf(good))).toBe(500);
  });

  it('leaves the pace alone for a request that does not count, whatever it answers', async () => {
    for (const r of [{ status: 503, body: '' }, { error: 'timeout' as const }, { status: 200 }]) {
      const clock = new InstantClock();
      const ctx = context(
        fakeFetcher(clock, () => r),
        clock,
      );
      for (let i = 0; i < 6; i++) await ask(ctx, 'example.com', i, false);
      expect(ctx.sites.limiter('example.com').gapMs()).toBe(START_GAP_MS);
    }
  });
});

describe('politeFetch: SSRF on redirect hops, through the real fetcher', () => {
  /** The first hop must be a public address the guard accepts, which a loopback fixture cannot be, so the transport is stubbed. */
  function stubTransport(location: string): string[] {
    const requested: string[] = [];
    vi.spyOn(http, 'request').mockImplementation(((
      url: URL,
      _o: unknown,
      cb: (res: unknown) => void,
    ) => {
      requested.push(String(url));
      const req = Object.assign(new EventEmitter(), {
        end: () => {
          const res = Object.assign(new PassThrough(), { statusCode: 302, headers: { location } });
          cb(res);
          res.end();
        },
        destroy: () => undefined,
      });
      return req;
    }) as unknown as typeof http.request);
    return requested;
  }
  const resolver = async (h: string) =>
    net.isIP(h) ? [h] : h === 'private.public.test' ? ['10.0.0.9'] : ['93.184.216.34'];

  it('a page that 302s to a private address: the target is off-site, so it is recorded and not requested', async () => {
    const requested = stubTransport('http://10.0.0.7/admin');
    const clock = new InstantClock();
    const r = await politeFetch(
      context(createFetcher(clock, { resolver }), clock),
      'http://public.test/',
      CRAWL,
      { offSite: 'stop' },
    );
    expect(requested).toEqual(['http://public.test/']);
    expect(r).toMatchObject({
      fetch: { redirectStop: 'off_site', finalUrl: 'http://10.0.0.7/admin' },
    });
  });

  it('robots.txt that 302s to the metadata address: the guard refuses the hop', async () => {
    const requested = stubTransport('http://169.254.169.254/latest/meta-data/');
    const clock = new InstantClock();
    const r = await politeFetch(
      context(createFetcher(clock, { resolver }), clock),
      'http://public.test/robots.txt',
      CRAWL,
      { offSite: 'follow' },
    );
    expect(requested).toEqual(['http://public.test/robots.txt']);
    expect(r).toMatchObject({ fetch: { error: 'ssrf_refused', status: null } });
  });

  it('a same-site redirect to a name that resolves to a private address: the guard refuses the hop', async () => {
    const requested = stubTransport('http://private.public.test/x');
    const clock = new InstantClock();
    const r = await politeFetch(
      context(createFetcher(clock, { resolver }), clock),
      'http://public.test/',
      CRAWL,
      { offSite: 'stop' },
    );
    expect(requested).toEqual(['http://public.test/']);
    expect(r).toMatchObject({ fetch: { error: 'ssrf_refused' } });
  });
});
