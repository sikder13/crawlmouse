/**
 * A check deferred and resumed renders in each of its runs, and each run's outcome is stored at the
 * same path. A continuation is given the earlier runs' outcome (`earlier`): the pages they rendered
 * are kept, only the rest are rendered, and the check's cap counts what the earlier runs used. Staging
 * checks e504a896 and e45760e3 lost every figure when a continuation's render was refused at the day
 * cap and its empty outcome replaced the first run's.
 */
import { describe, expect, it, vi } from 'vitest';
import { fakeClient, memoryDailyBudget, type ReplyFixture } from './fakes.js';
import {
  RESERVE_PER_RENDER_MS,
  renderCheck,
  type RenderCheckInput,
  type RenderOutcome,
} from './run.js';
import type { RenderCandidate } from './sample.js';

const page = (i: number, words = 4): ReplyFixture => ({
  provenance: 'test',
  url: `https://site.example/p${i}`,
  static: { html: `<body><main><p>${'a '.repeat(words)}</p></main></body>`, browser_ms: 1000 },
  rendered: { html: `<body><main><p>${'a '.repeat(8)}</p></main></body>`, browser_ms: 1000 },
});
const candidate = (f: ReplyFixture, template_key: string, pr = 0.1): RenderCandidate => ({
  url: f.url,
  template_key,
  kind: 'content',
  status_code: 200,
  is_html: true,
  pagerank_share: pr,
  fetched_under_our_robots: true,
});

const PAGES = [page(0, 8), page(1, 4), page(2, 2)];
const CANDIDATES = PAGES.map((f, i) => candidate(f, `/t${i}`, 0.5 - i / 10));
const PAGE_RESERVE = 2 * RESERVE_PER_RENDER_MS;

function input(over: Partial<RenderCheckInput> = {}): RenderCheckInput {
  return {
    candidates: CANDIDATES,
    openFixTemplates: [],
    maxRenders: 25,
    previousStates: new Map(),
    client: fakeClient(PAGES),
    admit: async () => {},
    caps: { perCheckMs: 600_000, perDayMs: 3_600_000 },
    daily: memoryDailyBudget(),
    sleep: async () => {},
    ...over,
  };
}

/** The first run, as the earlier outcome a continuation is given. */
const firstRun = () => renderCheck(input());

/** A day that refuses every reservation, counting how often it is asked. */
const refusing = () => {
  const reserve = vi.fn(async () => false);
  return { reserve, settle: vi.fn(async () => {}) };
};

const rendered = (o: RenderOutcome) => o.pages.filter((p) => p.rendered).map((p) => p.url);

describe('a continuation given the earlier runs’ render', () => {
  it('keeps every page they rendered when today’s budget refuses: the staging loss', async () => {
    const earlier = await firstRun();
    expect(rendered(earlier)).toHaveLength(3);
    const day = refusing();
    const client = fakeClient(PAGES);
    const out = await renderCheck(input({ earlier, daily: day, client }));
    expect(out.pages).toEqual(earlier.pages);
    expect(out.estimate).toEqual(earlier.estimate);
    // nothing left to render: today's budget is not asked and nothing is charged again
    expect(day.reserve).not.toHaveBeenCalled();
    expect(client.calls).toEqual([]);
    expect(out.browser_ms).toBe(earlier.browser_ms);
    expect(out.resumed).toEqual({ kept: 3, dropped: 0 });
  });

  it('renders only the pages they did not, reserving for those alone', async () => {
    // the first run rendered one page before the step's deadline
    const one = await renderCheck(input({ candidates: [CANDIDATES[0]!] }));
    const earlier: RenderOutcome = {
      ...one,
      pages: [
        ...one.pages,
        ...CANDIDATES.slice(1).map((c) => ({
          url: c.url,
          template_key: c.template_key,
          picked_for: 'template' as const,
          rendered: false as const,
          reason: 'out_of_time' as const,
        })),
      ],
    };
    const reserve = vi.fn(async (_ms: number, _limit: number) => true);
    const client = fakeClient(PAGES);
    const out = await renderCheck(
      input({ earlier, client, daily: { reserve, settle: async () => {} } }),
    );
    expect(rendered(out).sort()).toEqual(PAGES.map((p) => p.url).sort());
    expect(reserve.mock.calls).toEqual([[2 * PAGE_RESERVE, 3_600_000]]);
    expect(client.calls.map((c) => c.url)).not.toContain(PAGES[0]!.url);
    // what the check used in all its runs: the first page's two renders, then the other two pages'
    expect(out.browser_ms).toBe(earlier.browser_ms + 4 * 1000);
    expect(out.resumed).toEqual({ kept: 1, dropped: 0 });
  });

  it('counts the earlier runs’ browser time against the check’s cap', async () => {
    const one = await renderCheck(input({ candidates: [CANDIDATES[0]!] }));
    // the earlier run used all but less than one page's reservation of the cap
    const earlier: RenderOutcome = { ...one, browser_ms: 600_000 - PAGE_RESERVE + 1 };
    const day = refusing();
    const out = await renderCheck(input({ earlier, daily: day }));
    expect(rendered(out)).toEqual([PAGES[0]!.url]);
    expect(out.pages.filter((p) => !p.rendered).map((p) => !p.rendered && p.reason)).toEqual([
      'check_cap',
      'check_cap',
    ]);
    expect(day.reserve).not.toHaveBeenCalled();
    expect(out.browser_ms).toBe(earlier.browser_ms);
  });

  it('keeps a rendered page the new sample does not pick while it is still graded, and drops one that is not', async () => {
    const earlier = await firstRun();
    // the continuation's sample takes one page; p1 is still graded, p2 no longer is
    const candidates = [CANDIDATES[0]!, { ...CANDIDATES[1]!, status_code: 404 }, CANDIDATES[2]!];
    const out = await renderCheck(
      input({ earlier, candidates: candidates.slice(0, 1).concat(candidates[2]!), maxRenders: 1 }),
    );
    expect(rendered(out).sort()).toEqual([PAGES[0]!.url, PAGES[2]!.url].sort());
    expect(out.resumed).toEqual({ kept: 2, dropped: 1 });
    // the kept page's share is in the estimate
    expect(out.estimate.label).toMatch(/^estimated from 2 measured pages/);
  });

  it('records an earlier outcome it could not read, and renders as a first run would', async () => {
    const day = refusing();
    const out = await renderCheck(input({ earlier: 'unreadable', daily: day }));
    expect(out.resumed).toEqual({ kept: 0, dropped: 0, earlier_unreadable: true });
    expect(day.reserve).toHaveBeenCalledTimes(1);
    expect(rendered(out)).toEqual([]);
  });

  it('a first run carries no `resumed`', async () => {
    expect(await firstRun()).not.toHaveProperty('resumed');
  });
});
