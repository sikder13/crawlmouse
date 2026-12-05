import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { selectGroupRenders } from './group-sample.js';
import type { RenderCandidate } from './sample.js';

const page = (
  url: string,
  template_key: string,
  pr: number | null,
  over: Partial<RenderCandidate> = {},
) =>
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

// Three groups: /{page} (6 top-level pages, each its own template), /blog/{slug} (3), / (1).
const pages = [
  page('/', '/', 0.3),
  ...['a', 'b', 'c', 'd', 'e', 'f'].map((s, i) => page(`/${s}`, `/${s}`, 0.01 * (i + 1))),
  page('/blog/x-1', '/blog/{slug}', 0.1),
  page('/blog/y-1', '/blog/{slug}', 0.2),
  page('/blog/z-1', '/blog/{slug}', 0.005),
];
const groups = new Map(
  pages.map((p) => [
    p.url,
    p.template_key.startsWith('/blog') || p.template_key === '/' ? p.template_key : '/{page}',
  ]),
);
const short = (xs: { url: string; picked_for: string }[]) =>
  xs.map((p) => [p.url.slice(20) || '/', p.picked_for]);

describe('the group-aware render pick (readable-design.md §2.2)', () => {
  // Of the 10 pages, /{page} holds 6 and /blog/{slug} 3: both are large groups (20 % or more).
  it('first renders min(2, size) pages of each large group, largest first, then one of each other group', () => {
    expect(short(selectGroupRenders(pages, groups, [], 5))).toEqual([
      ['/f', 'large_group'],
      ['/e', 'large_group'],
      ['/blog/y-1', 'large_group'],
      ['/blog/x-1', 'large_group'],
      ['/', 'template'],
    ]);
  });

  it('then goes round the groups by size until the cap or the pages run out, each URL once', () => {
    // Large groups: /f, /e, /blog/y-1, /blog/x-1; round 1: /; round 2 gives nothing new (each group
    // holds 2 or has no page left); round 3: /d, /blog/z-1; then /{page} alone: /c, /b, /a.
    expect(short(selectGroupRenders(pages, groups, [], 25))).toEqual([
      ['/f', 'large_group'],
      ['/e', 'large_group'],
      ['/blog/y-1', 'large_group'],
      ['/blog/x-1', 'large_group'],
      ['/', 'template'],
      ['/d', 'group_round'],
      ['/blog/z-1', 'group_round'],
      ['/c', 'group_round'],
      ['/b', 'group_round'],
      ['/a', 'group_round'],
    ]);
  });

  it('gives a large group its second render when there are more groups than renders (the mdn, python, wix shape)', () => {
    // 30 one-page groups and one group of 10 pages (25 % of 40): round 1 alone would spend the 25
    // renders before the large group got a second.
    const singles = Array.from({ length: 30 }, (_, i) => page(`/s${i}`, `/s${i}`, 0.5));
    const big = Array.from({ length: 10 }, (_, i) => page(`/big/p-${i}`, '/big/{slug}', 0.01 * i));
    const g = new Map([...singles, ...big].map((p) => [p.url, p.template_key]));
    const picked = selectGroupRenders([...singles, ...big], g, [], 25);
    expect(picked).toHaveLength(25);
    expect(short(picked.slice(0, 2))).toEqual([
      ['/big/p-9', 'large_group'],
      ['/big/p-8', 'large_group'],
    ]);
    expect(picked.filter((p) => p.template_key === '/big/{slug}')).toHaveLength(2);
    expect(picked.slice(2).every((p) => p.picked_for === 'template')).toBe(true);
  });

  it('asks a large group for no more renders than it has pages', () => {
    // n = 4: /a/{slug} holds 3 (75 %), /b holds 1 (25 %): 2 of /a, then /b's one page.
    const ps = [
      page('/a/x-1', '/a/{slug}', 0.3),
      page('/a/x-2', '/a/{slug}', 0.2),
      page('/a/x-3', '/a/{slug}', 0.1),
      page('/b', '/b', 0.05),
    ];
    const g = new Map(ps.map((p) => [p.url, p.template_key]));
    expect(short(selectGroupRenders(ps, g, [], 3))).toEqual([
      ['/a/x-1', 'large_group'],
      ['/a/x-2', 'large_group'],
      ['/b', 'large_group'],
    ]);
  });

  it('renders the open-fix templates first, and counts them towards their group', () => {
    // /blog/{slug} already holds 2 from the open fix; /{page} then takes its 2.
    expect(short(selectGroupRenders(pages, groups, ['/blog/{slug}'], 4))).toEqual([
      ['/blog/y-1', 'open_fix'],
      ['/blog/x-1', 'open_fix'],
      ['/f', 'large_group'],
      ['/e', 'large_group'],
    ]);
  });

  it('counts a group covered when an open-fix template inside it was rendered', () => {
    // /a is one template of the /{page} group: it counts as that group's first render, so the group
    // takes one more (/f), then /blog/{slug} its two.
    expect(short(selectGroupRenders(pages, groups, ['/a'], 4))).toEqual([
      ['/a', 'open_fix'],
      ['/f', 'large_group'],
      ['/blog/y-1', 'large_group'],
      ['/blog/x-1', 'large_group'],
    ]);
  });

  it('stops at the cap, and never picks a page that may not be rendered', () => {
    const barred = pages.map((p) =>
      p.url.endsWith('/f') ? { ...p, fetched_under_our_robots: false } : p,
    );
    expect(short(selectGroupRenders(barred, groups, [], 3))).toEqual([
      ['/e', 'large_group'],
      ['/d', 'large_group'],
      ['/blog/y-1', 'large_group'],
    ]);
    expect(selectGroupRenders(pages, groups, [], 0)).toEqual([]);
    expect(() => selectGroupRenders(pages, groups, [], -1)).toThrow(RangeError);
  });

  it('gives each large group min(2, size) renders when the cap allows, and keeps the other groups level (property)', () => {
    const cand = fc.record({
      path: fc.constantFrom('/', '/a', '/b', '/c', '/d', '/e', '/f', '/g', '/h', '/i'),
      group: fc.constantFrom('/g1', '/g2', '/g3', '/g4', '/g5', '/g6'),
      pr: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: null }),
    });
    fc.assert(
      fc.property(fc.array(cand, { maxLength: 20 }), fc.nat({ max: 12 }), (cs, max) => {
        const ps = cs.map((c) => page(c.path, c.path, c.pr));
        // One group per URL: the first listing's.
        const g = new Map<string, string>();
        cs.forEach((c, i) => g.has(ps[i]!.url) || g.set(ps[i]!.url, c.group));
        const picked = selectGroupRenders(ps, g, [], max);
        const urls = picked.map((p) => p.url);
        const all = new Set(ps.map((p) => p.url));
        expect(new Set(urls).size).toBe(urls.length);
        expect(urls.length).toBe(Math.min(max, all.size));
        const size = new Map<string, number>();
        for (const u of all) size.set(g.get(u)!, (size.get(g.get(u)!) ?? 0) + 1);
        const got = new Map<string, number>();
        for (const u of urls) got.set(g.get(u)!, (got.get(g.get(u)!) ?? 0) + 1);
        const large = [...size].filter(([, k]) => k >= 0.2 * all.size);
        const owed = large.reduce((t, [, k]) => t + Math.min(2, k), 0);
        if (max >= owed)
          for (const [k, n] of large)
            expect(got.get(k) ?? 0).toBeGreaterThanOrEqual(Math.min(2, n));
        const small = [...size].filter(([, k]) => k < 0.2 * all.size);
        for (const [a, na] of small)
          for (const [b, nb] of small) {
            const ca = got.get(a) ?? 0;
            const cb = got.get(b) ?? 0;
            // b has pages left and is at least as large (ties by key): a cannot be two ahead, nor
            // one ahead when b comes first.
            const bFirst = nb > na || (nb === na && b < a);
            if (cb < nb) expect(ca - cb <= (bFirst ? 0 : 1), `${a} ${ca} vs ${b} ${cb}`).toBe(true);
          }
      }),
      { numRuns: 300 },
    );
  });

  it('does not depend on the order the candidates come in (property)', () => {
    fc.assert(
      fc.property(
        fc.shuffledSubarray(pages, { minLength: pages.length }),
        fc.nat({ max: 12 }),
        (ps, max) => {
          expect(selectGroupRenders(ps, groups, ['/'], max)).toEqual(
            selectGroupRenders(pages, groups, ['/'], max),
          );
        },
      ),
      { numRuns: 200 },
    );
  });
});
