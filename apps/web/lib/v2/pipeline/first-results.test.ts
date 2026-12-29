import { describe, expect, it } from 'vitest';
import { CRAWLER_REGISTRY_V2 } from '@crawlmouse/engine/v2/pipeline';
import type { CrawlBatchResult } from '@crawlmouse/types/v2';
import { AI_CRAWLERS } from '../first-results';
import { firstResultsOf } from './first-results';
import { ORIGIN, STARTED, crawlResult, row } from './stream.fixtures';

type Robots = CrawlBatchResult['robots'][number];

const batch = (robots: Partial<Robots>, words: number | null = 1340): CrawlBatchResult => ({
  ...crawlResult(
    [
      { ...row({ path: '/a', at: 900 }), word_count: 7 },
      { ...row({ path: '/', at: 8000 }), response: 'served', word_count: words },
    ],
    [],
  ),
  robots: [
    {
      origin: ORIGIN,
      identity_sent: 'UA',
      state: 'rules',
      why: null,
      status: 200,
      final_url: null,
      fetched_at: new Date(STARTED + 5000).toISOString(),
      from_cache: false,
      crawl_delay_s: null,
      body_excerpt: null,
      body: '',
      body_complete: true,
      ...robots,
    },
  ],
});
const read = (b: CrawlBatchResult, startedAt: number | null = STARTED) =>
  firstResultsOf(b, `${ORIGIN}/`, startedAt);
const blocked = (body: string) =>
  read(batch({ body }))!
    .crawlers.filter((c) => c.blocked)
    .map((c) => c.ua);

describe('the first results of a stored batch', () => {
  it('lists the registry’s six AI crawlers, in its order', () => {
    expect(AI_CRAWLERS).toEqual(
      CRAWLER_REGISTRY_V2.filter((c) => c.group !== 'search_engine').map((c) => c.token),
    );
    expect(read(batch({}))!.crawlers.map((c) => c.ua)).toEqual(AI_CRAWLERS);
  });

  it('asks robots.txt for the homepage as each crawler', () => {
    expect(blocked('User-agent: OAI-SearchBot\nUser-agent: chatgpt-user\nDisallow: /\n')).toEqual([
      'OAI-SearchBot',
      'ChatGPT-User',
    ]);
    expect(blocked('User-agent: *\nDisallow: /\n\nUser-agent: GPTBot\nAllow: /\n')).toEqual(
      AI_CRAWLERS.filter((ua) => ua !== 'GPTBot'),
    );
    expect(blocked('User-agent: *\nDisallow: /cart\n')).toEqual([]);
  });

  it('gives the homepage’s own word count and when the later of the two was read', () => {
    expect(read(batch({}))).toMatchObject({ homepage_words: 1340, read_by_ms: 8000 });
    expect(read(batch({}, null))).toMatchObject({ homepage_words: null, read_by_ms: 5000 });
  });

  it('claims no time without a start, or for a reading from before it', () => {
    expect(read(batch({}), null)!.read_by_ms).toBeNull();
    expect(read(batch({}), STARTED + 60_000)!.read_by_ms).toBeNull();
  });

  it('a site with no robots.txt blocks none; one that could not be read gives no result', () => {
    const none = read(batch({ state: 'none', body: null, body_complete: false }))!;
    expect(none.robots_found).toBe(false);
    expect(none.crawlers.some((c) => c.blocked)).toBe(false);
    expect(read(batch({ state: 'unreachable', body: null, body_complete: false }))).toBeNull();
    expect(read(batch({ origin: 'https://other.lab.crawlmouse.com' }))).toBeNull();
  });
});
