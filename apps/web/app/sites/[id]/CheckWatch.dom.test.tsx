// @vitest-environment jsdom
/**
 * Issue #582: while a check of the site is under way the page asks the status address where it is,
 * at most once every CHECK_POLL_MS, says so in its head, and loads itself once when the check ends.
 * Here `fetch` stands in for the status address and `refresh` for the page load. The heads are the
 * site page's own, drawn from the views the server builds; what the head says after an answer is
 * held to what the server would have built from the same record. Which checks the real page watches
 * is page.test.tsx's, and the status address's own answers are its route test's.
 */
import type { Check } from '@crawlmouse/types/v2';
import { act, startTransition, use, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REDRAW_MS } from '@/lib/use-refresh';
import { FirstCheckHead, SiteHead } from '@/components/v2/screens/site/SiteHeads';
import { fixture } from '@/lib/v2/fixtures';
import { dayDateTime } from '@/lib/v2/format';
import type { CheckStanding } from '@/lib/v2/view/first-check';
import { sitePage, type SitePageView } from '@/lib/v2/view/site';
import { CHECK_LOADS, CHECK_POLL_MS, CheckWatch } from './CheckWatch';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const bad = fixture('bad-site');
const checksOf = (site: string) =>
  bad.checks
    .filter((c) => c.site_id === site)
    .sort((a, b) => Date.parse(a.queued_at) - Date.parse(b.queued_at));

/** A site and the check these tests put under way: a first check, and one after a result. */
const FIRST = {
  site: '50000000-0000-4000-8000-000000000002',
  check: checksOf('50000000-0000-4000-8000-000000000002')[0]!,
};
const AGAIN = {
  site: '50000000-0000-4000-8000-000000000001',
  check: checksOf('50000000-0000-4000-8000-000000000001').find((c) => c.trigger === 'fix_recheck')!,
};
type World = typeof FIRST;

const steps = (crawl: 'now' | 'done') => [
  { phase: 'robots_and_sitemap' as const, state: 'done' as const },
  { phase: 'crawl' as const, state: crawl },
  { phase: 'grading' as const, state: crawl === 'done' ? ('now' as const) : ('next' as const) },
];
const RESUMES_MS = 60 * 60_000;

/** The check's own record in a state, as its row holds it. */
function standing(
  { check }: World,
  status: 'queued' | 'running' | 'deferred',
  pages = 0,
  crawl: 'now' | 'done' = 'now',
): CheckStanding {
  return {
    id: check.id,
    status,
    queued_at: check.queued_at,
    started_at: status === 'running' ? check.queued_at : null,
    finished_at: null,
    deferred_until:
      status === 'deferred'
        ? new Date(Date.parse(check.queued_at) + RESUMES_MS).toISOString()
        : null,
    progress: status === 'running' ? { steps: steps(crawl), pages_crawled: pages } : null,
  };
}

/** The page's view as the server builds it at `now` from a check in this state. */
function built(w: World, now: string, c: CheckStanding): SitePageView {
  const row = { ...w.check, ...c, coverage: null, technical_seo: null, ai_readability: null };
  const checks = bad.checks.map((x) => (x.id === w.check.id ? (row as Check) : x));
  return sitePage({ ...bad, checks }, { accountId: ACCOUNT, now }, w.site);
}
const head = (page: SitePageView): ReactNode =>
  page.kind === 'site' ? (
    <SiteHead header={page.site.header} />
  ) : (
    <FirstCheckHead data={page.first} />
  );
const textOf = (html: string) => {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el.textContent;
};

let root: Root;
let host: HTMLElement;
let visibility: DocumentVisibilityState;
/** What the status address answers now: a check, none, or a failure. */
let status: CheckStanding | null | 'error' | 'refused' | 'page' | 'hangs';
const asked: { url: string; at: number }[] = [];

const iso = () => new Date(Date.now()).toISOString();
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(FIRST.check.queued_at) + 5_000 });
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  router.refresh.mockReset();
  asked.length = 0;
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    asked.push({ url, at: Date.now() });
    if (status === 'hangs')
      return new Promise((_, reject) =>
        init.signal!.addEventListener('abort', () => reject(new Error('aborted'))),
      );
    if (status === 'error') return Promise.reject(new TypeError('Failed to fetch'));
    if (status === 'refused') return Promise.resolve(json({ code: 'not_found' }, 404));
    if (status === 'page') return Promise.resolve(new Response('<html></html>'));
    return Promise.resolve(json({ now: iso(), check: status }));
  });
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Draws the page as the server builds it now, from the check in this state (null: ended). */
const draw = (w: World, c: CheckStanding | null) =>
  act(() =>
    root.render(
      <CheckWatch siteId={w.site} check={c && { id: c.id, until: c.deferred_until }} readAt={iso()}>
        {c ? head(built(w, iso(), c)) : <p>Technical SEO B 79</p>}
      </CheckWatch>,
    ),
  );
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const show = (v: DocumentVisibilityState) => {
  visibility = v;
  return act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
  });
};

describe('CheckWatch, asking', () => {
  it('asks the one status address once every CHECK_POLL_MS, and does not load the page', async () => {
    status = standing(FIRST, 'running', 3);
    await draw(FIRST, standing(FIRST, 'running'));
    await pass(CHECK_POLL_MS - 1);
    expect(asked).toEqual([]);
    await pass(1);
    expect(asked).toHaveLength(1);
    await pass(CHECK_POLL_MS * 5);
    expect(asked).toHaveLength(6);
    expect(new Set(asked.map((a) => a.url))).toEqual(new Set([`/api/sites/${FIRST.site}/status`]));
    const gaps = asked.slice(1).map((a, i) => a.at - asked[i]!.at);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(CHECK_POLL_MS);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('when the check ends: loads the page once, which shows the result, and asks no more', async () => {
    router.refresh.mockImplementation(() => void draw(FIRST, null));
    status = standing(FIRST, 'running', 3);
    await draw(FIRST, standing(FIRST, 'running'));
    await pass(CHECK_POLL_MS);
    status = null;
    await pass(CHECK_POLL_MS);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe('Technical SEO B 79');
    await pass(CHECK_POLL_MS * 10);
    expect(asked).toHaveLength(2);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('the page load that does not come: asks no more, and loads CHECK_LOADS times at an interval', async () => {
    status = null;
    await draw(FIRST, standing(FIRST, 'running'));
    await pass(CHECK_POLL_MS * 2 - 1);
    await show('hidden');
    await show('visible');
    expect(router.refresh).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(router.refresh).toHaveBeenCalledTimes(2);
    await pass(CHECK_POLL_MS * 10);
    expect(asked).toHaveLength(1);
    expect(router.refresh).toHaveBeenCalledTimes(CHECK_LOADS);
  });

  it('a page that has come without React being told is drawn, from one load', async () => {
    type Page = Promise<ReactNode> & { status?: string; value?: ReactNode };
    const page = (c: CheckStanding | null): Page => {
      const value = (
        <CheckWatch siteId={FIRST.site} check={c && { id: c.id, until: null }} readAt={iso()}>
          {c ? 'check running' : 'Technical SEO B 79'}
        </CheckWatch>
      );
      return Object.assign(Promise.resolve(value), { status: 'fulfilled', value });
    };
    const next: Page = Object.assign(new Promise<ReactNode>(() => {}), { status: 'pending' });
    const first = page(standing(FIRST, 'running'));
    function Route() {
      const [shown, setShown] = useState(first);
      router.refresh.mockImplementation(() => startTransition(() => setShown(next)));
      return use(shown as Promise<ReactNode>);
    }
    status = null;
    await act(() => root.render(<Route />));
    await pass(CHECK_POLL_MS);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    Object.assign(next, page(null));
    expect(host.textContent).toBe('check running');
    await pass(REDRAW_MS);
    expect(host.textContent).toBe('Technical SEO B 79');
    await pass(CHECK_POLL_MS * 10);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('another check in its place has ended this one: loads once, then watches that check', async () => {
    const other = { ...standing(FIRST, 'queued'), id: 'c0000000-0000-4000-8000-0000000000aa' };
    status = other;
    router.refresh.mockImplementation(() => void draw(FIRST, other));
    await draw(FIRST, standing(FIRST, 'running'));
    // One interval at a time: React draws the page the load brought when each `act` ends.
    for (let i = 0; i < 4; i++) await pass(CHECK_POLL_MS);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(asked.map((a) => a.at - asked[0]!.at)).toEqual(
      [0, 1, 2, 3].map((n) => n * CHECK_POLL_MS),
    );
  });

  it('nothing under way: asks nothing', async () => {
    status = null;
    await draw(FIRST, null);
    await pass(CHECK_POLL_MS * 5);
    expect([asked.length, router.refresh.mock.calls.length]).toEqual([0, 0]);
  });

  it.each(['error', 'refused', 'page', 'hangs'] as const)(
    'a question that fails (%s) is asked again at an interval, and does not load the page',
    async (failure) => {
      status = failure;
      await draw(FIRST, standing(FIRST, 'running', 3));
      const before = host.textContent;
      await pass(CHECK_POLL_MS * 4);
      expect(asked.length).toBeGreaterThanOrEqual(3);
      const gaps = asked.slice(1).map((a, i) => a.at - asked[i]!.at);
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(CHECK_POLL_MS);
      expect(host.textContent).toBe(before);
      expect(router.refresh).not.toHaveBeenCalled();
      status = standing(FIRST, 'running', 77);
      await pass(CHECK_POLL_MS * 2);
      expect(host.textContent).toContain('77 pages read so far');
    },
  );

  it('a hidden tab asks nothing, and asks once when it is shown again', async () => {
    status = standing(FIRST, 'running', 3);
    await draw(FIRST, standing(FIRST, 'running'));
    await show('hidden');
    await pass(CHECK_POLL_MS * 5);
    expect(asked).toEqual([]);
    await show('visible');
    expect(asked).toHaveLength(1);
    // Hidden and shown again inside the interval: not asked sooner than it.
    await show('hidden');
    await show('visible');
    expect(asked).toHaveLength(1);
    await pass(CHECK_POLL_MS);
    expect(asked).toHaveLength(2);
  });

  it('a deferred check: asks nothing before it resumes, when the page says so and when an answer does', async () => {
    const wait = standing(FIRST, 'deferred');
    const left = () => Date.parse(wait.deferred_until!) - Date.now();
    status = wait;
    await draw(FIRST, wait);
    await pass(left() - 1);
    await show('hidden');
    await show('visible');
    expect(asked).toEqual([]);
    await pass(1);
    expect(asked).toHaveLength(1);

    const later = new Date(Date.now() + RESUMES_MS).toISOString();
    status = { ...wait, deferred_until: later };
    await pass(CHECK_POLL_MS);
    expect(asked).toHaveLength(2);
    await pass(RESUMES_MS - CHECK_POLL_MS - 1);
    expect(asked).toHaveLength(2);
    await pass(1);
    expect(asked).toHaveLength(3);
  });
});

describe('CheckWatch, what the head says after an answer', () => {
  const states = (w: World): [string, CheckStanding][] => [
    ['queued', standing(w, 'queued')],
    ['running, 1 page', standing(w, 'running', 1)],
    ['running, 1,240 pages', standing(w, 'running', 1240)],
    ['running, grading', standing(w, 'running', 2000, 'done')],
    ['deferred', standing(w, 'deferred')],
  ];

  it.each([
    ['a first check', FIRST],
    ['a site with a result', AGAIN],
  ])('%s: the same as the server builds from the same record', async (_name, w) => {
    vi.setSystemTime(Date.parse(w.check.queued_at) + 5_000);
    await draw(w, standing(w, 'queued'));
    for (const [name, record] of states(w)) {
      status = record;
      await pass(CHECK_POLL_MS);
      const server = renderToStaticMarkup(head(built(w, iso(), record)));
      expect(host.textContent, name).toBe(textOf(server));
    }
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('a first check: its state, the pages read and where each step is', async () => {
    status = standing(FIRST, 'running', 1240);
    await draw(FIRST, standing(FIRST, 'queued'));
    expect(host.textContent).toContain('First check queued');
    expect(host.textContent).toContain('waiting its turn');
    await pass(CHECK_POLL_MS);
    expect(host.textContent).toContain('First check running · 1,240 pages read so far');
    const rows = [...host.querySelectorAll('dl > div')].map((r) => [
      r.querySelector('dt')!.textContent,
      r.querySelector('dd')!.textContent,
    ]);
    expect(rows.slice(1)).toEqual([
      ['Read robots.txt and the sitemap', 'done'],
      ['Crawling pages and mapping links', '1,240 so far'],
      ['Grading', 'next'],
    ]);
  });

  it('a site with a result: "Re-checking" while it is queued or runs, and until when it is postponed', async () => {
    vi.setSystemTime(Date.parse(AGAIN.check.queued_at) + 5_000);
    await draw(AGAIN, standing(AGAIN, 'queued'));
    const title = host.querySelector('h1')!.textContent;
    expect(title).toMatch(/^Re-checking /);
    for (const [name, record] of states(AGAIN)) {
      status = record;
      await pass(CHECK_POLL_MS);
      const until = dayDateTime(
        new Date(Date.parse(AGAIN.check.queued_at) + RESUMES_MS).toISOString(),
        'America/Indiana/Indianapolis',
      );
      if (record.status === 'deferred')
        expect(host.querySelector('h1')!.textContent).toBe(
          `The re-check of example-outfitter.com after Fix 2 was marked done is postponed until ${until}.`,
        );
      else expect(host.querySelector('h1')!.textContent, name).toBe(title);
      expect(host.textContent, name).toContain(
        record.status === 'deferred' ? `check postponed until ${until}` : `check ${record.status}`,
      );
    }
  });

  it('a page built after the answer is shown as built', async () => {
    status = standing(FIRST, 'running', 3);
    await draw(FIRST, standing(FIRST, 'queued'));
    await pass(CHECK_POLL_MS);
    expect(host.textContent).toContain('3 pages read so far');
    await pass(1_000);
    await draw(FIRST, standing(FIRST, 'running', 9));
    expect(host.textContent).toContain('9 pages read so far');
  });
});
