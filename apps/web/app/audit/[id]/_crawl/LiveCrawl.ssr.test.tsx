import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { INITIAL_STATE, reduce } from '../../../../lib/v2/progress';
import { liveNotices } from '../../../../lib/v2/view/crawl';
import { LiveCrawl } from './LiveCrawl';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

describe('LiveCrawl on the server', () => {
  it('renders the screen before any event, with no window and no stream', () => {
    expect(typeof window).toBe('undefined');
    const html = renderToStaticMarkup(
      <LiveCrawl checkId="0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11" host="shop.example" />,
    );
    expect(html).toContain('shop.example');
    expect(html).toContain('Starting');
    expect(html).toContain('Cancel this audit');
    expect(html).not.toContain('data-v2-verdicts');
  });

  // Running 3 names no crawler while the check runs: the step strip says when the crawler tests run, and
  // the result says what each crawler received.
  it('names the crawler tests as a step, and lists no crawler while it runs', () => {
    const html = renderToStaticMarkup(
      <LiveCrawl
        checkId="0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11"
        host="shop.example"
        crawlers={[{ ua: 'GPTBot', scored: true }]}
      />,
    );
    expect(html).toContain('AI crawler tests');
    expect(html).not.toContain('data-v2-verdicts');
    const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
    expect(main).toContain('AI crawler tests');
    expect(main).not.toContain('GPTBot');
  });

  it('states each job from the stored progress, before any event and with no stream (owner rule R2)', () => {
    const html = renderToStaticMarkup(
      <LiveCrawl
        checkId="0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11"
        host="shop.example"
        jobs={{
          crawl: { state: 'done', done: 60, total: 60, eta_at: null, latest_at: null },
          crawler_tests: {
            state: 'now',
            done: 24,
            total: 50,
            eta_at: '2026-12-02T15:42:10.000Z',
            latest_at: '2026-12-02T15:58:00.000Z',
          },
          render: { state: 'next', done: 0, total: null, eta_at: null, latest_at: null },
        }}
      />,
    );
    expect(html).toContain('data-v2-jobs');
    expect(html).toContain('<li>Crawl: done, 60 of 60 pages</li>');
    expect(html).toContain(
      '<li>Crawler tests: running, 24 of 50 pages tested, expected between 15:40 UTC and 15:50 UTC</li>',
    );
    expect(html).toContain('<li>Rendering: waiting</li>');
  });

  // #653: one screen, one zone. Each line that prints a time, and every clock time on the page.
  const timed = (zone: string | undefined, month: '07' | '12') => {
    const job = (eta: string, latest: string | null) => ({
      state: 'now' as const,
      done: 24,
      total: 50,
      eta_at: `2026-${month}-02T${eta}:00.000Z`,
      latest_at: latest && `2026-${month}-02T${latest}:00.000Z`,
    });
    const html = renderToStaticMarkup(
      <LiveCrawl
        checkId="0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11"
        host="shop.example"
        startedAt={`2026-${month}-02T03:31:05.000Z`}
        {...(zone ? { zone } : {})}
        jobs={{
          crawl: job('15:36', null),
          crawler_tests: job('15:42', '15:58'),
          render: job('16:20', '16:05'),
        }}
      />,
    );
    const text = html.replace(/<[^>]+>/g, '\n');
    return {
      lines: text.split('\n').filter((l) => /\d{2}:\d{2}/.test(l)),
      zones: new Set([...text.matchAll(/(?<!\d)\d{2}:\d{2}(?: ([A-Z]{3}))?/g)].map((m) => m[1])),
    };
  };
  const INDY = 'America/Indiana/Indianapolis';

  it('gives every time in the account’s zone to a signed-in reader (#653)', () => {
    expect(timed(INDY, '12')).toEqual({
      lines: [
        'Tue 1 Dec 2026, 22:31 EST',
        'Crawl: running, 0 of 50 pages, expected by 10:36 EST',
        'Crawler tests: running, 24 of 50 pages tested, expected between 10:40 EST and 10:50 EST',
        'Rendering: running, 24 of 50 pages rendered, by 11:05 EST at the latest',
      ],
      zones: new Set(['EST']),
    });
  });

  it('names daylight time on a summer date (#653)', () => {
    expect(timed(INDY, '07')).toEqual({
      lines: [
        'Wed 1 Jul 2026, 23:31 EDT',
        'Crawl: running, 0 of 50 pages, expected by 11:36 EDT',
        'Crawler tests: running, 24 of 50 pages tested, expected between 11:40 EDT and 11:50 EDT',
        'Rendering: running, 24 of 50 pages rendered, by 12:05 EDT at the latest',
      ],
      zones: new Set(['EDT']),
    });
  });

  it('gives every time in UTC to a signed-out reader (#653)', () => {
    expect(timed(undefined, '12')).toEqual({
      lines: [
        'Wed 2 Dec 2026, 03:31 UTC',
        'Crawl: running, 0 of 50 pages, expected by 15:36 UTC',
        'Crawler tests: running, 24 of 50 pages tested, expected between 15:40 UTC and 15:50 UTC',
        'Rendering: running, 24 of 50 pages rendered, by 16:05 UTC at the latest',
      ],
      zones: new Set(['UTC']),
    });
  });

  it('gives the UTC text, and draws the page, for a zone the runtime does not know (#653)', () => {
    expect(timed('Mars/Olympus', '12')).toEqual(timed(undefined, '12'));
  });

  it('starts both page counts from the row’s stored one (issue #565)', () => {
    const next = { state: 'next' as const, done: 0, total: null, eta_at: null, latest_at: null };
    const html = renderToStaticMarkup(
      <LiveCrawl
        checkId="0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11"
        host="shop.example"
        stored={{
          pages_crawled: 450,
          links_found: 900,
          steps: [
            { phase: 'robots_and_sitemap', state: 'done' },
            { phase: 'homepage', state: 'done' },
            { phase: 'crawl', state: 'now' },
            { phase: 'crawler_tests', state: 'next' },
            { phase: 'without_js', state: 'next' },
            { phase: 'grading', state: 'next' },
          ],
        }}
        jobs={{
          crawl: { state: 'now', done: 450, total: 2000, eta_at: null, latest_at: null },
          crawler_tests: next,
          render: next,
        }}
      />,
    );
    expect(html).toContain('<dd data-v2-count="pages">450</dd>');
    expect(html).toContain('<li>Crawl: running, 450 of 2,000 pages</li>');
    // The step is the row's too, in the server's own markup (issue #618).
    expect(html).toContain('Step 3 of 6 · Every page');
    expect(html).not.toContain('Starting');
  });

  it('draws no job list for a check stored before its jobs were kept', () => {
    const html = renderToStaticMarkup(
      <LiveCrawl checkId="0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11" host="shop.example" jobs={null} />,
    );
    expect(html).not.toContain('data-v2-jobs');
  });
});

describe('liveNotices', () => {
  const fine = { reconnecting: false, cancelFailed: false };
  const counted = (pages: number) =>
    reduce(INITIAL_STATE, { type: 'counts', at_ms: 1, pages_crawled: pages, links_found: 0 });

  it('says nothing while the map shows each page counted', () => {
    expect(liveNotices(INITIAL_STATE, fine)).toEqual([]);
  });

  it('counts what the map leaves out from the state, in the singular and the plural', () => {
    expect(liveNotices(counted(1), fine)).toEqual([
      'The map shows 0 of the 1 page fetched so far.',
    ]);
    expect(liveNotices(counted(1200), fine)).toEqual([
      'The map shows 0 of the 1,200 pages fetched so far.',
    ]);
  });

  // c/027 B: the sentence counts what the map draws, not every page the screen holds.
  const fetched = (paths: readonly string[], linked: (path: string) => string | null) => {
    const url = (p: string) => `https://shop.example${p}`;
    let state = INITIAL_STATE;
    for (const p of paths) {
      const from = linked(p);
      if (from !== null) {
        state = reduce(state, {
          type: 'page_linked',
          at_ms: 1,
          url: url(p),
          from: url(from),
          via: 'link',
        });
      }
      state = reduce(state, {
        type: 'page_fetched',
        at_ms: 1,
        url: url(p),
        identity: 'Crawlmouse',
        purpose: 'crawl',
        status: 200,
        ms: 10,
        links: 1,
      });
    }
    return reduce(state, {
      type: 'counts',
      at_ms: 1,
      pages_crawled: paths.length,
      links_found: paths.length,
    });
  };

  it('counts only the pages a link reaches, which are the ones the map draws', () => {
    // The home page and two pages no link has reached yet: held, not drawn.
    const state = fetched(['/', '/a', '/b'], () => null);
    expect(state.nodes).toHaveLength(3);
    expect(liveNotices(state, fine)).toEqual(['The map shows 1 of the 3 pages fetched so far.']);
  });

  it('counts at most the 500 pages the map draws', () => {
    const paths = ['/', ...Array.from({ length: 649 }, (_, i) => `/p${i}`)];
    const all = fetched(paths, (p) => (p === '/' ? null : '/'));
    expect(liveNotices(all, fine)).toEqual(['The map shows 500 of the 650 pages fetched so far.']);
    const few = fetched(paths.slice(0, 40), (p) => (p === '/' ? null : '/'));
    expect(liveNotices(few, fine)).toEqual([]);
  });

  it('says it is reconnecting only after a minute out, and only while the check has not ended', () => {
    const lost = { reconnecting: true, cancelFailed: false };
    expect(liveNotices(INITIAL_STATE, lost)).toEqual(['Reconnecting… the audit is still running.']);
    const ended = reduce(INITIAL_STATE, { type: 'ended', at_ms: 1, status: 'failed' });
    expect(liveNotices(ended, lost)).toEqual([]);
  });
});
