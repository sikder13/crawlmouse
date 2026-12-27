import { describe, expect, it } from 'vitest';
import {
  FULL_RENDER_CHUNK_PAGES,
  FULL_RENDER_MAX_BROWSER_MS,
  FULL_RENDER_MAX_PAGES,
  FULL_RENDER_PAGE_RESERVE_MS,
  fullRenderPlan,
  failedFullRenderSummary,
  fullRenderSummary,
  mergeFullRender,
} from './full.js';
import { OPEN_FIX_MAX_RENDERS, selectGroupRenders } from './group-sample.js';
import { RESERVE_PER_RENDER_MS, type RenderedPage, type RenderOutcome } from './run.js';
import type { RenderCandidate } from './sample.js';
import type { WithoutJs } from './page.js';

const page = (url: string, template_key: string, pr: number, over: Partial<RenderCandidate> = {}) =>
  ({
    url: `https://site.example${url}`,
    template_key,
    kind: 'content',
    status_code: 200,
    is_html: true,
    pagerank_share: pr,
    fetched_under_our_robots: true,
    ...over,
  }) satisfies RenderCandidate;

/** `n` blog posts in one group, `m` docs pages in another, and the home page. */
function site(n: number, m: number) {
  const pages = [
    page('/', '/', 0.5),
    ...Array.from({ length: n }, (_, i) => page(`/blog/p-${i}`, '/blog/{slug}', 0.1 / (i + 1))),
    ...Array.from({ length: m }, (_, i) => page(`/docs/d-${i}`, '/docs/{slug}', 0.05 / (i + 1))),
  ];
  const groups = new Map(pages.map((p) => [p.url, p.template_key]));
  return { pages, groups };
}

const withoutJs = (share: number) => ({ text_share: share }) as unknown as WithoutJs;
const rendered = (url: string, share: number, picked_for = 'template'): RenderedPage =>
  ({
    url,
    template_key: 't',
    picked_for,
    rendered: true,
    without_js: withoutJs(share),
  }) as RenderedPage;
const outcome = (pages: RenderedPage[], browser_ms = 0): RenderOutcome => ({
  pages,
  browser_ms,
  estimate: {} as RenderOutcome['estimate'],
  settle_failed: false,
});

describe('a full render’s bounds (row 17, CTO note 064)', () => {
  it('is 500 pages, 3,200 browser-seconds (500 × 6.4 s), in chunks of 25', () => {
    expect(FULL_RENDER_MAX_PAGES).toBe(500);
    expect(FULL_RENDER_MAX_BROWSER_MS).toBe(500 * 6_400);
    expect(FULL_RENDER_MAX_BROWSER_MS).toBe(3_200_000);
    expect(FULL_RENDER_CHUNK_PAGES).toBe(25);
    expect(FULL_RENDER_PAGE_RESERVE_MS).toBe(2 * RESERVE_PER_RENDER_MS);
  });
});

describe('fullRenderPlan', () => {
  it('is PR A’s group pick at 500 pages, less the pages the sample holds', () => {
    const { pages, groups } = site(40, 30);
    const sampled = selectGroupRenders(pages, groups, [], 25);
    const plan = fullRenderPlan(pages, groups, [], outcome(sampled.map((p) => rendered(p.url, 1))));
    const all = selectGroupRenders(pages, groups, [], 500);
    // The sample is the pick's first 25, so the plan is the rest of the pick, in its order.
    expect(all.slice(0, 25)).toEqual(sampled);
    expect(plan).toEqual(all.slice(25));
    expect(plan).toHaveLength(71 - 25);
  });

  it('renders every graded page of a site up to 500, and no more', () => {
    const { pages, groups } = site(400, 300);
    const sampled = selectGroupRenders(pages, groups, [], 25);
    const plan = fullRenderPlan(pages, groups, [], outcome(sampled.map((p) => rendered(p.url, 1))));
    expect(sampled.length + plan.length).toBe(500);
    expect(new Set([...sampled, ...plan].map((p) => p.url)).size).toBe(500);
  });

  it('keeps the total at 500 when the sample holds a page the 500-pick does not', () => {
    const { pages, groups } = site(400, 300);
    // A sampled page outside the pick (an empty-root page, say) takes one of the 500.
    const extra = 'https://site.example/landing';
    const sampled = [
      ...selectGroupRenders(pages, groups, [], 25).map((p) => rendered(p.url, 1)),
      rendered(extra, 0, 'empty_root'),
    ];
    const plan = fullRenderPlan(pages, groups, [], outcome(sampled));
    expect(plan.some((p) => p.url === extra)).toBe(false);
    expect(sampled.length + plan.length).toBe(500);
  });

  it('after a sample picked in the fair-rules order, renders no page twice and 500 in all', () => {
    const { pages, groups } = site(400, 300);
    const openFixes = ['/docs/{slug}'];
    const picks = selectGroupRenders(pages, groups, openFixes, 25, OPEN_FIX_MAX_RENDERS);
    // the order is not the plan's own, so the sample is not the plan's first 25
    expect(selectGroupRenders(pages, groups, openFixes, 500).slice(0, 25)).not.toEqual(picks);
    // a replacement from far down the group, past the 500-pick
    const replacement = 'https://site.example/blog/p-399';
    const sampled = [
      ...picks.map((p) => rendered(p.url, 1)),
      rendered(replacement, 1, 'replacement'),
    ];
    const plan = fullRenderPlan(pages, groups, openFixes, outcome(sampled));
    expect(sampled.length + plan.length).toBe(500);
    expect(new Set([...sampled, ...plan].map((p) => p.url)).size).toBe(500);
  });

  it('leaves out a page it may not render', () => {
    const { pages, groups } = site(5, 0);
    const blocked = page('/private', '/private', 0.01, { fetched_under_our_robots: false });
    const plan = fullRenderPlan([...pages, blocked], groups, [], outcome([]));
    expect(plan.map((p) => p.url)).not.toContain(blocked.url);
    expect(plan).toHaveLength(6);
  });
});

describe('mergeFullRender', () => {
  const { pages, groups } = site(3, 2);
  const [home, b0, b1, b2, d0, d1] = pages.map((p) => p.url);
  const plan = [b1, b2, d0, d1].map((url) => ({
    url: url!,
    template_key: 't',
    picked_for: 'group_round' as const,
  }));

  it('holds the sample, then each chunk’s pages under the plan’s reason, then the pages not reached', () => {
    const sampled = outcome([rendered(home!, 1), rendered(b0!, 0.5)], 100);
    const chunk = outcome([rendered(b1!, 0.4, 'template'), rendered(d0!, 0.2, 'large_group')], 250);
    const merged = mergeFullRender(sampled, chunk, plan, pages, groups, 'check_cap');
    expect(merged.pages.map((p) => [p.url, p.picked_for, p.rendered])).toEqual([
      [home, 'template', true],
      [b0, 'template', true],
      [b1, 'group_round', true],
      [d0, 'group_round', true],
      [b2, 'group_round', false],
      [d1, 'group_round', false],
    ]);
    expect(merged.pages.filter((p) => !p.rendered).map((p) => 'reason' in p && p.reason)).toEqual([
      'check_cap',
      'check_cap',
    ]);
    expect(merged.browser_ms).toBe(350);
    expect(merged.full).toBe(true);
  });

  it('estimates the site over the Readable groups, from every page rendered', () => {
    const sampled = outcome([rendered(home!, 1)]);
    const chunk = outcome([rendered(b1!, 0.4), rendered(d0!, 0.2)]);
    const merged = mergeFullRender(sampled, chunk, plan, pages, groups, 'out_of_time');
    expect(merged.estimate.measured_pages).toBe(3);
    expect(merged.estimate.templates_measured).toBe(3);
    expect(merged.estimate.templates_total).toBe(3);
  });

  it('takes a page once, the sample’s first', () => {
    const sampled = outcome([rendered(b1!, 0.9)]);
    const chunk = outcome([rendered(b1!, 0.1)]);
    const merged = mergeFullRender(sampled, chunk, plan, pages, groups, 'check_cap');
    expect(merged.pages.filter((p) => p.url === b1)).toHaveLength(1);
    expect(merged.estimate.site_text_share).not.toBeNull();
  });
});

describe('fullRenderSummary (CTO note 103)', () => {
  const plan = ['/a', '/b', '/c', '/d', '/e'].map((url) => ({
    url,
    template_key: 't',
    picked_for: 'group_round' as const,
  }));
  const failed = (url: string, reason: string): RenderedPage =>
    ({ url, template_key: 't', picked_for: 'template', rendered: false, reason }) as RenderedPage;

  it('counts the plan: rendered, and each reason a page was not, most first, unreached as given', () => {
    const done = outcome([
      rendered('/a', 0.5),
      failed('/b', 'measure_failed'),
      failed('/c', 'measure_failed'),
      failed('/d', 'challenged'),
    ]);
    expect(fullRenderSummary(plan, done, 'out_of_time')).toEqual({
      planned: 5,
      rendered: 1,
      not_rendered: [
        { reason: 'measure_failed', pages: 2 },
        { reason: 'challenged', pages: 1 },
        { reason: 'out_of_time', pages: 1 },
      ],
    });
  });

  it('nothing rendered: every planned page is in a reason (nahltech, 7 Dec)', () => {
    const done = outcome(plan.map((p) => failed(p.url, 'measure_failed')));
    const s = fullRenderSummary(plan, done, 'check_cap');
    expect(s.rendered).toBe(0);
    expect(s.not_rendered).toEqual([{ reason: 'measure_failed', pages: 5 }]);
  });

  it('an empty plan: the sample already held every page (healthy.lab, 7 Dec)', () => {
    expect(fullRenderSummary([], outcome([]), 'check_cap')).toEqual({
      planned: 0,
      rendered: 0,
      not_rendered: [],
    });
  });

  it('reads only planned pages: a chunk page outside the plan is not counted', () => {
    const done = outcome([rendered('/a', 0.5), rendered('/zzz', 0.5)]);
    const s = fullRenderSummary(plan.slice(0, 1), done, 'check_cap');
    expect(s).toEqual({ planned: 1, rendered: 1, not_rendered: [] });
  });

  it('rendered plus the reasons is the plan, for any outcome (property)', () => {
    const reasons = ['measure_failed', 'challenged', 'nothing_rendered', 'timed_out'] as const;
    for (let seed = 0; seed < 200; seed += 1) {
      const pages = plan.flatMap((p, i) => {
        const pick = (seed * 7 + i * 3) % 6;
        if (pick === 5) return [];
        return [pick === 4 ? rendered(p.url, 0.3) : failed(p.url, reasons[pick]!)];
      });
      const s = fullRenderSummary(plan, outcome(pages), 'out_of_time');
      expect(s.rendered + s.not_rendered.reduce((n, r) => n + r.pages, 0)).toBe(s.planned);
      expect(s.rendered).toBe(pages.filter((p) => p.rendered).length);
      expect(s.not_rendered.every((r) => r.pages > 0)).toBe(true);
    }
  });
});

describe('failedFullRenderSummary (CTO note 116)', () => {
  const page = (url: string) => ({ url });

  it('counts every planned page, once, as stopped on an error, none rendered, and marks it failed', () => {
    const plan = [page('https://x.test/a'), page('https://x.test/b'), page('https://x.test/a')];
    expect(failedFullRenderSummary(plan)).toEqual({
      planned: 2,
      rendered: 0,
      not_rendered: [{ reason: 'phase_threw', pages: 2 }],
      failed: true,
    });
  });

  it('a function that failed before it stored a plan: 0 planned, still marked failed', () => {
    expect(failedFullRenderSummary(null)).toEqual({
      planned: 0,
      rendered: 0,
      not_rendered: [],
      failed: true,
    });
  });
});
