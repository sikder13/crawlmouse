import type { CheckPhase } from '../progress';

/**
 * The step names, as the locked crawl screen words them: past tense once done, otherwise ongoing.
 * In a file of their own so a client component can name a step without the crawl screen's view.
 */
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
