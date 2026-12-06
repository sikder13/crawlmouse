/**
 * A check that read nothing because robots.txt could not be used says what the batch recorded of it
 * (bombas, staging check 719094c5: our robots.txt request answered 429 and was read as a challenge;
 * webflow, cd710b21: the request failed with no status), not that the site was unreachable.
 */
import fc from 'fast-check';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CheckRead } from '../../../../lib/v2/pipeline/public';
import { ROBOTS_MISS_WHYS, type RobotsMiss } from '../../../../lib/v2/pipeline/robots-miss';
import { CheckPage, noticeOf } from './CheckPage';
import { FAILURE_COPY, FAILURE_NEXT } from './failure-copy';

type Failed = Extract<CheckRead, { state: 'failed' }>;

const failed = (robots: RobotsMiss | null, over: Partial<Failed> = {}): Failed => ({
  state: 'failed',
  checkId: '00000000-0000-4000-8000-000000000001',
  host: 'shop.example',
  failedAt: '2026-11-06T12:00:00Z',
  reason: 'nothing_read',
  kept: false,
  backoff: false,
  robots,
  answered: [],
  ...over,
});
const text = (n: ReturnType<typeof noticeOf>) => [n.title, ...n.lines].join(' ');

describe('the page of a check whose robots.txt could not be used', () => {
  it('challenged (bombas): the site challenged our crawler, with the status it answered', () => {
    const notice = noticeOf(failed({ why: 'challenged', status: 429 }));
    expect(notice.title).toBe('This site challenged our crawler');
    expect(notice.lines[0]).toBe(
      'What happened: the site challenged our crawler (it answered 429 to our robots.txt request), so nothing was read.',
    );
    expect(notice.lines[2]).toBe(
      'It may allow a browser; it did not allow us. No grade was given. A new audit is free.',
    );
    expect(text(notice)).not.toMatch(/unreachable|could not reach|is up|is down/i);
  });

  it('network (webflow): no status came back, and the page does not say the site is down', () => {
    const notice = noticeOf(
      failed({ why: 'network', status: null }, { reason: 'site_unreachable' }),
    );
    expect(notice.lines[0]).toBe(
      'What happened: our crawler’s request for robots.txt failed before the site answered: no status came back. A DNS, connection or TLS failure ends this way, and what was recorded does not say which.',
    );
    expect(notice.lines[2]).toBe(
      'If the site opens in a browser, it may be turning crawlers away before it answers; if it does not, check the address. A new audit is free.',
    );
    expect(text(notice)).not.toMatch(/that the site is up|unreachable/i);
  });

  // The worker records a DNS failure as `network` too (worker fetch/fetcher.ts classifyFetchError
  // `dns_failed`, collapsed by politeness/robots.ts readRobots): a dead domain keeps saying we could
  // not reach it, and names DNS among the causes.
  it('a dead domain (DNS failure, recorded as network) keeps "could not reach" and names DNS', () => {
    const notice = noticeOf(
      failed({ why: 'network', status: null }, { reason: 'site_unreachable' }),
    );
    expect(notice.title).toBe('We could not reach this site');
    expect(notice.lines[0]).toContain('DNS');
  });

  it('timeout: no answer in time', () => {
    const notice = noticeOf(
      failed({ why: 'timeout', status: null }, { reason: 'site_unreachable' }),
    );
    expect(notice.title).toBe('We could not reach this site');
    expect(notice.lines[0]).toBe(
      'What happened: our crawler’s request for robots.txt got no answer before its time limit.',
    );
  });

  it.each([
    ['server_error', 503, 'the site answered our robots.txt request with HTTP 503, a server error'],
    [
      'redirect_status',
      302,
      'the site answered our robots.txt request with HTTP 302, a redirect that did not end at a file we could read',
    ],
    ['byte_budget', null, 'robots.txt was cut off by what was left of our crawl’s byte budget'],
  ] as const)('%s says what was recorded', (why, status, says) => {
    const notice = noticeOf(failed({ why, status }));
    expect(notice.title).toBe('We could not read this site');
    expect(notice.lines[0]).toBe(
      `What happened: ${says}, so it could not be read, and we do not crawl a site whose robots.txt we could not read.`,
    );
  });

  it('each why has its own sentence', () => {
    const lines = ROBOTS_MISS_WHYS.map((why) => noticeOf(failed({ why, status: 500 })).lines[0]);
    expect(new Set(lines).size).toBe(ROBOTS_MISS_WHYS.length);
  });

  it('names the status the data holds, and no other', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('challenged', 'server_error', 'redirect_status'),
        fc.integer({ min: 100, max: 599 }),
        (why, status) => {
          const line = noticeOf(failed({ why, status })).lines[0]!;
          expect([...line.matchAll(/\b\d{3}\b/g)].map((m) => Number(m[0]))).toEqual([status]);
        },
      ),
    );
  });

  it('names no status when none was recorded', () => {
    for (const why of ROBOTS_MISS_WHYS) {
      expect(noticeOf(failed({ why, status: null })).lines[0]).not.toMatch(/\b\d{3}\b|null|HTTP/);
    }
  });

  it('renders on the page', () => {
    const markup = renderToStaticMarkup(
      CheckPage({ read: failed({ why: 'challenged', status: 429 }) }) as ReactElement,
    );
    expect(markup).toContain('This site challenged our crawler');
    expect(markup).toContain('it answered 429 to our robots.txt request');
  });

  it('keeps today’s words with nothing recorded, and the back-off words when we backed off', () => {
    for (const reason of ['nothing_read', 'site_unreachable'] as const) {
      const none = noticeOf(failed(null, { reason }));
      expect(none.lines[0]).toBe(`What happened: ${FAILURE_COPY[reason]}.`);
      expect(none.lines[2]).toBe(FAILURE_NEXT[reason]);
    }
    // A row read before the field was kept still does not tell the reader to check the site is up.
    expect(text(noticeOf(failed(null, { reason: 'site_unreachable' })))).not.toMatch(
      /that the site is up/,
    );
    const backedOff = noticeOf(failed({ why: 'challenged', status: 429 }, { backoff: true }));
    expect(text(backedOff)).toContain('too many requests');
  });

  it('applies to nothing_read and site_unreachable only', () => {
    const other = noticeOf(failed({ why: 'challenged', status: 429 }, { reason: 'internal' }));
    expect(other.title).toBe('This audit did not finish');
    expect(other.lines[0]).toBe(`What happened: ${FAILURE_COPY.internal}.`);
  });
});
