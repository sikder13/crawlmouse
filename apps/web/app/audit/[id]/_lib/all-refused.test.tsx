/**
 * A check whose every page answered without a 2xx (ebay, staging check fe4ab547: 500 pages, all 403)
 * fails nothing_read, and its page says what the site answered, built from the data (`answered`,
 * lib/v2/pipeline/load-for.ts), keyed on the kind of answer (CTO note 068): 401, 403, 429 or a
 * challenge refused our crawler; 404 and 410 were not found; a 5xx is a server error; a 3xx that led
 * to another site moved (named); anything else is named by its status alone. Only a refusal is called
 * one, and only a refusal gets the firewall advice.
 */
import fc from 'fast-check';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CheckRead } from '../../../../lib/v2/pipeline/public';
import type { Answer } from '../../../../lib/v2/pipeline/statuses';
import { CheckPage, noticeOf } from './CheckPage';
import { FAILURE_COPY, FAILURE_NEXT } from './failure-copy';

type Failed = Extract<CheckRead, { state: 'failed' }>;

const failed = (answered: Answer[], over: Partial<Failed> = {}): Failed => ({
  state: 'failed',
  checkId: '00000000-0000-4000-8000-000000000001',
  host: 'shop.example',
  failedAt: '2026-11-06T12:00:00Z',
  reason: 'nothing_read',
  kept: false,
  backoff: false,
  answered,
  robots: null,
  ...over,
});
const a = (status: number, pages: number, more: Partial<Answer> = {}): Answer => ({
  status,
  challenged: false,
  moved_to: null,
  pages,
  ...more,
});
const FIREWALL =
  'No grade was given. If a firewall or bot protection turns crawlers away, that is the first place to look; it may still let a browser in. A new audit is free.';

describe('a check whose every page answered without a 2xx, by the kind of answer', () => {
  it('refused (403): says so, with the status and the count, and points at the firewall', () => {
    const n = noticeOf(failed([a(403, 500)]));
    expect(n.title).toBe('This site refused our crawler');
    expect(n.lines[0]).toBe(
      'What happened: all 500 pages refused our crawler (HTTP 403), so there is nothing to grade.',
    );
    expect(n.lines[1]).toBe('It stopped on 6 Nov 2026, 12:00 UTC.');
    expect(n.lines[2]).toBe(FIREWALL);
  });

  it.each([401, 429])('refused (%i) too', (status) => {
    const n = noticeOf(failed([a(status, 3)]));
    expect(n.title).toBe('This site refused our crawler');
    expect(n.lines[0]).toContain(`refused our crawler (HTTP ${status})`);
  });

  it('a challenge is a refusal whatever its status, a 503 included', () => {
    const n = noticeOf(failed([a(503, 40, { challenged: true })]));
    expect(n.title).toBe('This site refused our crawler');
    expect(n.lines[0]).toBe(
      'What happened: all 40 pages refused our crawler (a challenge page, HTTP 503), so there is nothing to grade.',
    );
    expect(n.lines[2]).toBe(FIREWALL);
  });

  it('not found (404, 410): not a refusal, and no firewall advice', () => {
    const n = noticeOf(failed([a(404, 1)]));
    expect(n.title).toBe('This site’s pages were not found');
    expect(n.lines[0]).toBe(
      'What happened: the one page that answered was not found (HTTP 404), so there is nothing to grade.',
    );
    expect(n.lines.join(' ')).not.toMatch(/refused|firewall/);
    expect(n.lines[2]).toBe(
      'No grade was given. Check that the address is right and that the site is live. A new audit is free.',
    );
    expect(noticeOf(failed([a(410, 7), a(404, 2)])).lines[0]).toBe(
      'What happened: all 9 pages were not found (HTTP 404 and HTTP 410), so there is nothing to grade.',
    );
  });

  it('server errors (5xx): not a refusal', () => {
    const n = noticeOf(failed([a(503, 12), a(500, 1)]));
    expect(n.title).toBe('This site answered with server errors');
    expect(n.lines[0]).toBe(
      'What happened: all 13 pages answered with server errors (HTTP 500 and HTTP 503), so there is nothing to grade.',
    );
    expect(n.lines.join(' ')).not.toMatch(/refused|firewall/);
    expect(n.lines[2]).toBe(
      'No grade was given. The site’s server answered with errors; run it again once it answers normally. A new audit is free.',
    );
  });

  it('moved (a 3xx to another site): names the host', () => {
    const n = noticeOf(failed([a(301, 1, { moved_to: 'www.newshop.example' })]));
    expect(n.title).toBe('This site has moved to www.newshop.example');
    expect(n.lines[0]).toBe(
      'What happened: the one page that answered redirected to another site, www.newshop.example (HTTP 301), so there is nothing to grade.',
    );
    expect(n.lines[2]).toBe(
      'No grade was given. Run the audit on www.newshop.example, where it redirects. A new audit is free.',
    );
  });

  it('moved to several sites: names three hosts and counts the rest', () => {
    const hosts = ['a.example', 'b.example', 'c.example', 'd.example', 'e.example'];
    const n = noticeOf(failed(hosts.map((h, i) => a(302, 10 - i, { moved_to: h }))));
    expect(n.title).toBe('This site redirected to other sites');
    expect(n.lines[0]).toBe(
      'What happened: all 40 pages redirected to other sites, a.example, b.example, c.example and 2 other hosts (HTTP 302), so there is nothing to grade.',
    );
    expect(n.lines[2]).toBe('No grade was given. A new audit is free.');
  });

  it('anything else is named by its status alone', () => {
    const n = noticeOf(failed([a(400, 2), a(304, 1)]));
    expect(n.title).toBe('We could not read this site');
    expect(n.lines[0]).toBe(
      'What happened: all 3 pages answered HTTP 304 and HTTP 400, so there is nothing to grade.',
    );
    expect(n.lines[2]).toBe('No grade was given. A new audit is free.');
  });

  it('a mix: each kind with its count, most pages first, and the firewall advice when one refused', () => {
    const n = noticeOf(
      failed([a(403, 1480), a(404, 20), a(503, 1), a(301, 4, { moved_to: 'elsewhere.example' })]),
    );
    expect(n.title).toBe('No page of this site could be read');
    expect(n.lines[0]).toBe(
      'What happened: of the 1,505 pages that answered, 1,480 refused our crawler (HTTP 403), 20 were not found (HTTP 404), 4 redirected to another site, elsewhere.example (HTTP 301) and 1 answered with a server error (HTTP 503), so there is nothing to grade.',
    );
    expect(n.lines[2]).toBe(FIREWALL);
  });

  it('a mix with no refusal gets no firewall advice', () => {
    const n = noticeOf(failed([a(404, 3), a(500, 2)]));
    expect(n.title).toBe('No page of this site could be read');
    expect(n.lines.join(' ')).not.toMatch(/refused|firewall/);
    expect(n.lines[2]).toBe('No grade was given. A new audit is free.');
  });

  it('names exactly the statuses and hosts the data holds, with the total, and calls only a refusal one', () => {
    const HOSTS = ['x.example', 'y.example', 'z.example'];
    const answer = fc.record({
      status: fc.integer({ min: 300, max: 599 }),
      challenged: fc.boolean(),
      moved_to: fc.option(fc.constantFrom(...HOSTS), { nil: null }),
      pages: fc.oneof(fc.constant(1), fc.integer({ min: 1, max: 5000 })),
    });
    fc.assert(
      fc.property(
        fc.uniqueArray(answer, {
          minLength: 1,
          maxLength: 6,
          selector: (x) => `${x.status}|${x.challenged}|${x.moved_to}`,
        }),
        (as) => {
          const line = noticeOf(failed(as)).lines[0]!;
          const named = new Set([...line.matchAll(/HTTP (\d{3})/g)].map((m) => Number(m[1])));
          expect(named).toEqual(new Set(as.map((x) => x.status)));
          // A challenge is read first: a challenged page is a refusal, wherever it led.
          for (const host of HOSTS) {
            const held = as.some((x) => x.moved_to === host && !x.challenged);
            expect(line.includes(host)).toBe(held);
          }
          expect(line.includes('challenge page')).toBe(as.some((x) => x.challenged));
          const total = as.reduce((n, x) => n + x.pages, 0);
          if (total === 1) expect(line).toContain('the one page that answered');
          else expect(line).toContain(` ${total.toLocaleString('en-GB')} pages`);
          const refused = as.some(
            (x) => x.challenged || (x.moved_to === null && [401, 403, 429].includes(x.status)),
          );
          expect(line.includes('refused our crawler')).toBe(refused);
        },
      ),
    );
  });

  it('renders the title and the line on the page', () => {
    const markup = renderToStaticMarkup(CheckPage({ read: failed([a(403, 500)]) }) as ReactElement);
    expect(markup).toContain('This site refused our crawler');
    expect(markup).toContain('all 500 pages refused our crawler (HTTP 403)');
  });

  it('keeps today’s words with nothing answered, and the back-off words when we backed off', () => {
    const none = noticeOf(failed([]));
    expect(none.title).toBe('We could not read this site');
    expect(none.lines[0]).toBe(`What happened: ${FAILURE_COPY.nothing_read}.`);
    expect(none.lines[2]).toBe(FAILURE_NEXT.nothing_read);
    const backedOff = noticeOf(failed([a(429, 3)], { backoff: true }));
    expect(backedOff.lines.join(' ')).toContain('too many requests');
    expect(backedOff.title).toBe('We could not read this site');
  });

  // The two kinds of words cannot both be due in practice (a robots.txt that could not be used means
  // no page was fetched), so the order is a rule, pinned here: what the pages answered comes first.
  it('what the pages answered comes before a robots.txt finding', () => {
    const n = noticeOf(failed([a(403, 5)], { robots: { why: 'challenged', status: 429 } }));
    expect(n.title).toBe('This site refused our crawler');
    expect(n.lines[0]).toContain('all 5 pages refused our crawler (HTTP 403)');
    expect(noticeOf(failed([], { robots: { why: 'challenged', status: 429 } })).title).toBe(
      'This site challenged our crawler',
    );
  });

  it('applies to nothing_read only', () => {
    const other = noticeOf(failed([a(403, 2)], { reason: 'internal' }));
    expect(other.title).toBe('This audit did not finish');
    expect(other.lines[0]).toBe(`What happened: ${FAILURE_COPY.internal}.`);
  });
});
