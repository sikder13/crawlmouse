// @vitest-environment jsdom
/**
 * The crawl screen of a real check in a browser: it draws what the stream sends, says when the
 * stream is out of reach, and its two controls call the cancel and notify routes.
 */
import { act } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { frame } from '../../../api/checks/[id]/stream/serve';
import {
  START,
  checkEvents,
  type CheckFacts,
  type Cursor,
} from '../../../../lib/v2/pipeline/stream';
import { PHASES, type ProgressEvent } from '../../../../lib/v2/progress';
import {
  LIVE_EMAIL_DOES,
  LIVE_EMAIL_DOES_FOLLOW_UP,
  LiveCrawl,
  retryDelayMs,
  SILENT_MS,
} from './LiveCrawl';
import { RECONNECT_LINE_MS, RECONNECTING } from '../../../../lib/v2/view/crawl';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CHECK = '0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11';

/** An EventSource the test drives: what the browser would do is done by hand. */
class FakeEventSource {
  static CLOSED = 2;
  static made: FakeEventSource[] = [];
  readyState = 0;
  lastEventId = '';
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string; lastEventId: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly named = new Map<string, () => void>();
  constructor(readonly url: string) {
    FakeEventSource.made.push(this);
  }
  addEventListener(name: string, fn: () => void) {
    this.named.set(name, fn);
  }
  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
  /** The server's text for one group arrives. */
  send(events: ProgressEvent[], cursor: Cursor) {
    for (const block of frame(events, cursor).split('\n\n').filter(Boolean)) {
      const lines = block.split('\n');
      const id = lines.find((l) => l.startsWith('id: '));
      if (id) this.lastEventId = id.slice(4);
      const data = lines.find((l) => l.startsWith('data: '))!.slice(6);
      this.onmessage?.({ data, lastEventId: this.lastEventId });
    }
  }
  /** The connection drops and the browser retries by itself. */
  drop() {
    this.readyState = 0;
    this.onerror?.();
  }
  /** The server answered the connection with an error status. */
  refuse() {
    this.readyState = FakeEventSource.CLOSED;
    this.onerror?.();
  }
}

let root: Root | null = null;
let host: HTMLElement;
const fetched: { url: string; init: RequestInit }[] = [];
let answer = { status: 200 };

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'],
  });
  FakeEventSource.made = [];
  fetched.length = 0;
  answer = { status: 200 };
  refresh.mockClear();
  vi.stubGlobal('EventSource', FakeEventSource);
  // jsdom has no CSS.escape and no Web Animations; the map and the entering elements use them.
  vi.stubGlobal('CSS', { escape: (v: string) => v.replace(/["\\]/g, '\\$&') });
  Element.prototype.animate = (() => ({
    cancel: () => undefined,
    finished: Promise.resolve(),
  })) as unknown as Element['animate'];
  // Nor does it lay out SVG: the map falls back to one unit a pixel.
  (SVGElement.prototype as unknown as { getScreenCTM: () => null }).getScreenCTM = () => null;
  // jsdom has no matchMedia; the map asks it whether its panels are drawn over it.
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    fetched.push({ url, init });
    return new Response('{}', answer);
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<LiveCrawl checkId={CHECK} host="shop.example" />));
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const text = () => host.textContent ?? '';
/** The stage's three counts, as drawn: pages read, links found, time. */
const counts = () => {
  const at = (k: string) => host.querySelector(`[data-v2-count="${k}"]`)?.textContent ?? null;
  return { pages: at('pages'), links: at('links'), time: at('time') };
};
const eyebrow = () =>
  host.querySelector('[data-v2-running] h1')?.previousElementSibling?.textContent;
const notices = () =>
  [...host.querySelectorAll('[data-v2-live-notices] p')].map((p) => p.textContent);
const source = () => FakeEventSource.made.at(-1)!;
const settle = () => act(async () => void (await Promise.resolve()));

const crawling: { events: ProgressEvent[]; cursor: Cursor } = {
  events: [
    {
      type: 'page_fetched',
      at_ms: 500,
      url: 'https://shop.example/',
      identity: 'UA',
      purpose: 'crawl',
      status: 200,
      ms: 80,
      links: 4,
    },
    { type: 'stage', at_ms: 9000, phase: 'robots_and_sitemap', state: 'now' },
    { type: 'stage', at_ms: 9000, phase: 'robots_and_sitemap', state: 'done' },
    { type: 'stage', at_ms: 9000, phase: 'homepage', state: 'now' },
    { type: 'stage', at_ms: 9000, phase: 'homepage', state: 'done' },
    { type: 'stage', at_ms: 9000, phase: 'crawl', state: 'now' },
    { type: 'counts', at_ms: 9000, pages_crawled: 3, links_found: 12 },
  ],
  cursor: { ...START, batch: 1, step: 5, pages: 3, links: 12, at: 9000 },
};

/** A row's steps with `phase` under way, as the pipeline writes them (steps/progress.ts). */
const stepsAt = (phase: (typeof PHASES)[number]) =>
  PHASES.map((p, i) => {
    const now = PHASES.indexOf(phase);
    return { phase: p, state: i < now ? 'done' : i === now ? 'now' : 'next' } as const;
  });

describe('LiveCrawl', () => {
  it('opens the check’s stream and draws what it sends', () => {
    expect(FakeEventSource.made.map((s) => s.url)).toEqual([`/api/checks/${CHECK}/stream`]);
    expect(text()).toContain('shop.example');
    expect(text()).toContain('Starting');
    act(() => source().send(crawling.events, crawling.cursor));
    expect(eyebrow()).toBe('Step 3 of 6 · Every page');
    expect(counts()).toEqual({ pages: '3', links: '12', time: '0:09' });
    // One of the three pages fetched is drawn: the screen says what its map leaves out.
    expect(notices()).toEqual(['The map shows 1 of the 3 pages fetched so far.']);
    // No verdict is streamed, so no crawler panel is drawn.
    expect(host.querySelector('[data-v2-verdicts]')).toBeNull();
  });

  it('with no stream event, counts the elapsed time from the row’s start (Q1’s break 4d)', () => {
    const startedAt = new Date(Date.now() - 4 * 60_000).toISOString();
    act(() =>
      root!.render(<LiveCrawl checkId={CHECK} host="shop.example" startedAt={startedAt} />),
    );
    expect(counts().time).toMatch(/^4:0[01]$/);
  });

  it('hydrates the times in the account’s zone with the server’s own text (#653)', () => {
    const next = { state: 'next' as const, done: 0, total: null, eta_at: null, latest_at: null };
    const page = (
      <LiveCrawl
        checkId={CHECK}
        host="shop.example"
        zone="America/Indiana/Indianapolis"
        startedAt="2026-12-02T15:31:05.000Z"
        jobs={{
          crawl: {
            state: 'now',
            done: 0,
            total: 50,
            eta_at: '2026-12-02T15:42:10.000Z',
            latest_at: '2026-12-02T15:58:00.000Z',
          },
          crawler_tests: next,
          render: next,
        }}
      />
    );
    const box = document.createElement('div');
    box.innerHTML = renderToString(page);
    const said = () => [
      box.querySelector('[data-v2-jobs] li')!.textContent,
      [...box.querySelectorAll('span')].find((s) => s.textContent!.includes('2 Dec'))!.textContent,
    ];
    const want = [
      'Crawl: running, 0 of 50 pages, expected between 10:40 EST and 10:50 EST',
      'Wed 2 Dec 2026, 10:31 EST',
    ];
    expect(said()).toEqual(want);
    const mismatch = vi.fn();
    let live: Root;
    act(() => {
      live = hydrateRoot(box, page, { onRecoverableError: mismatch });
    });
    expect(mismatch).not.toHaveBeenCalled();
    expect(said()).toEqual(want);
    act(() => live.unmount());
  });

  it('ticks the clock between events', () => {
    act(() => source().send(crawling.events, crawling.cursor));
    act(() => void vi.advanceTimersByTime(3000));
    expect(counts().time).toBe('0:12');
  });

  it('asks the page again when the check ends, and stops following', () => {
    act(() => source().send(crawling.events, crawling.cursor));
    expect(refresh).not.toHaveBeenCalled();
    act(() =>
      source().send([{ type: 'ended', at_ms: 20_000, status: 'failed' }], {
        ...crawling.cursor,
        at: 20_000,
        ended: true,
      }),
    );
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(source().readyState).toBe(FakeEventSource.CLOSED);
    expect(eyebrow()).toBe('Stopped');
    expect(text()).toContain('The audit of shop.example stopped before it could finish.');
  });

  // Path 1's main exit (Q1's gate on r1: M2 and M5 survived): the finished check's one primary
  // link opens this check's result, the address LiveCrawl builds from its id.
  it('when the check finishes, its primary link opens this check’s result', () => {
    act(() => source().send(crawling.events, crawling.cursor));
    // A check finishes only with every step done: the crawl, then each later step in turn.
    const rest: ProgressEvent[] = [
      { type: 'stage', at_ms: 15_000, phase: 'crawl', state: 'done' },
      ...PHASES.slice(PHASES.indexOf('crawl') + 1).flatMap((phase): ProgressEvent[] => [
        { type: 'stage', at_ms: 15_000, phase, state: 'now' },
        { type: 'stage', at_ms: 15_000, phase, state: 'done' },
      ]),
      { type: 'ended', at_ms: 20_000, status: 'finished' },
    ];
    act(() => source().send(rest, { ...crawling.cursor, at: 20_000, ended: true }));
    expect(host.querySelector('[data-v2-ending]')?.getAttribute('data-v2-ending')).toBe('finished');
    const open = [...host.querySelectorAll('a')].filter((a) => a.textContent === 'Open the result');
    expect(open).toHaveLength(1);
    expect(open[0]!.getAttribute('href')).toBe(`/audit/${CHECK}`);
  });

  // S-513: evidence from the pages already read, while the audit still runs, then the result.
  it('shows a real finding while the check runs, and moves on to the result when it finishes', () => {
    const early = () => host.querySelector('[data-v2-early]')!.textContent;
    expect(early()).toBe('');
    act(() => source().send(crawling.events, crawling.cursor));
    expect(early()).toBe('Found so far The homepage has 4 internal links in its HTML.');
    // As stream.test.ts and serve.test.ts show the server deriving it from a stored batch.
    const title = 'Correct the canonical of https://shop.example/tents';
    const found: Cursor = { ...crawling.cursor, batch: 2, at: 12_000 };
    act(() =>
      source().send(
        [
          {
            type: 'finding',
            at_ms: 12_000,
            fingerprint: '0f1e000000000001',
            title,
            section: 'structure',
            affected_pages: 1,
          },
        ],
        found,
      ),
    );
    expect(early()).toBe(`First fix found ${title}`);
    expect(host.querySelector('[data-v2-ending]')).toBeNull();
    expect(refresh).not.toHaveBeenCalled();

    const done: CheckFacts = {
      status: 'finished',
      steps: null,
      counts: { pages_crawled: 3, links_found: 12 },
      elapsedMs: 20_000,
      waitingSinceMs: null,
      discovered: null,
    };
    const end = checkEvents(found, done);
    act(() => source().send(end.events, end.cursor));
    expect(early()).toBe('');
    expect(host.querySelector('[data-v2-ending]')?.getAttribute('data-v2-ending')).toBe('finished');
    expect(text()).toContain('The result is ready.');
    // The page is read again: the server then draws the result in this screen's place.
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  // CTO 050: the job lines come from the page, not the stream, so a stream that never falls silent
  // left them at what the page said when it opened ("Crawl: waiting" while the crawl ran).
  it('reads the page again for its job lines while the stream is live, and not when it has none', () => {
    const next = { state: 'next' as const, done: 0, total: null, eta_at: null, latest_at: null };
    const jobs = { crawl: next, crawler_tests: next, render: next };
    /** A frame every 5 s, so the stream is never silent for SILENT_MS. */
    const live = (from: number) => {
      for (let i = 1; i <= 4; i++) {
        act(() => void vi.advanceTimersByTime(5000));
        const at = from + 5000 * i;
        act(() =>
          source().send([{ type: 'counts', at_ms: at, pages_crawled: 3 + i, links_found: 12 }], {
            ...crawling.cursor,
            at,
          }),
        );
      }
    };
    act(() => source().send(crawling.events, crawling.cursor));
    live(9000);
    expect(refresh).not.toHaveBeenCalled();
    act(() => root!.render(<LiveCrawl checkId={CHECK} host="shop.example" jobs={jobs} />));
    live(29_000);
    expect(refresh).toHaveBeenCalled();
  });

  it('keeps its state through a dropped connection the browser retries', () => {
    act(() => source().send(crawling.events, crawling.cursor));
    act(() => source().drop());
    expect(FakeEventSource.made).toHaveLength(1);
    expect(counts().pages).toBe('3');
    expect(notices()).toEqual(['The map shows 1 of the 3 pages fetched so far.']);
  });

  // CTO 057.4: a dropped stream reconnects quietly; one line only once it has been out over a minute.
  describe('a connection the browser is retrying by itself', () => {
    it('says nothing for a reconnect that succeeds quickly, as the stream’s own 240 s close does', () => {
      const es = FakeEventSource.made[0]!;
      act(() => es.onopen?.());
      act(() => es.drop());
      act(() => void vi.advanceTimersByTime(5_000 - 1));
      expect(host.textContent).not.toContain(RECONNECTING);
      act(() => es.onopen?.());
      act(() => void vi.advanceTimersByTime(5_000 * 2));
      expect(host.textContent).not.toContain(RECONNECTING);
    });

    it('stays quiet through its first minute down, then says it is reconnecting, and clears when it returns', () => {
      const es = FakeEventSource.made[0]!;
      act(() => es.onopen?.());
      act(() => es.drop());
      act(() => void vi.advanceTimersByTime(RECONNECT_LINE_MS));
      expect(notices()).toEqual([]);
      expect(host.textContent).not.toMatch(/Live updates have stopped|lost its connection/);
      act(() => void vi.advanceTimersByTime(5_000 + 2000));
      expect(notices()).toContain(RECONNECTING);
      act(() => es.onopen?.());
      act(() => void vi.advanceTimersByTime(1000));
      expect(notices()).not.toContain(RECONNECTING);
    });
  });

  it('starts over on a new connection when the server says its counts were too high', () => {
    const first = source();
    act(() => first.onopen?.());
    act(() => first.send(crawling.events, crawling.cursor));
    expect(counts().pages).toBe('3');
    act(() => first.named.get('restart')?.());
    expect(first.readyState).toBe(FakeEventSource.CLOSED);
    expect(FakeEventSource.made).toHaveLength(2);
    // What is drawn stays until the new connection is accepted.
    expect(counts().pages).toBe('3');
    act(() => FakeEventSource.made[1]!.onopen?.());
    expect(counts().pages).toBe('0');
  });

  it('says so when the server refuses the stream, keeps the last counts, and tries again later', () => {
    act(() => source().send(crawling.events, crawling.cursor));
    act(() => source().refuse());
    // CTO 057.4: quiet while it retries; the line only after RECONNECT_LINE_MS out.
    expect(notices()).not.toContain(RECONNECTING);
    expect(counts().pages).toBe('3');
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(FakeEventSource.made).toHaveLength(1);
    act(() => void vi.advanceTimersByTime(retryDelayMs(1)));
    expect(FakeEventSource.made).toHaveLength(2);
    expect([1, 2, 3, 4, 5, 9].map(retryDelayMs)).toEqual([
      5000, 10_000, 20_000, 40_000, 60_000, 60_000,
    ]);
  });

  it('a retry the server refuses again leaves the last counts on the screen', () => {
    act(() => source().send(crawling.events, crawling.cursor));
    act(() => source().refuse());
    act(() => void vi.advanceTimersByTime(retryDelayMs(1)));
    // The retry is under way, and then refused: nothing was sent, so nothing is taken away.
    expect(counts().pages).toBe('3');
    act(() => source().refuse());
    expect(FakeEventSource.made).toHaveLength(2);
    expect(counts().pages).toBe('3');
    expect(text()).not.toContain('Starting');
    expect(notices()).not.toContain(RECONNECTING);
    act(() => void vi.advanceTimersByTime(RECONNECT_LINE_MS + 2000));
    expect(notices()).toContain(RECONNECTING);
  });

  it('starts over when a retry opens, and not when the browser reconnects by itself', () => {
    act(() => source().send(crawling.events, crawling.cursor));
    act(() => source().refuse());
    act(() => void vi.advanceTimersByTime(retryDelayMs(1)));
    // The new connection sent no last event id: once it opens, the server sends the run again.
    act(() => source().onopen?.());
    expect(text()).toContain('Starting');
    expect(counts().pages).toBe('0');
    expect(notices()).toEqual([]);
    act(() => source().send(crawling.events, crawling.cursor));
    expect(notices()).toEqual(['The map shows 1 of the 3 pages fetched so far.']);
    // The browser's own reconnect sends the last id, so what is drawn stays.
    act(() => source().drop());
    act(() => source().onopen?.());
    expect(counts().pages).toBe('3');
    expect(FakeEventSource.made).toHaveLength(2);
  });

  const press = (label: string) =>
    act(() =>
      [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label))!.click(),
    );

  it('Cancel asks first; confirmed, it posts to the cancel route and asks the page again', async () => {
    press('Cancel this audit');
    await settle();
    expect(host.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(
      'Cancel this audit?',
    );
    expect(fetched).toEqual([]);
    press('Yes, cancel');
    await settle();
    expect(fetched).toEqual([{ url: `/api/checks/${CHECK}/cancel`, init: { method: 'POST' } }]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(notices()).toEqual([]);
  });

  it('says when a cancel did not go through', async () => {
    answer = { status: 500 };
    press('Cancel this audit');
    press('Yes, cancel');
    await settle();
    await settle();
    expect(notices()).toEqual(['The audit could not be cancelled. Try again.']);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('the email ask posts the address to the notify route and confirms once it is stored', async () => {
    expect(text()).toContain(LIVE_EMAIL_DOES);
    expect(text()).not.toContain('30 days');
    const input = host.querySelector<HTMLInputElement>('input[name="email"]')!;
    const form = input.closest('form')!;
    const submit = async (value: string) => {
      input.value = value;
      act(() => void form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      await settle();
      await settle();
    };
    answer = { status: 429 };
    await submit('dana@example.com');
    expect(text()).toContain('Too many addresses were sent from here today.');
    expect(text()).not.toContain('address noted');
    answer = { status: 409 };
    await submit('dana@example.com');
    expect(text()).toContain('This audit has already ended.');
    answer = { status: 200 };
    await submit('dana@example.com');
    expect(text()).toContain('address noted');
    expect(fetched.at(-1)).toEqual({
      url: `/api/checks/${CHECK}/notify`,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"email":"dana@example.com"}',
      },
    });
  });

  it('where the day-2 follow-up is sent, the ask says so and the post carries it (issue #529)', async () => {
    expect(text()).not.toContain(LIVE_EMAIL_DOES_FOLLOW_UP);
    act(() => root!.render(<LiveCrawl checkId={CHECK} host="shop.example" followUp />));
    expect(text()).toContain(LIVE_EMAIL_DOES_FOLLOW_UP);
    expect(text()).not.toContain(LIVE_EMAIL_DOES);
    const bodies: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return Response.json({ ok: true });
      }),
    );
    const input = host.querySelector<HTMLInputElement>('input[name="email"]')!;
    input.value = 'dana@example.com';
    await act(async () => {
      input
        .closest('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(bodies).toEqual([{ email: 'dana@example.com', follow_up: true }]);
  });
});

describe('the crawl line under the map and "Pages read" (issue #565)', () => {
  const next = { state: 'next' as const, done: 0, total: null, eta_at: null, latest_at: null };
  const jobs = (state: 'now' | 'done', done: number, total: number) => ({
    crawl: { state, done, total, eta_at: null, latest_at: null },
    crawler_tests: next,
    render: next,
  });
  const line = () => host.querySelector('[data-v2-jobs] li')?.textContent;
  const show = (j: ReturnType<typeof jobs>) =>
    act(() => root!.render(<LiveCrawl checkId={CHECK} host="shop.example" jobs={j} />));
  const counted = (pages: number, at: number) =>
    act(() =>
      source().send([{ type: 'counts', at_ms: at, pages_crawled: pages, links_found: 12 }], {
        ...crawling.cursor,
        pages,
        at,
      }),
    );

  it('move together as the stream counts, with the page not read again', () => {
    show(jobs('now', 1, 2000));
    act(() => source().send(crawling.events, crawling.cursor));
    expect(counts().pages).toBe('3');
    expect(line()).toBe('Crawl: running, 3 of 2,000 pages');
    counted(41, 10_000);
    expect(counts().pages).toBe('41');
    expect(line()).toBe('Crawl: running, 41 of 2,000 pages');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('never says more pages than its total, when the stored total is behind too', () => {
    show(jobs('now', 1, 20));
    act(() => source().send(crawling.events, crawling.cursor));
    counted(41, 10_000);
    expect(line()).toBe('Crawl: running, 41 of 41 pages');
  });

  it('a crawl the row says is done keeps its final count', () => {
    show(jobs('done', 60, 60));
    act(() => source().send(crawling.events, crawling.cursor));
    expect(line()).toBe('Crawl: done, 60 of 60 pages');
  });
});

// Issue #618: on a large audit the step list said "Starting" with over 1,000 pages read, and "Pages
// read" said 0 beside a page just read. The row's counts were drawn without its steps, and a new
// connection dropped both until the server had sent every stored batch again.
describe('the step list and "Pages read" on a large audit (issue #618)', () => {
  const LARGE = 'large.lab.crawlmouse.com';
  type Row = { pages_crawled: number; links_found: number; steps: ReturnType<typeof stepsAt> };
  const page = (stored: Row | null) => <LiveCrawl checkId={CHECK} host={LARGE} stored={stored} />;
  /** Opens the page anew: a check's page reads its row before its stream connects. */
  const open = (stored: Row | null) => {
    act(() => root!.unmount());
    root = createRoot(host);
    act(() => root!.render(page(stored)));
  };
  const row = (pages_crawled: number, phase: (typeof PHASES)[number]): Row => ({
    pages_crawled,
    links_found: pages_crawled * 20,
    steps: stepsAt(phase),
  });
  const list = () =>
    [...host.querySelectorAll('ol[aria-label="Steps"] li')].map((li) => li.textContent);
  const current = () =>
    host.querySelector('ol[aria-label="Steps"] [aria-current="step"] [data-v2-label]')?.textContent;
  const tick = () => host.querySelector('[data-v2-tick]')?.textContent;
  /** One stored batch sent again to a new connection: its pages, with no step and no count. */
  const batch = (n: number): [ProgressEvent[], Cursor] => [
    [
      {
        type: 'page_fetched',
        at_ms: n * 1000,
        url: `https://${LARGE}/p/${n}`,
        identity: 'UA',
        purpose: 'crawl',
        status: 200,
        ms: 80,
        links: 20,
      },
    ],
    { ...START, batch: n, at: n * 1000 },
  ];

  it('follows the row past 1,000 pages before the stream has sent anything', () => {
    open(row(1050, 'crawl'));
    expect(counts().pages).toBe('1,050');
    expect(eyebrow()).toBe('Step 3 of 6 · Every page');
    expect(text()).not.toContain('Starting');
    expect(current()).toBe('Every page');
    expect(list()).toEqual([
      'robots.txt and sitemap (done)',
      'Homepage (done)',
      'Every page (now)',
      'AI crawler tests (next)',
      'Text without JavaScript (next)',
      'Grades (next)',
    ]);
  });

  it('keeps both while a new connection is sent the stored batches again', () => {
    open(row(1050, 'crawl'));
    act(() => source().onopen?.());
    act(() => source().send(...batch(1)));
    expect(tick()).toMatch(/^Just read \/p\/1.* 200 · 80 ms · 20 links$/);
    expect(counts().pages).toBe('1,050');
    expect(eyebrow()).toBe('Step 3 of 6 · Every page');
    // The page is read again before the batches are all in: the row has moved on.
    act(() => root!.render(page(row(1850, 'crawl'))));
    expect(counts().pages).toBe('1,850');
    expect(eyebrow()).toBe('Step 3 of 6 · Every page');
    // The row's own events follow the batches: the stream leads from here.
    const facts: CheckFacts = {
      status: 'running',
      steps: stepsAt('crawl'),
      counts: { pages_crawled: 1900, links_found: 40_000 },
      elapsedMs: 600_000,
      waitingSinceMs: null,
      discovered: null,
    };
    const crawl = checkEvents(batch(1)[1], facts);
    act(() => source().send(crawl.events, crawl.cursor));
    expect(counts().pages).toBe('1,900');
    expect(eyebrow()).toBe('Step 3 of 6 · Every page');
    const tests = checkEvents(crawl.cursor, { ...facts, steps: stepsAt('crawler_tests') });
    act(() => source().send(tests.events, tests.cursor));
    expect(current()).toBe('AI crawler tests');
  });

  it('is at "Starting" with no page read, and then on the row’s step', () => {
    open(null);
    expect(counts().pages).toBe('0');
    expect(eyebrow()).toBe('Starting');
    expect(current()).toBeUndefined();
    act(() => root!.render(page(row(0, 'robots_and_sitemap'))));
    expect(counts().pages).toBe('0');
    expect(eyebrow()).toBe('Step 1 of 6 · robots.txt and sitemap');
  });

  it('drops the row’s counts, and asks for them again, when the server says they were too high', () => {
    open(row(1050, 'crawl'));
    act(() => source().onopen?.());
    act(() => source().named.get('restart')?.());
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => source().onopen?.());
    expect(counts().pages).toBe('0');
    expect(eyebrow()).toBe('Starting');
    act(() => root!.render(page(row(1000, 'crawl'))));
    expect(counts().pages).toBe('1,000');
    expect(eyebrow()).toBe('Step 3 of 6 · Every page');
  });
});

describe('the running page’s header (issue #565)', () => {
  const COOKIE = 'sb-127-auth-token';
  const shown = () =>
    [...host.querySelectorAll('header a')]
      .filter((a) => !a.closest('[aria-hidden="true"]') && !a.closest('[class*="off"]'))
      .map((a) => a.textContent);
  const mountAgain = () => {
    act(() => root!.unmount());
    root = createRoot(host);
    act(() => root!.render(<LiveCrawl checkId={CHECK} host="shop.example" />));
  };
  afterEach(() => {
    document.cookie = `${COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  });

  it('shows Log in to a reader with no session', () => {
    expect(shown()).toContain('Log in');
    expect(shown()).not.toContain('Dashboard');
  });

  it('shows Dashboard, not Log in, to a reader with a session on a check nobody keeps', () => {
    document.cookie = `${COOKIE}=base64-e30; path=/`;
    mountAgain();
    expect(shown()).toContain('Dashboard');
    expect(shown()).not.toContain('Log in');
  });
});

// Note 019: on staging a 23-minute check's page opened its stream once and then heard nothing, so it
// read "6:08 elapsed, 0 pages so far" while the check's row held hundreds. When no frame has come
// for SILENT_MS the page is asked again, and the row's stored count, passed in as `stored`, is drawn.
describe('LiveCrawl when the stream goes silent (note 019)', () => {
  const rerender = (stored: { pages_crawled: number; links_found: number }) =>
    act(() =>
      root!.render(
        <LiveCrawl
          checkId={CHECK}
          host="shop.example"
          stored={{ ...stored, steps: stepsAt('crawl') }}
        />,
      ),
    );

  it('asks the page again after SILENT_MS without a frame, quietly, and says it is reconnecting after a minute', () => {
    act(() => source().send(crawling.events, crawling.cursor));
    expect(refresh).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(SILENT_MS + 1000));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(notices()).not.toContain(RECONNECTING);
    rerender({ pages_crawled: 120, links_found: 900 });
    expect(counts().pages).toBe('120');
    // Asked again while it stays silent, once a SILENT_MS.
    act(() => vi.advanceTimersByTime(SILENT_MS));
    expect(refresh).toHaveBeenCalledTimes(2);
    act(() => vi.advanceTimersByTime(RECONNECT_LINE_MS));
    expect(notices()).toContain(RECONNECTING);
  });

  it('a page whose stream never sent a count shows the stored one within its first minute', () => {
    act(() => vi.advanceTimersByTime(SILENT_MS + 1000));
    expect(refresh).toHaveBeenCalled();
    rerender({ pages_crawled: 50, links_found: 4999 });
    expect(counts().pages).toBe('50');
  });

  it('a stream that keeps sending asks the page nothing and says nothing of a stored count', () => {
    act(() => source().send(crawling.events, crawling.cursor));
    for (let i = 1; i <= 6; i++) {
      act(() => vi.advanceTimersByTime(5000));
      act(() =>
        source().send(
          [{ type: 'counts', at_ms: 9000 + i * 5000, pages_crawled: 3 + i, links_found: 12 }],
          { ...crawling.cursor, pages: 3 + i, at: 9000 + i * 5000, step: 5 + i },
        ),
      );
    }
    expect(refresh).not.toHaveBeenCalled();
    expect(notices()).not.toContain(RECONNECTING);
  });

  // Issue #575: a queued check's stream sends no frame, so the page's own readings move the line.
  it('a big audit in line shows its place, follows it, and is never said to be reconnecting', () => {
    const inLine = (place?: number) =>
      act(() => root!.render(<LiveCrawl checkId={CHECK} host="shop.example" place={place} />));
    inLine(2);
    expect(eyebrow()).toBe('In line');
    expect(text()).toContain('Number 2 in line.');
    act(() => vi.advanceTimersByTime(SILENT_MS + 1000));
    expect(refresh).toHaveBeenCalledTimes(1);
    inLine(1);
    expect(text()).toContain('Number 1 in line.');
    act(() => vi.advanceTimersByTime(RECONNECT_LINE_MS + SILENT_MS));
    expect(notices()).not.toContain(RECONNECTING);
    // Its turn came: the first step the stream sends takes the line's words away.
    act(() => source().send(crawling.events, crawling.cursor));
    expect(eyebrow()).toBe('Step 3 of 6 · Every page');
    expect(text()).not.toContain('in line');
  });

  it('an audit in line still says an address left there gets the day-2 follow-up (#529, #575)', () => {
    act(() => root!.render(<LiveCrawl checkId={CHECK} host="shop.example" place={2} followUp />));
    expect(text()).toContain('Number 2 in line.');
    expect(text()).toContain(LIVE_EMAIL_DOES_FOLLOW_UP);
    act(() => vi.advanceTimersByTime(RECONNECT_LINE_MS + SILENT_MS));
    expect(notices()).not.toContain(RECONNECTING);
  });

  it('a signed-in reader’s audit in line shows its place under the signed-in header (#565, #575)', () => {
    act(() => root!.unmount());
    root = createRoot(host);
    act(() => root!.render(<LiveCrawl checkId={CHECK} host="shop.example" place={2} signedIn />));
    expect(text()).toContain('Number 2 in line. At most four large audits run at once');
    const links = [...host.querySelectorAll('header a')].map((a) => a.textContent);
    expect(links).toContain('Dashboard');
    expect(links).not.toContain('Log in');
  });

  it('never lowers the count: a stored count below the streamed one is not drawn', () => {
    act(() => source().send(crawling.events, crawling.cursor));
    rerender({ pages_crawled: 1, links_found: 1 });
    expect(counts().pages).toBe('3');
  });
});
