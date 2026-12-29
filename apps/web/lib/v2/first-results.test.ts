import { describe, expect, it } from 'vitest';
import {
  AI_CRAWLERS,
  auditLength,
  basisWords,
  firstResultsHeading,
  homepageWords,
  LARGE_SITE_PAGES,
  lengthWords,
  type FirstResults,
} from './first-results';
import { INITIAL_STATE, PHASES, type CheckPhase, type CrawlState } from './progress';

const results = (over: Partial<FirstResults> = {}): FirstResults => ({
  type: 'first_results',
  crawlers: AI_CRAWLERS.map((ua, i) => ({ ua, blocked: i < 2 })),
  robots_found: true,
  homepage_words: 1340,
  read_by_ms: 9000,
  ...over,
});

const at = (phase: CheckPhase, over: Partial<CrawlState> = {}): CrawlState => ({
  ...INITIAL_STATE,
  steps: PHASES.map((p, i) => {
    const now = PHASES.indexOf(phase);
    return { phase: p, state: i < now ? 'done' : i === now ? 'now' : 'next' };
  }),
  ...over,
});
const linked = (n: number): CrawlState['first_links'] =>
  Object.fromEntries(
    Array.from({ length: n }, (_, i) => [
      `https://shop.lab.crawlmouse.com/${i}`,
      { from: 'https://shop.lab.crawlmouse.com', via: 'link' as const },
    ]),
  );

describe('the first results in words', () => {
  it('counts the blocked crawlers in the heading', () => {
    expect(firstResultsHeading(results())).toBe(
      'First results: 2 of 6 AI crawlers are blocked by your robots.txt.',
    );
  });

  it('gives the words measured in the HTML, and no share of a page not rendered yet', () => {
    expect(homepageWords(results())).toContain('1,340 words are in the HTML a crawler reads.');
    expect(homepageWords(results())).not.toMatch(/%|1,340 of/);
    expect(homepageWords(results({ homepage_words: null }))).toBe(
      'The text of your homepage could not be read.',
    );
  });

  it('says "in the first 20 seconds" only of a reading that was', () => {
    expect(basisWords(results({ read_by_ms: 20_000 }), at('crawl'))).toBe(
      'robots.txt and your homepage, read in the first 20 seconds. The full audit is still reading pages.',
    );
    for (const read_by_ms of [20_001, null]) {
      expect(basisWords(results({ read_by_ms }), at('crawl'))).not.toContain('20 seconds');
    }
  });

  it('names only what was read, and the step the audit is on', () => {
    const words = basisWords(
      results({ homepage_words: null, robots_found: false }),
      at('crawler_tests'),
    );
    expect(words).not.toContain('your homepage');
    expect(words).toContain('The site has no robots.txt');
    expect(words).toContain('The full audit is still running.');
  });
});

describe('how long an audit is', () => {
  it('computes the minutes from the pages found and the read rate', () => {
    // 50 pages in 60 s; 450 left at that rate is 540 s.
    const length = auditLength(at('crawl', { pages_crawled: 50 }), 500, 60_000);
    expect(length).toEqual({ long: true, large: true, minutes: 9 });
    expect(lengthWords(length)).toBe(
      'This is a large site. The full result will take about 9 more minutes.',
    );
  });

  it('is not long for a short remainder, however long it has run', () => {
    expect(auditLength(at('crawl', { pages_crawled: 90 }), 100, 600_000).long).toBe(false);
    expect(auditLength(at('crawl', { pages_crawled: 5 }), 20, 60_000).long).toBe(false);
  });

  it('a slow small site is long by its estimate, and is not called large', () => {
    const length = auditLength(at('crawl', { pages_crawled: 20 }), 100, 60_000);
    expect(length).toEqual({ long: true, large: false, minutes: 4 });
    expect(lengthWords(length)).not.toContain('large');
  });

  it('gives no number without a rate or without the pages the audit will read', () => {
    const noRate = auditLength(at('crawl', { pages_crawled: 3 }), 2000, 60_000);
    const noTotal = auditLength(
      at('crawl', { pages_crawled: 100, first_links: linked(LARGE_SITE_PAGES) }),
      null,
      60_000,
    );
    for (const length of [noRate, noTotal]) {
      expect(length).toEqual({ long: true, large: true, minutes: null });
      expect(lengthWords(length)).toContain('This is a large site.');
      expect(lengthWords(length)).not.toMatch(/\d/);
    }
    const few = at('crawl', { pages_crawled: 100, first_links: linked(LARGE_SITE_PAGES - 1) });
    expect(auditLength(few, null, 60_000).long).toBe(false);
  });

  it('is not long once the pages are read', () => {
    expect(auditLength(at('crawler_tests', { pages_crawled: 50 }), 500, 60_000).long).toBe(false);
  });
});
