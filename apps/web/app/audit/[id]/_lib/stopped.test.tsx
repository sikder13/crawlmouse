/**
 * A check that is not running and has no result (paused, failed, expired) is drawn on the Running 3
 * frame (CTO 056, owner green 2026-12-09): the header, the counts the row holds, and one card in the
 * page's flow. Every sentence is the one the notices already rendered from the row; the map is not
 * drawn, because no map is stored for a check that did not finish.
 */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import type { CheckRead } from '../../../../lib/v2/pipeline/public';
import { dateTimeUtc } from '../../../../lib/v2/format';
import { crawlCrumb } from '../../../../lib/v2/view/crawl';
import { CheckPage, deferredNoticeOf, noticeOf, stoppedOf } from './CheckPage';

vi.mock('next/navigation', async (actual) => ({
  ...(await actual<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
}));

const ID = '00000000-0000-4000-8000-000000000001';
const NOW = Date.parse('2026-12-09T17:00:00Z');

const deferred = (
  over: Partial<Extract<CheckRead, { state: 'waiting' }>> = {},
): Extract<CheckRead, { state: 'waiting' }> => ({
  state: 'waiting',
  checkId: ID,
  host: 'shop.example',
  status: 'deferred',
  queuedAt: '2026-12-09T16:40:00Z',
  startedAt: '2026-12-09T16:41:00Z',
  progress: {
    steps: [
      { phase: 'robots_and_sitemap', state: 'done' },
      { phase: 'homepage', state: 'done' },
      { phase: 'crawl', state: 'now' },
      { phase: 'crawler_tests', state: 'next' },
      { phase: 'without_js', state: 'next' },
      { phase: 'grading', state: 'next' },
    ],
    pages_crawled: 128,
    links_found: 412,
    jobs: {
      crawl: { state: 'now', done: 128, total: 214, eta_at: null },
      crawler_tests: { state: 'next', done: 0, total: null, eta_at: null },
      render: { state: 'next', done: 0, total: null, eta_at: null },
    },
  } as never,
  deferredUntil: '2026-12-09T17:40:00Z',
  kept: false,
  ...over,
});
const failed: Extract<CheckRead, { state: 'failed' }> = {
  state: 'failed',
  checkId: ID,
  host: 'shop.example',
  failedAt: '2026-12-09T17:12:00Z',
  reason: 'site_unreachable',
  kept: false,
  backoff: false,
  robots: null,
  answered: [],
};
const expired = (finishedAt: string | null): Extract<CheckRead, { state: 'expired' }> =>
  ({
    state: 'expired',
    checkId: ID,
    host: 'shop.example',
    expiredAt: '2026-12-09T14:05:00Z',
    finishedAt,
    kept: false,
  }) as Extract<CheckRead, { state: 'expired' }>;

const html = (read: CheckRead) =>
  renderToStaticMarkup(CheckPage({ read, now: NOW }) as ReactElement);
const words = (s: string) =>
  s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');

describe('the view of a check that is not running and has no result', () => {
  it('paused: every sentence of the deferred notice, each in its place, and the row’s counts', () => {
    const read = deferred();
    const notice = deferredNoticeOf(read, NOW);
    const v = stoppedOf(read, NOW);
    expect(v.state).toBe('deferred');
    expect(v.eyebrow).toBe('Paused');
    expect(v.heading).toBe('The audit of shop.example is partly done');
    expect(v.line).toBe(notice.lines[0]);
    expect(v.counts).toEqual({ pages: 128, links: 412 });
    expect(v.card.title).toBe('Where each job stopped');
    // The card holds the job lines and the crawler-update line; the leave line goes below.
    expect([v.line, ...v.card.list, ...v.card.lines, v.leave]).toEqual(notice.lines);
    expect(v.card.action).toBeNull();
  });

  it('paused with no progress kept: no counts, and the notice’s own line for the missing jobs', () => {
    const read = deferred({ progress: null });
    const v = stoppedOf(read, NOW);
    expect(v.counts).toBeNull();
    expect([v.line, ...v.card.list, ...v.card.lines, v.leave]).toEqual(
      deferredNoticeOf(read, NOW).lines,
    );
  });

  it('failed: the notice’s title naming the site, its stop time under it, the rest in the card, and a new audit', () => {
    const notice = noticeOf(failed);
    const v = stoppedOf(failed, NOW);
    expect(v.eyebrow).toBe('Stopped');
    // The title names the site where today's says "this site"; nothing else in it changes.
    expect(notice.title).toBe('We could not reach this site');
    expect(v.heading).toBe('We could not reach shop.example');
    expect(v.line).toBe('It stopped on 9 Dec 2026, 17:12 UTC.');
    expect(v.counts).toBeNull();
    // No "What happened" heading over a line that begins "What happened:" (the approved card said it twice).
    expect(v.card.title).toBeNull();
    expect(v.card.lines[0]).toMatch(/^What happened: /);
    expect([v.card.lines[0], v.line, ...v.card.lines.slice(1)]).toEqual(notice.lines);
    expect(v.card.action).toEqual({ label: 'Start a new audit', href: '/' });
    expect(v.leave).toBeNull();
  });

  it.each([
    ['graded, then expired', '2026-12-08T14:05:00Z'],
    ['never graded', null],
  ])('expired (%s): the notice’s title and both its lines, and a new audit', (_, finishedAt) => {
    const read = expired(finishedAt);
    const notice = noticeOf(read);
    const v = stoppedOf(read, NOW);
    expect(v.eyebrow).toBe('Expired');
    expect(v.heading).toBe(notice.title);
    expect([v.line, ...v.card.lines]).toEqual(notice.lines);
    expect(v.card.title).toBe('What you can do');
    expect(v.card.action).toEqual({ label: 'Start a new audit', href: '/' });
  });
});

describe('the expired screen reads the real retention', () => {
  it('names the 24-hour window and the row’s own expires_at, never a fixed period', () => {
    const v = stoppedOf(expired('2026-12-08T14:05:00Z'), NOW);
    expect(v.card.lines).toContain('An audit nobody keeps stays visible for 24 hours.');
    expect(v.line).toContain(dateTimeUtc('2026-12-09T14:05:00Z'));
    const moved = stoppedOf(
      { ...expired(null), expiredAt: '2026-12-03T09:30:00Z' } as Parameters<typeof stoppedOf>[0],
      NOW,
    );
    expect(moved.line).toContain(dateTimeUtc('2026-12-03T09:30:00Z'));
    expect(JSON.stringify(v)).not.toMatch(/month|30 days/i);
  });
});

describe('the times of a stopped check are in the reader’s zone, every one of them (#653)', () => {
  const INDY = 'America/Indiana/Indianapolis';
  const times = (read: CheckRead, zone: string | null) =>
    words(renderToStaticMarkup(CheckPage({ read, now: NOW, zone }) as ReactElement)).match(
      /(?:\d+ \w{3} \d{4}, )?(?<!\d)\d{2}:\d{2}(?: [A-Z]{3})?/g,
    );

  it.each([
    ['paused', deferred(), ['12:40 EST'], ['17:40 UTC']],
    ['failed', failed, ['9 Dec 2026, 12:12 EST'], ['9 Dec 2026, 17:12 UTC']],
    [
      'failed, every page refused',
      { ...failed, reason: 'nothing_read', answered: [{ status: 403, pages: 3 }] } as CheckRead,
      ['9 Dec 2026, 12:12 EST'],
      ['9 Dec 2026, 17:12 UTC'],
    ],
    [
      'expired',
      expired('2026-12-08T03:05:00Z'),
      ['7 Dec 2026, 22:05 EST', '9 Dec 2026, 09:05 EST'],
      ['8 Dec 2026, 03:05 UTC', '9 Dec 2026, 14:05 UTC'],
    ],
    ['expired, never graded', expired(null), ['9 Dec 2026, 09:05 EST'], ['9 Dec 2026, 14:05 UTC']],
  ] as const)('%s', (_, read, signedIn, signedOut) => {
    expect(times(read, INDY)).toEqual(signedIn);
    expect(times(read, null)).toEqual(signedOut);
  });

  it('names daylight time on a summer date', () => {
    expect(times({ ...failed, failedAt: '2026-07-09T17:12:00Z' }, INDY)).toEqual([
      '9 Jul 2026, 13:12 EDT',
    ]);
  });
});

describe('the page of a check that is not running and has no result', () => {
  it.each([
    ['paused', deferred()],
    ['failed', failed],
    ['expired', expired('2026-12-08T14:05:00Z')],
  ] as const)('%s is drawn on the Running 3 frame, with no map and every sentence', (_, read) => {
    const out = html(read);
    expect(out).toContain('data-v2-running=""');
    expect(out).toContain('data-v2-stopped=""');
    expect(out).not.toContain('data-v2-run-map');
    const v = stoppedOf(read, NOW);
    const text = words(out);
    for (const s of [v.eyebrow, v.heading, v.line, ...v.card.list, ...v.card.lines]) {
      expect(text).toContain(s.replace(/\s+/g, ' '));
    }
    expect(out.match(/<h1[\s>]/g)).toHaveLength(1);
  });

  it('paused keeps its Cancel control; failed and expired have none, and offer a new audit', () => {
    expect(words(html(deferred()))).toContain('Cancel this audit');
    for (const read of [failed, expired(null)]) {
      const out = html(read);
      expect(words(out)).not.toContain('Cancel this audit');
      expect(out).toMatch(/<a[^>]*href="\/"[^>]*>[^<]*Start a new audit/);
    }
  });
});

describe('why a cancelled or timed-out check stopped (issue #586)', () => {
  const canceled = { ...failed, reason: 'canceled' as const };
  const LIMIT = /time limit|timed out|ran past/i;

  it('cancelled: says so, and mentions no time limit', () => {
    const text = words(html({ ...canceled, cancelled: true }));
    expect(text).toContain('What happened: the audit was cancelled.');
    expect(text).not.toMatch(LIMIT);
  });

  it('may have run past its time limit: does not say it was cancelled, nor that it timed out', () => {
    const text = words(html(canceled));
    expect(text).not.toContain('the audit was cancelled');
    expect(text).toContain(
      'what was recorded does not say whether it was cancelled or ran past its time limit.',
    );
  });
});

describe('the breadcrumb of a stopped check (issue #586)', () => {
  const crumbOf = (read: CheckRead, tier?: Parameters<typeof crawlCrumb>[0]) => {
    const node = CheckPage({
      read,
      now: NOW,
      ...(tier === undefined ? {} : { crumb: crawlCrumb(tier) }),
    });
    const doc = new JSDOM(renderToStaticMarkup(node as ReactElement)).window.document;
    const a = doc.querySelector('nav[aria-label="Breadcrumb"] a')!;
    return [a.textContent, a.getAttribute('href')];
  };
  const stopped = [
    ['paused', deferred({ kept: true })],
    ['failed', { ...failed, kept: true }],
    ['expired', expired(null)],
  ] as const;

  it.each(stopped)('%s: the running page’s crumb for a paid reader', (_, read) => {
    expect(crumbOf(read, 'pro')).toEqual(['Sites', '/dashboard']);
    expect(crumbOf(read, 'agency')).toEqual(['Clients', '/agency']);
  });

  it.each(stopped)('%s: "Free audit" for a reader signed out or on Free', (_, read) => {
    for (const tier of [null, 'free', undefined] as const) {
      expect(crumbOf(read, tier)).toEqual(['Free audit', '/']);
    }
  });
});

describe('the header of a check that is running or stopped (issue #565)', () => {
  const header = (read: CheckRead) => /<header[\s\S]*?<\/header>/.exec(html(read))![0];
  const running = { ...deferred({ deferredUntil: null }), status: 'running' } as CheckRead;
  const reads = [
    ['running', running],
    ['paused', deferred()],
    ['failed', failed],
  ] as const;

  it.each(reads)('%s and kept: the reader is a member, so Dashboard and no Log in', (_, read) => {
    const out = header({ ...read, kept: true } as CheckRead);
    expect(out).toMatch(/<a [^>]*href="\/dashboard"[^>]*>Dashboard</);
    expect(out).toContain('aria-label="Account"');
    expect(out).not.toContain('Log in');
    expect(out).not.toContain('href="/login"');
    // The address is read in the browser, never written into the server's HTML.
    expect(out).not.toContain('@');
  });

  it.each([...reads, ['expired', expired(null)] as const])(
    '%s and kept by nobody: the server draws Log in and no link to the dashboard',
    (_, read) => {
      const out = header(read);
      expect(out).toMatch(/<a [^>]*href="\/login"[^>]*>Log in</);
      expect(out).not.toContain('/dashboard');
    },
  );
});

describe('no two landmarks on a stopped screen share a role and a name (axe landmark-unique)', () => {
  // A <section> is a region landmark only when it has an accessible name; <nav> always is one.
  const landmarks = (out: string) => {
    const doc = new JSDOM(out).window.document;
    const name = (el: Element) => {
      const by = el.getAttribute('aria-labelledby');
      if (by) return doc.getElementById(by)?.textContent?.trim() ?? '';
      return el.getAttribute('aria-label') ?? '';
    };
    return [...doc.querySelectorAll('section, nav, main, aside, form')]
      .map((el) => ({ role: el.tagName.toLowerCase(), name: name(el) }))
      .filter((l) => l.role !== 'section' || l.name !== '')
      .map((l) => `${l.role}:${l.name}`);
  };
  it.each([
    ['paused', deferred()],
    ['failed', failed],
    ['failed, stalled', { ...failed, reason: 'stalled' } as CheckRead],
    ['expired, never graded', expired(null)],
    ['expired', expired('2026-12-08T14:05:00Z')],
  ] as const)('%s', (_, read) => {
    const found = landmarks(html(read));
    expect(found.length).toBeGreaterThan(1);
    expect(new Set(found).size).toBe(found.length);
  });
});
