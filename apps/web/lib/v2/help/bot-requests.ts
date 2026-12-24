import { CRAWLER_TAG, CRAWL_USER_AGENT } from './pinned';

/**
 * Each kind of request a check can send today, as `/bot` lists it (v1's page and the v2 page read
 * this one list). Rendering is absent because `NO_DAILY_BUDGET` refuses it; the change that enables
 * it adds its row here. `app/bot/page.test.tsx` pins the strings and the crawl and control From
 * headers to the worker's identities; `discover.test.ts` and `verification.test.ts` pin those
 * fetchers' headers. `obeysRobots` is checked by review.
 */
export const BOT_REQUESTS: readonly {
  what: string;
  /** Words before `code`; empty when the user agent is `code` alone. */
  agent: string;
  code: string | null;
  from: boolean;
  obeysRobots: boolean;
}[] = [
  {
    what: 'Finding pages: our audit service reads robots.txt and your sitemap files, at the addresses robots.txt or a sitemap names or at common sitemap paths, plus any redirects they follow, which can be on another host.',
    agent: '',
    code: CRAWL_USER_AGENT,
    from: false,
    obeysRobots: false,
  },
  {
    what: 'Reading robots.txt: the crawler reads it itself, plus any redirects it follows, which can be on another host, unless it holds a recent copy.',
    agent: '',
    code: CRAWL_USER_AGENT,
    from: true,
    obeysRobots: false,
  },
  {
    what: 'Page requests, and checks for site files such as /llms.txt, /.well-known/mcp and /sitemap.xml.',
    agent: '',
    code: CRAWL_USER_AGENT,
    from: true,
    obeysRobots: true,
  },
  {
    what: 'AI crawler tests, on a sample of pages, from Crawlmouse’s own address and not the crawler’s.',
    agent:
      'the crawler’s published user agent, or just its name where its operator publishes none, followed by',
    code: CRAWLER_TAG,
    from: true,
    obeysRobots: true,
  },
  {
    what: 'A comparison request for each sampled page robots.txt lets us request, plus any redirects it follows, to tell a rule about one crawler from a site that refuses all automation.',
    agent: 'an ordinary browser user agent, with no Crawlmouse tag',
    code: null,
    from: false,
    obeysRobots: true,
  },
  {
    what: 'When a crawler test is refused, possibly one more request, plus any redirects it follows, to see whether the site checks crawler addresses. It never produces a Googlebot result.',
    agent: 'Googlebot’s user agent, followed by',
    code: CRAWLER_TAG,
    from: true,
    obeysRobots: true,
  },
  {
    what: 'Checking links to your site: when a site audited on a paid plan links to a page of yours, our audit service asks whether that page answers, plus up to three redirects it follows, one request at a time to a host in each audit.',
    agent: '',
    code: CRAWL_USER_AGENT,
    from: false,
    obeysRobots: false,
  },
  {
    what: 'When someone verifies ownership of a domain with a meta tag, a request for its homepage, plus any redirects it follows.',
    agent: 'CrawlmouseBot, our earlier name',
    code: null,
    from: false,
    obeysRobots: false,
  },
];
