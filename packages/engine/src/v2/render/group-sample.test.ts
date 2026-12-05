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
  it('takes one page of each group, largest group first, then a second to each group by size', () => {
    expect(short(selectGroupRenders(pages, groups, [], 5))).toEqual([
      ['/f', 'template'],
      ['/blog/y-1', 'template'],
      ['/', 'template'],
      ['/e', 'group_round'],
      ['/blog/x-1', 'group_round'],
    ]);
  });

  it('goes round the groups by size until the cap or the pages run out, each URL once', () => {
    // Round 1: /f, /blog/y-1, /; round 2: /e, /blog/x-1 (/ has no second page); round 3: /d,
    // /blog/z-1; then /{page} alone: /c, /b, /a.
    expect(short(selectGroupRenders(pages, groups, [], 25))).toEqual([
      ['/f', 'template'],
      ['/blog/y-1', 'template'],
      ['/', 'template'],
      ['/e', 'group_round'],
      ['/blog/x-1', 'group_round'],
      ['/d', 'group_round'],
      ['/blog/z-1', 'group_round'],
      ['/c', 'group_round'],
      ['/b', 'group_round'],
      ['/a', 'group_round'],
    ]);
  });

  it('renders the open-fix templates first, and does not pick again a group they cover', () => {
    expect(short(selectGroupRenders(pages, groups, ['/blog/{slug}'], 4))).toEqual([
      ['/blog/y-1', 'open_fix'],
      ['/blog/x-1', 'open_fix'],
      ['/f', 'template'],
      ['/', 'template'],
    ]);
  });

  it('counts a group covered when an open-fix template inside it was rendered', () => {
    // /a is one template of the /{page} group: rendering it covers the group, so /f is not picked
    // for the group, and the next picks are the other groups'.
    expect(short(selectGroupRenders(pages, groups, ['/a'], 3))).toEqual([
      ['/a', 'open_fix'],
      ['/blog/y-1', 'template'],
      ['/', 'template'],
    ]);
  });

  it('stops at the cap, and never picks a page that may not be rendered', () => {
    const barred = pages.map((p) =>
      p.url.endsWith('/f') ? { ...p, fetched_under_our_robots: false } : p,
    );
    const picked = selectGroupRenders(barred, groups, [], 3);
    expect(short(picked)).toEqual([
      ['/e', 'template'],
      ['/blog/y-1', 'template'],
      ['/', 'template'],
    ]);
    expect(selectGroupRenders(pages, groups, [], 0)).toEqual([]);
    expect(() => selectGroupRenders(pages, groups, [], -1)).toThrow(RangeError);
  });

  it('keeps the groups level: no group gets an r-th render while a larger or equal group with pages left has fewer than r (property)', () => {
    const cand = fc.record({
      path: fc.constantFrom('/', '/a', '/b', '/c', '/d', '/e', '/f', '/g', '/h', '/i'),
      group: fc.constantFrom('/g1', '/g2', '/g3', '/g4'),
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
        expect(new Set(urls).size).toBe(urls.length);
        expect(urls.length).toBe(Math.min(max, new Set(ps.map((p) => p.url)).size));
        const size = new Map<string, number>();
        for (const u of new Set(ps.map((p) => p.url)))
          size.set(g.get(u)!, (size.get(g.get(u)!) ?? 0) + 1);
        const got = new Map<string, number>();
        for (const u of urls) got.set(g.get(u)!, (got.get(g.get(u)!) ?? 0) + 1);
        for (const [a, na] of size)
          for (const [b, nb] of size) {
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
