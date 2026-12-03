import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CheckPhaseSchema, ProgressSchema } from '@crawlmouse/types/v2';
import type { RunSoFar } from '../../../../../../inngest/check';
import { jobsOf, phaseOf, progressOf } from './progress';
import { fetchEndsAt, phaseEndsAt, renderEndsAt } from './time';

describe('phaseOf', () => {
  it('names the first crawl batch homepage, later crawl batches crawl, and access crawler_tests', () => {
    expect(phaseOf({ kind: 'crawl', batch: 1, stage: null })).toBe('homepage');
    expect(phaseOf({ kind: 'crawl', batch: 2, stage: null })).toBe('crawl');
    expect(phaseOf({ kind: 'access', batch: 3, stage: 1 })).toBe('crawler_tests');
  });

  // F-260: a retry run numbers its batches from firstBatch, past the first run's.
  it('names a retry run’s first crawl batch homepage, by firstBatch', () => {
    expect(phaseOf({ kind: 'crawl', batch: 7, stage: null }, 7)).toBe('homepage');
    expect(phaseOf({ kind: 'crawl', batch: 1, stage: null }, 7)).toBe('crawl');
    expect(phaseOf({ kind: 'crawl', batch: 8, stage: null }, 7)).toBe('crawl');
  });
});

describe('jobsOf: each job of a running check, stored with its progress (owner rule R2)', () => {
  const S = 1000;
  const T0 = Date.UTC(2026, 10, 8, 12, 0, 0);
  const so = (over: Partial<RunSoFar> = {}): RunSoFar => ({
    startedAt: T0,
    crawlFrom: T0,
    pagesCrawled: 0,
    linksFound: 0,
    release: null,
    busyMs: 0,
    busyBeforeCrawlMs: 0,
    waitingSince: null,
    discovered: null,
    pageCap: 500,
    ...over,
  });
  const PHASES = CheckPhaseSchema.options;

  it('a job waits before its phases, runs in them and is done after them', () => {
    const states = PHASES.map((p) => {
      const j = jobsOf(p, so(), T0 + 60 * S);
      return [p, j.crawl.state, j.crawler_tests.state, j.render.state];
    });
    expect(states).toEqual([
      ['robots_and_sitemap', 'next', 'next', 'next'],
      ['homepage', 'now', 'next', 'next'],
      ['crawl', 'now', 'next', 'next'],
      ['crawler_tests', 'done', 'now', 'next'],
      ['without_js', 'done', 'done', 'now'],
      ['grading', 'done', 'done', 'done'],
    ]);
  });

  it("the crawl counts pages of the sitemap's count, at least what it read and at most the page cap", () => {
    const total = (sitemap: number | null, crawled: number, cap = 500) =>
      jobsOf(
        'crawl',
        so({
          pagesCrawled: crawled,
          pageCap: cap,
          discovered: sitemap === null ? null : { sitemap_urls: sitemap, robots_txt: 'found' },
        }),
        T0 + 60 * S,
      ).crawl.total;
    expect(total(null, 10)).toBeNull();
    expect(total(0, 10)).toBeNull();
    expect(total(38, 21)).toBe(38);
    expect(total(38, 50)).toBe(50);
    expect(total(2473, 300)).toBe(500);
    expect(total(2473, 300, 2000)).toBe(2000);
  });

  it('the crawl is expected to finish at its rate so far, never past its window and never before now', () => {
    const now = T0 + 36 * S;
    const crawling = so({
      pagesCrawled: 21,
      discovered: { sitemap_urls: 38, robots_txt: 'found' },
    });
    // 21 pages in 36 s: 17 more take about 29 s (a timestamp keeps whole milliseconds).
    expect(Date.parse(jobsOf('crawl', crawling, now).crawl.eta_at!)).toBe(
      Math.floor(now + (17 * 36 * S) / 21),
    );
    const slow = so({ pagesCrawled: 1, discovered: { sitemap_urls: 500, robots_txt: 'found' } });
    expect(Date.parse(jobsOf('crawl', slow, now).crawl.eta_at!)).toBe(
      phaseEndsAt({ kind: 'crawl' }, slow, now),
    );
    const unknown = so({ pagesCrawled: 21 });
    expect(Date.parse(jobsOf('crawl', unknown, now).crawl.eta_at!)).toBe(
      phaseEndsAt({ kind: 'crawl' }, unknown, now),
    );
    const late = phaseEndsAt({ kind: 'crawl' }, crawling, now) + 60 * S;
    expect(Date.parse(jobsOf('crawl', crawling, late).crawl.eta_at!)).toBe(late);
  });

  it('the crawler tests are expected at their own rate since their first batch, never past their window (e1 note 030)', () => {
    const now = T0 + 600 * S;
    const end = fetchEndsAt(so());
    const tests = (counts: { done: number; total: number; from?: number | null }) =>
      jobsOf('crawler_tests', so({ pagesCrawled: 60 }), now, { crawler_tests: counts })
        .crawler_tests;
    // 120 of 392 tested in the 300 s since the first batch: 272 more take 680 s.
    const rated = tests({ done: 120, total: 392, from: T0 + 300 * S });
    expect(rated).toEqual({
      state: 'now',
      done: 120,
      total: 392,
      eta_at: new Date(Math.min(end, now + 680 * S)).toISOString(),
      latest_at: new Date(end).toISOString(),
    });
    expect(Date.parse(rated.eta_at!)).toBeLessThan(end);
    // No start known, or under a tenth done: the window's end, said as the latest.
    for (const counts of [
      { done: 120, total: 392 },
      // 39 of 392 in the last 10 s would give a finish 90 s away: under a tenth, it is not trusted.
      { done: 39, total: 392, from: now - 10 * S },
    ])
      expect(tests(counts)).toMatchObject({
        eta_at: new Date(end).toISOString(),
        latest_at: new Date(end).toISOString(),
      });
  });

  it('the render carries what its step counts, and its window ends', () => {
    const now = T0 + 600 * S;
    const r = jobsOf('without_js', so(), now, { render: { done: 2, total: 8 } }).render;
    const end = new Date(renderEndsAt(now, so())).toISOString();
    expect(r).toEqual({ state: 'now', done: 2, total: 8, eta_at: end, latest_at: end });
  });

  it('at the claim, before any job runs, the run needs no time plan; a running job without one is refused', () => {
    const bare = { pagesCrawled: 0, linksFound: 0, discovered: null, waitingSince: null };
    expect(progressOf('robots_and_sitemap', bare, 0).jobs).toEqual({
      crawl: { state: 'next', done: 0, total: null, eta_at: null, latest_at: null },
      crawler_tests: { state: 'next', done: 0, total: null, eta_at: null, latest_at: null },
      render: { state: 'next', done: 0, total: null, eta_at: null, latest_at: null },
    });
    expect(() => progressOf('crawl', bare, 0)).toThrow('without the run');
  });

  it('for any phase, counts and moment, the contract takes it: done within total, a finish only while running', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...PHASES),
        fc.nat({ max: 3000 }),
        fc.option(fc.nat({ max: 5000 }), { nil: null }),
        fc.constantFrom(100, 500, 2000),
        fc.nat({ max: 6000 }),
        fc.nat({ max: 400 }),
        (phase, crawled, sitemap, cap, seconds, testsDone) => {
          const run = so({
            pagesCrawled: Math.min(crawled, cap),
            pageCap: cap,
            discovered: sitemap === null ? null : { sitemap_urls: sitemap, robots_txt: 'found' },
          });
          const p = progressOf(phase, run, seconds * S, {
            crawler_tests: { done: testsDone, total: testsDone + 10, from: T0 },
          });
          ProgressSchema.parse(p);
          for (const j of Object.values(p.jobs!)) {
            if (j.eta_at !== null)
              expect(Date.parse(j.eta_at)).toBeGreaterThanOrEqual(T0 + seconds * S);
            if (j.eta_at !== null)
              expect(Date.parse(j.eta_at)).toBeLessThanOrEqual(Date.parse(j.latest_at!));
          }
        },
      ),
    );
  });
});
