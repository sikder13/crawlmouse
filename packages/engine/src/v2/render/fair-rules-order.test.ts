/**
 * The graded phase's pick order at the fair-rules grade version (issue #595, B4): the large groups'
 * floor picks, one page of every group, at most OPEN_FIX_MAX_RENDERS open-fix picks, then the later
 * rounds. Without the cap the order is what it was.
 */
import { describe, expect, it } from 'vitest';
import { floorsOf, type GroupCount } from '../build/readable-point.js';
import { OPEN_FIX_MAX_RENDERS, selectGroupRenders } from './group-sample.js';
import { FREE_MAX_RENDERS, type RenderCandidate } from './sample.js';

const HOST = 'https://site.example';

/** `n` graded pages of one template, the first with the highest PageRank. */
const section = (template: string, n: number, pr = 0.5): RenderCandidate[] =>
  Array.from({ length: n }, (_, i) => ({
    url: `${HOST}${template.replace('{slug}', `p${i}`)}`,
    template_key: template,
    kind: 'content',
    status_code: 200,
    is_html: true,
    pagerank_share: pr - i / 1e6,
    fetched_under_our_robots: true,
  }));
const groupsOf = (pages: readonly RenderCandidate[]) =>
  new Map(pages.map((p) => [p.url, p.template_key]));
const runs = (picks: readonly { picked_for: string }[]) => {
  const out: [string, number][] = [];
  for (const { picked_for } of picks) {
    const last = out.at(-1);
    if (last?.[0] === picked_for) last[1] += 1;
    else out.push([picked_for, 1]);
  }
  return out;
};

describe('the VisitDenmark check’s shape', () => {
  // The largest group holds 1,332 pages. Open client-rendered fixes on 13 other templates, two pages
  // each, are enough to take all 25 renders. The other groups' sizes are made up.
  const PLAN = '/denmark/plan-your-trip/{slug}';
  const FIXED = Array.from({ length: 13 }, (_, i) => `/fixed-${String(i).padStart(2, '0')}/{slug}`);
  const pages = [
    ...section(PLAN, 1332, 0.1),
    ...FIXED.flatMap((t, i) => section(t, 40 - i, 0.9)),
    ...section('/campaign/{slug}', 5, 0.9),
  ];
  const groups = groupsOf(pages);
  const pick = (cap?: number) => selectGroupRenders(pages, groups, FIXED, FREE_MAX_RENDERS, cap);
  const planPicks = (cap?: number) => pick(cap).filter((p) => p.template_key === PLAN);

  it('in the earlier order the open fixes take all 25 picks and the 1,332-page group gets none', () => {
    expect(runs(pick())).toEqual([['open_fix', 25]]);
    expect(planPicks()).toEqual([]);
  });

  it('in the fair-rules order the 1,332-page group gets its two picks, first', () => {
    const picked = pick(OPEN_FIX_MAX_RENDERS);
    expect(picked).toHaveLength(FREE_MAX_RENDERS);
    expect(picked.slice(0, 2)).toEqual(
      [0, 1].map((i) => ({
        url: `${HOST}/denmark/plan-your-trip/p${i}`,
        template_key: PLAN,
        picked_for: 'large_group',
      })),
    );
    // then one page of each of the 14 other groups, and 8 more of the templates with an open fix
    expect(runs(picked)).toEqual([
      ['large_group', 2],
      ['template', 14],
      ['open_fix', 8],
      ['group_round', 1],
    ]);
  });

  it('meets every Readable floor when each pick is measured, where the earlier order did not', () => {
    const below = (cap?: number) => {
      const measured = new Set(pick(cap).map((p) => p.url));
      const counts = new Map<string, GroupCount>();
      for (const p of pages) {
        const g = counts.get(p.template_key) ?? { pages: 0, measured: 0 };
        counts.set(p.template_key, {
          pages: g.pages + 1,
          measured: g.measured + Number(measured.has(p.url)),
        });
      }
      return floorsOf(counts);
    };
    expect(below(OPEN_FIX_MAX_RENDERS).short).toEqual([]);
    expect(below(OPEN_FIX_MAX_RENDERS).below_floor).toEqual({
      coverage: false,
      renders: false,
      large_group: false,
    });
    expect(below().short.map((g) => g.key)).toEqual([PLAN]);
  });
});

describe('the open-fix picks in the fair-rules order', () => {
  it(`are at most ${OPEN_FIX_MAX_RENDERS} of ${FREE_MAX_RENDERS}`, () => {
    expect([OPEN_FIX_MAX_RENDERS, FREE_MAX_RENDERS]).toEqual([8, 25]);
  });

  it('count a page an earlier step took toward its template’s two, not toward the cap', () => {
    // Ten groups of a tenth each, none large: round 1 takes the first page of every one, so each
    // open-fix template has one of its two, and a cap of 2 gives both their second.
    const pages = Array.from({ length: 10 }, (_, i) => section(`/s${i}/{slug}`, 6)).flat();
    const picked = selectGroupRenders(pages, new Map(), ['/s3/{slug}', '/s7/{slug}'], 25, 2);
    expect(runs(picked).slice(0, 2)).toEqual([
      ['template', 10],
      ['open_fix', 2],
    ]);
    expect(picked.slice(10, 12).map((p) => p.url)).toEqual([`${HOST}/s3/p1`, `${HOST}/s7/p1`]);
  });

  it('go without when the groups use every render, and the cap is not reserved', () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      section(`/g${String(i).padStart(2, '0')}/{slug}`, 3),
    ).flat();
    const picked = selectGroupRenders(many, groupsOf(many), ['/g00/{slug}'], 25, 8);
    expect(runs(picked)).toEqual([['template', 25]]);
  });

  it('pick no page twice, and stop at the pages there are', () => {
    const pages = [...section('/a/{slug}', 2), ...section('/b/{slug}', 3)];
    const picked = selectGroupRenders(pages, groupsOf(pages), ['/a/{slug}'], 25, 8);
    expect(picked).toHaveLength(5);
    expect(new Set(picked.map((p) => p.url)).size).toBe(5);
  });
});
