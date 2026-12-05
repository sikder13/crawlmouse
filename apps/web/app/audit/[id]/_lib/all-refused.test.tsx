/**
 * A check whose every page answered without a 2xx (ebay, staging check fe4ab547: 500 pages, all 403)
 * fails nothing_read, and its page says the site refused our crawler, with the statuses the pages
 * gave, built from the data (`refusals`, lib/v2/pipeline/load-for.ts).
 */
import fc from 'fast-check';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CheckRead } from '../../../../lib/v2/pipeline/public';
import { CheckPage, noticeOf } from './CheckPage';
import { FAILURE_COPY, FAILURE_NEXT } from './failure-copy';

type Failed = Extract<CheckRead, { state: 'failed' }>;
type Refusal = Failed['refusals'][number];

const failed = (refusals: Refusal[], over: Partial<Failed> = {}): Failed => ({
  state: 'failed',
  checkId: '00000000-0000-4000-8000-000000000001',
  host: 'shop.example',
  failedAt: '2026-11-06T12:00:00Z',
  reason: 'nothing_read',
  kept: false,
  backoff: false,
  refusals,
  ...over,
});

describe('the page of a check whose every page was refused', () => {
  it('names the one status every page gave, and the page count', () => {
    const notice = noticeOf(failed([{ status: 403, pages: 500 }]));
    expect(notice.title).toBe('This site refused our crawler');
    expect(notice.lines[0]).toBe(
      'What happened: the site refused our crawler on every page that answered. All 500 pages answered HTTP 403, so there is nothing to grade.',
    );
    expect(notice.lines[1]).toBe('It stopped on 6 Nov 2026, 12:00 UTC.');
  });

  it('says "the one page" for a single page', () => {
    expect(noticeOf(failed([{ status: 404, pages: 1 }])).lines[0]).toContain(
      'The one page that answered gave HTTP 404, so there is nothing to grade.',
    );
  });

  it('lists each status with its pages when they differ', () => {
    expect(
      noticeOf(
        failed([
          { status: 403, pages: 1480 },
          { status: 404, pages: 20 },
          { status: 503, pages: 1 },
        ]),
      ).lines[0],
    ).toBe(
      'What happened: the site refused our crawler on every page that answered. Of the 1,501 pages that answered, 1,480 gave HTTP 403, 20 gave HTTP 404 and 1 gave HTTP 503, so there is nothing to grade.',
    );
  });

  it('names exactly the statuses the data holds, with their counts and total', () => {
    const refusals = fc
      .uniqueArray(fc.integer({ min: 300, max: 599 }), { minLength: 1, maxLength: 6 })
      .chain((statuses) =>
        fc.tuple(
          ...statuses.map((status) =>
            // Small counts too, so the one-page wording is reached.
            fc.oneof(fc.constant(1), fc.integer({ min: 1, max: 5000 })).map((pages) => ({
              status,
              pages,
            })),
          ),
        ),
      );
    fc.assert(
      fc.property(refusals, (rs) => {
        const line = noticeOf(failed(rs)).lines[0]!;
        const named = [...line.matchAll(/HTTP (\d{3})/g)].map((m) => Number(m[1])).sort();
        expect(named).toEqual(rs.map((r) => r.status).sort());
        const total = rs.reduce((n, r) => n + r.pages, 0);
        // The count is written out, except for one page, which is "the one page".
        if (total === 1) expect(line).toContain('The one page that answered');
        else expect(line).toContain(` ${total.toLocaleString('en-GB')} pages`);
        if (rs.length > 1) {
          for (const r of rs) {
            expect(line).toContain(`${r.pages.toLocaleString('en-GB')} gave HTTP ${r.status}`);
          }
        }
      }),
    );
  });

  it('points at what turns crawlers away, not robots.txt, which it read', () => {
    const notice = noticeOf(failed([{ status: 403, pages: 500 }]));
    const text = notice.lines.join(' ');
    expect(text).not.toContain('robots.txt');
    expect(notice.lines[2]).toBe(
      'No grade was given. If a firewall or bot protection turns crawlers away, that is the first place to look; it may still let a browser in. A new audit is free.',
    );
  });

  it('renders the title and the line on the page', () => {
    const markup = renderToStaticMarkup(
      CheckPage({ read: failed([{ status: 403, pages: 500 }]) }) as ReactElement,
    );
    expect(markup).toContain('This site refused our crawler');
    expect(markup).toContain('All 500 pages answered HTTP 403');
  });

  it('keeps today’s words with no refusals, and the back-off words when we backed off', () => {
    const none = noticeOf(failed([]));
    expect(none.title).toBe('We could not read this site');
    expect(none.lines[0]).toBe(`What happened: ${FAILURE_COPY.nothing_read}.`);
    expect(none.lines[2]).toBe(FAILURE_NEXT.nothing_read);
    const backedOff = noticeOf(failed([{ status: 429, pages: 3 }], { backoff: true }));
    expect(backedOff.lines.join(' ')).toContain('too many requests');
    expect(backedOff.title).toBe('We could not read this site');
  });

  it('applies to nothing_read only', () => {
    const other = noticeOf(failed([{ status: 403, pages: 2 }], { reason: 'internal' }));
    expect(other.title).toBe('This audit did not finish');
    expect(other.lines[0]).toBe(`What happened: ${FAILURE_COPY.internal}.`);
  });
});
