import { describe, expect, it } from 'vitest';
import type { CrawlBatchResult, Finding } from '@crawlmouse/types/v2';
import { crawlBatch, crawlRow } from '../../../fixtures/v2/build/rows.js';
import { nothingReadReason } from './nothing-read.js';

const URL_A = 'https://example.test/';
const origin = 'https://example.test';
const HOME = URL_A;

const batch = (pages: CrawlBatchResult['pages'], findings: Finding[] = []): CrawlBatchResult => ({
  ...crawlBatch(0, pages),
  findings,
});

const robots = (
  why: 'network' | 'timeout' | 'server_error' | 'challenged' | 'byte_budget' | 'redirect_status',
): Finding => ({
  kind: 'robots_unreachable',
  origin,
  why,
});
const notRequested = () => crawlRow({ url: URL_A, outcome: 'not_requested' });
const failed = () => crawlRow({ url: URL_A, outcome: 'failed' });

describe('nothingReadReason: a crawl that read no page', () => {
  it.each([200, 201, 204, 299])('is null when a page answered %i', (status) => {
    const row = crawlRow({ url: URL_A, outcome: 'fetched', status });
    expect(nothingReadReason([batch([row])], HOME)).toBeNull();
  });

  // ebay (staging fe4ab547): every one of 500 pages answered 403, and the check read `finished`
  // with nothing measured. A page that answered with no 2xx gave us nothing to grade.
  it.each([199, 300, 301, 304, 403, 404, 410, 429, 500, 503])(
    'is nothing_read when every page answered %i: a response, and nothing to grade',
    (status) => {
      const rows = [URL_A, `${URL_A}b`, `${URL_A}c`].map((url) =>
        crawlRow({ url, outcome: 'fetched', status }),
      );
      expect(nothingReadReason([batch(rows)], HOME)).toBe('nothing_read');
    },
  );

  it('is nothing_read when the pages answered several statuses, none of them 2xx', () => {
    const rows = [
      crawlRow({ url: URL_A, outcome: 'fetched', status: 403 }),
      crawlRow({ url: `${URL_A}b`, outcome: 'fetched', status: 404 }),
      crawlRow({ url: `${URL_A}c`, outcome: 'failed' }),
    ];
    expect(nothingReadReason([batch(rows)], HOME)).toBe('nothing_read');
  });

  it('is nothing_read, never site_unreachable, when pages answered 403 and the homepage robots.txt did not', () => {
    const row = crawlRow({ url: URL_A, outcome: 'fetched', status: 403 });
    expect(nothingReadReason([batch([row], [robots('network')])], HOME)).toBe('nothing_read');
  });

  it.each([
    ['one 200 among many 403s', [403, 403, 200, 403]],
    ['some 200s', [200, 404, 200, 500]],
    ['one page, 200', [200]],
  ] as const)('is null for %s: today’s behaviour', (_, statuses) => {
    const rows = statuses.map((status, i) =>
      crawlRow({ url: `${URL_A}p${i}`, outcome: 'fetched', status }),
    );
    expect(nothingReadReason([batch(rows)], HOME)).toBeNull();
  });

  it('is null when the 2xx page is in another batch than the 403s', () => {
    const refused = batch([crawlRow({ url: `${URL_A}b`, outcome: 'fetched', status: 403 })]);
    const read = batch([crawlRow({ url: URL_A, outcome: 'fetched', status: 200 })]);
    expect(nothingReadReason([refused, read], HOME)).toBeNull();
    expect(nothingReadReason([read, refused], HOME)).toBeNull();
  });

  it('is null when one batch read a page and another read none', () => {
    const read = batch([crawlRow({ url: URL_A, outcome: 'fetched', status: 200 })]);
    const none = batch([notRequested()], [robots('network')]);
    expect(nothingReadReason([none, read], HOME)).toBeNull();
  });

  it.each(['network', 'timeout'] as const)(
    'is site_unreachable when robots.txt got no answer (%s)',
    (why) => {
      expect(nothingReadReason([batch([notRequested()], [robots(why)])], HOME)).toBe(
        'site_unreachable',
      );
    },
  );

  it.each(['server_error', 'challenged', 'byte_budget', 'redirect_status'] as const)(
    'is nothing_read when robots.txt was answered and unusable (%s): the host is up',
    (why) => {
      expect(nothingReadReason([batch([notRequested()], [robots(why)])], HOME)).toBe(
        'nothing_read',
      );
    },
  );

  it('is nothing_read for an address the SSRF guard refused, not "unreachable"', () => {
    const refused: Finding = { kind: 'site_refused', origin };
    expect(nothingReadReason([batch([failed()], [refused])], HOME)).toBe('nothing_read');
  });

  it('is nothing_read for a request that failed with robots.txt read: its error class is not stored', () => {
    expect(nothingReadReason([batch([failed()])], HOME)).toBe('nothing_read');
  });

  it('is nothing_read when robots.txt disallows every page', () => {
    const row = crawlRow({ url: URL_A, outcome: 'robots_disallowed' });
    expect(nothingReadReason([batch([row])], HOME)).toBe('nothing_read');
  });

  it('is nothing_read for a batch with no rows', () => {
    expect(nothingReadReason([batch([])], HOME)).toBe('nothing_read');
  });

  it('holds whichever order the batches arrive in', () => {
    const dead = batch([notRequested()], [robots('network')]);
    const empty = batch([]);
    expect(nothingReadReason([dead, empty], HOME)).toBe('site_unreachable');
    expect(nothingReadReason([empty, dead], HOME)).toBe('site_unreachable');
  });

  it('is nothing_read when only another origin of the site failed: the homepage was not shown to be down', () => {
    const www: Finding = {
      kind: 'robots_unreachable',
      origin: 'https://www.example.test',
      why: 'network',
    };
    expect(nothingReadReason([batch([notRequested()], [www])], HOME)).toBe('nothing_read');
  });

  it('is nothing_read when the homepage origin failed and another origin answered', () => {
    const answered = {
      ...batch([notRequested()], [robots('network')]),
      robots: [{ origin: 'https://www.example.test', status: 200 }],
    } as unknown as CrawlBatchResult;
    expect(nothingReadReason([answered], HOME)).toBe('nothing_read');
  });

  it('is nothing_read when the homepage timed out and answered in a later batch', () => {
    const later = {
      ...batch([notRequested()]),
      robots: [{ origin, status: 503 }],
    } as unknown as CrawlBatchResult;
    expect(nothingReadReason([batch([notRequested()], [robots('timeout')]), later], HOME)).toBe(
      'nothing_read',
    );
  });

  it('is site_unreachable when the only other origin also got no answer', () => {
    const silent = {
      ...batch([notRequested()], [robots('network')]),
      robots: [{ origin: 'https://www.example.test', status: null }],
    } as unknown as CrawlBatchResult;
    expect(nothingReadReason([silent], HOME)).toBe('site_unreachable');
  });
});
