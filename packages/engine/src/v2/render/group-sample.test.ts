import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { selectGroupRenders } from './group-sample.js';
import { selectRenders, type RenderCandidate } from './sample.js';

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
  it('takes one page of each group, largest group first, by PageRank within it, then PageRank', () => {
    expect(short(selectGroupRenders(pages, groups, [], 5))).toEqual([
      ['/f', 'template'],
      ['/blog/y-1', 'template'],
      ['/', 'template'],
      ['/blog/x-1', 'pagerank'],
      ['/e', 'pagerank'],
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

  it('picks as selectRenders does when each page is its own template’s group (property)', () => {
    const key = fc.constantFrom('/', '/a', '/b/{slug}', '/c/{n}');
    const cand = fc.record({
      path: fc.constantFrom('/', '/a', '/b', '/c', '/d', '/e', '/f', '/g'),
      template_key: key,
      pr: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: null }),
    });
    fc.assert(
      fc.property(fc.array(cand, { maxLength: 20 }), fc.nat({ max: 10 }), (cs, max) => {
        const ps = cs.map((c) => page(c.path, c.template_key, c.pr));
        const self = new Map(ps.map((p) => [p.url, p.template_key]));
        // A URL listed twice keeps one key; selectRenders picks it by the same rule (oncePerUrl).
        const firstKey = new Map<string, string>();
        for (const p of [...ps].sort(
          (a, b) =>
            (b.pagerank_share ?? -1) - (a.pagerank_share ?? -1) ||
            (a.template_key < b.template_key ? -1 : 1),
        ))
          if (!firstKey.has(p.url)) firstKey.set(p.url, p.template_key);
        for (const [u, k] of firstKey) self.set(u, k);
        expect(selectGroupRenders(ps, self, ['/a'], max)).toEqual(selectRenders(ps, ['/a'], max));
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
