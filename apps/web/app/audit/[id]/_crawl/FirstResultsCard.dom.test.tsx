// @vitest-environment jsdom
/** The first results card and the long audit's email request on the running audit (S-643). */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FirstResults } from '../../../../lib/v2/first-results';
import { PHASES, type ProgressEvent } from '../../../../lib/v2/progress';
import { LiveCrawl, type LiveCrawlProps } from './LiveCrawl';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CHECK = '0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11';
const HOST = 'shop.lab.crawlmouse.com';

class FakeEventSource {
  static CLOSED = 2;
  static last: FakeEventSource;
  readyState = 0;
  onmessage: ((e: { data: string; lastEventId: string }) => void) | null = null;
  constructor() {
    FakeEventSource.last = this;
  }
  addEventListener() {}
  close() {}
}

let root: Root;
let host: HTMLElement;
let status = 200;
const posted: { url: string; body: unknown }[] = [];

beforeEach(() => {
  posted.length = 0;
  status = 200;
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('CSS', { escape: (v: string) => v });
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  Element.prototype.animate = (() => ({
    cancel: () => undefined,
    finished: Promise.resolve(),
  })) as unknown as Element['animate'];
  (SVGElement.prototype as unknown as { getScreenCTM: () => null }).getScreenCTM = () => null;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    posted.push({ url, body: JSON.parse(String(init.body)) });
    return new Response('{}', { status });
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const next = { state: 'next' as const, done: 0, total: null, eta_at: null, latest_at: null };
const jobs = (total: number | null): NonNullable<LiveCrawlProps['jobs']> => ({
  crawl: { state: 'now', done: 0, total, eta_at: null, latest_at: null },
  crawler_tests: next,
  render: next,
});
const show = (props: Partial<LiveCrawlProps> = {}) =>
  act(() => root.render(<LiveCrawl checkId={CHECK} host={HOST} firstResults {...props} />));

let id = 0;
const send = (events: (ProgressEvent | FirstResults)[], withId = true) =>
  act(() => {
    events.forEach((e, i) => {
      if (withId && i === events.length - 1) id++;
      FakeEventSource.last.onmessage?.({ data: JSON.stringify(e), lastEventId: String(id) });
    });
  });
/** The crawl under way at `at_ms`, with this many pages read. */
const crawling = (pages: number, at_ms: number): ProgressEvent[] => [
  { type: 'stage', at_ms, phase: 'robots_and_sitemap', state: 'now' },
  { type: 'stage', at_ms, phase: 'robots_and_sitemap', state: 'done' },
  { type: 'stage', at_ms, phase: 'homepage', state: 'now' },
  { type: 'stage', at_ms, phase: 'homepage', state: 'done' },
  { type: 'stage', at_ms, phase: 'crawl', state: 'now' },
  { type: 'counts', at_ms, pages_crawled: pages, links_found: pages * 3 },
];
const RESULTS: FirstResults = {
  type: 'first_results',
  crawlers: [
    { ua: 'OAI-SearchBot', blocked: true },
    { ua: 'ChatGPT-User', blocked: true },
    { ua: 'PerplexityBot', blocked: false },
    { ua: 'Claude-SearchBot', blocked: false },
    { ua: 'GPTBot', blocked: false },
    { ua: 'ClaudeBot', blocked: false },
  ],
  robots_found: true,
  homepage_words: 1340,
  read_by_ms: 9000,
};

const card = () => host.querySelector('[data-v2-first-results]');
const prompt = () => host.querySelector('[data-v2-long-audit]');
const submit = async (form: HTMLFormElement, value: string) => {
  form.querySelector('input')!.value = value;
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
};

describe('the first results card', () => {
  it('is a table of the six AI crawlers, over the map, once the stream sends them', () => {
    show();
    send(crawling(3, 9000));
    expect(card()).toBeNull();
    send([RESULTS], false);
    expect(card()!.querySelector('h2')!.textContent).toBe(
      'First results: 2 of 6 AI crawlers are blocked by your robots.txt.',
    );
    expect(card()!.textContent).toContain('From robots.txt and your homepage');
    // Without the column names a phone's stacked row draws, which are hidden from a screen reader.
    const cells = (row: Element) =>
      [...row.children].map((c) => {
        const cell = c.cloneNode(true) as Element;
        cell.querySelectorAll('[class*="cellName"]').forEach((n) => n.remove());
        return cell.textContent;
      });
    expect(cells(card()!.querySelector('thead tr')!)).toEqual([
      'AI crawler',
      'What it is for',
      'Your robots.txt says',
      'How it was seen',
    ]);
    expect([...card()!.querySelectorAll('tbody tr')].map(cells)).toEqual([
      ['OAI-SearchBot', 'ChatGPT search', 'Problem: blocked by robots.txt', 'Declared'],
      ['ChatGPT-User', 'ChatGPT, when a person asks', 'Problem: blocked by robots.txt', 'Declared'],
      ['PerplexityBot', 'Perplexity answers', 'OK: allowed', 'Declared'],
      ['Claude-SearchBot', 'Claude search', 'OK: allowed', 'Declared'],
      ['GPTBot', 'AI training', 'OK: allowed', 'Declared'],
      ['ClaudeBot', 'AI training', 'OK: allowed', 'Declared'],
    ]);
    expect(card()!.textContent).toContain('1,340 words are in the HTML a crawler reads.');
    expect(card()!.textContent).toContain('read in the first 20 seconds');
    const map = host.querySelector('[data-v2-map-place]')!;
    expect(card()!.compareDocumentPosition(map)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});

describe('the email request', () => {
  it('is not shown for a short audit, however long the page has been open', () => {
    show({ jobs: jobs(60) });
    send(crawling(50, 600_000));
    expect(prompt()).toBeNull();
  });

  it('gives the minutes computed from the pages found and the read rate', () => {
    show({ jobs: jobs(500) });
    send(crawling(50, 60_000));
    expect(prompt()!.textContent).toContain(
      'This is a large site. The full result will take about 9 more minutes.',
    );
    expect(prompt()!.textContent).toContain(
      'We use the address to send you this result, and for nothing else.',
    );
  });

  it('with no estimate says the site is large and gives no number', () => {
    show({ jobs: jobs(2000) });
    send(crawling(3, 5000));
    const words = prompt()!.textContent!;
    expect(words).toContain('This is a large site.');
    expect(words).not.toMatch(/\d/);
  });

  it('posts the address to the notify route, says a refusal, then confirms', async () => {
    show({ jobs: jobs(2000), followUp: true });
    send(crawling(3, 5000));
    expect(prompt()!.textContent).toContain('one follow-up two days later');
    const form = prompt()!.querySelector('form')!;
    await submit(form, 'not an address');
    expect(posted).toEqual([]);
    status = 429;
    await submit(form, 'dana@example.com');
    expect(prompt()!.textContent).toContain('Too many addresses were sent from here today.');
    status = 200;
    await submit(form, 'dana@example.com');
    expect(posted.at(-1)).toEqual({
      url: `/api/checks/${CHECK}/notify`,
      body: { email: 'dana@example.com', follow_up: true },
    });
    expect(prompt()!.querySelector('form')).toBeNull();
    expect(prompt()!.textContent).toContain('We’ll email the result to dana@example.com');
    expect(document.activeElement?.textContent).toContain('dana@example.com');
  });

  it('does not ask a reader who is using, or has used, the screen’s own ask', async () => {
    show({ jobs: jobs(2000) });
    const own = host.querySelector<HTMLInputElement>('input[name="email"]')!;
    own.value = 'dana@';
    send(crawling(3, 5000));
    expect(prompt()).toBeNull();
    await submit(own.closest('form')!, 'dana@example.com');
    send([{ type: 'counts', at_ms: 6000, pages_crawled: 4, links_found: 12 }]);
    expect(host.textContent).toContain('address noted');
    expect(prompt()).toBeNull();
  });

  it('goes, with the card, when the audit ends', () => {
    show({ jobs: jobs(2000) });
    send(crawling(3, 5000));
    send([RESULTS], false);
    expect(prompt()).not.toBeNull();
    send([{ type: 'ended', at_ms: 9000, status: 'failed' }]);
    expect(prompt()).toBeNull();
    expect(card()).toBeNull();
  });
});

describe('with V2_RUNNING_FIRST_RESULTS off', () => {
  it('draws neither, whatever the stream sends, and adds no element to the screen', () => {
    show({ jobs: jobs(2000), firstResults: false });
    send(crawling(3, 5000));
    send([RESULTS], false);
    expect(card()).toBeNull();
    expect(prompt()).toBeNull();
    // The one element the switch adds is the empty place over the map.
    const map = host.querySelector('[data-v2-running] > section')!;
    expect(map.previousElementSibling!.hasAttribute('data-v2-early')).toBe(true);
    expect(PHASES).toHaveLength(host.querySelectorAll('ol[aria-label="Steps"] li').length);
  });
});
