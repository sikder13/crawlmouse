/**
 * Readable as a point (readable-design.md §2.3–4, CTO notes 058 and 059): the numbers below are worked
 * by hand in the comments, not read from the code under test.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { templateKeyFor } from '../../analysis/template-key.js';
import { readableScore } from '../grade/readable.js';
import { GRADE_VERSION } from '../grade/weights.js';
import {
  READABLE_FLOOR,
  READABLE_POINT_GRADE_VERSION,
  gradeVersionFor,
  isReadablePoint,
  readablePoint,
} from './readable-point.js';

const SITE = 'https://site.example';
const page = (path: string, text_share: number | null) => ({
  url: `${SITE}${path}`,
  template_key: templateKeyFor(`${SITE}${path}`),
  text_share,
});

/**
 * A site of groups `/s<i>/{slug}`: each entry is the group's page count and its measured shares (the
 * first pages carry them, the rest are unmeasured).
 */
const site = (...groups: [number, number[]][]) =>
  groups.flatMap(([n, shares], g) =>
    Array.from({ length: n }, (_, i) => page(`/s${g + 1}/page-${i + 1}`, shares[i] ?? null)),
  );
const NONE = { coverage: false, renders: false, large_group: false };

describe('the version and the floor', () => {
  it('names 2.1.0 for the switch on and today’s version for it off', () => {
    expect(READABLE_POINT_GRADE_VERSION).toBe('2.1.0');
    expect(gradeVersionFor(false)).toBe(GRADE_VERSION);
    expect(gradeVersionFor(true)).toBe('2.1.0');
    expect([isReadablePoint(GRADE_VERSION), isReadablePoint('2.1.0')]).toEqual([false, true]);
  });

  it('pins the floors: half the graded pages covered, 5 measured pages, 2 in a group of 20 % or more', () => {
    expect(READABLE_FLOOR).toEqual({
      min_covered_share: 0.5,
      min_measured_pages: 5,
      large_group_share: 0.2,
      large_group_min_measured: 2,
    });
  });
});

describe('Readable as a point', () => {
  it('fills a group with no measured page with the site share over the groups', () => {
    // s1: 10 pages, median(0.2, 0.6, 0.4) = 0.4; s2: 6 pages at 1; s3: 3 pages, none measured
    // (3 < 20 % of 19). share = (10 × 0.4 + 6 × 1) / 16 = 0.625; Readable = 30 × 0.625 = 18.75.
    const r = readablePoint(site([10, [0.2, 0.6, 0.4]], [6, [1, 1]], [3, []]));
    expect(r.sample).toEqual({
      measured_pages: 5,
      graded_pages: 19,
      groups_measured: 2,
      groups_total: 3,
      covered_pages: 16,
      below_floor: NONE,
      large_groups: [],
    });
    expect(r.site_text_share).toBeCloseTo(0.625, 12);
    expect(readableScore(r.inputs)).toEqual({ score: 18.75, range: null });
  });

  it('is withheld as a range over the groups with fewer than 5 measured pages and a group left out', () => {
    // known = 10 × median(0.2, 0.6) + 6 × 1 = 10; 3 pages unmeasured
    // low = 30 × 10 / 19 = 15.789…, high = 30 × 13 / 19 = 20.526…
    const r = readablePoint(site([10, [0.2, 0.6]], [6, [1, 1]], [3, []]));
    expect(r.sample.below_floor).toEqual({ ...NONE, renders: true });
    expect(readableScore(r.inputs)).toEqual({ score: null, range: { min: 15.79, max: 20.53 } });
  });

  it('is withheld when the groups with a measured page hold under half the graded pages', () => {
    // six unmeasured groups of 4 (each under 20 % of 40): covered 16 of 40
    // low = 30 × 10 / 40 = 7.5, high = 30 × 34 / 40 = 25.5
    const rest: [number, number[]][] = Array.from({ length: 6 }, () => [4, []]);
    const r = readablePoint(site([10, [0.2, 0.6, 0.4]], [6, [1, 1]], ...rest));
    expect(r.sample).toMatchObject({ covered_pages: 16, graded_pages: 40 });
    expect(r.sample.below_floor).toEqual({ ...NONE, coverage: true });
    expect(readableScore(r.inputs)).toEqual({ score: null, range: { min: 7.5, max: 25.5 } });
  });

  it('names both floors when both hold', () => {
    const rest: [number, number[]][] = Array.from({ length: 6 }, () => [4, []]);
    expect(readablePoint(site([10, [0.2, 0.6]], [6, [1]], ...rest)).sample.below_floor).toEqual({
      coverage: true,
      renders: true,
      large_group: false,
    });
  });

  it('is withheld when a group of 20 % or more of the graded pages was measured on one page', () => {
    // s1 holds 10 of 19 pages, measured once (0.4). Every group has a measured page and 5 pages
    // were measured, so only this floor holds; s1 counts at 0 and at 1:
    // sure = 6 × 1 + 3 × 0.5 = 7.5; low = 30 × 7.5 / 19 = 11.842…, high = 30 × 17.5 / 19 = 27.631…
    const r = readablePoint(site([10, [0.4]], [6, [1, 1]], [3, [0.5, 0.5]]));
    expect(r.sample.below_floor).toEqual({ ...NONE, large_group: true });
    expect(r.sample.large_groups).toEqual([{ key: '/s1/{slug}', pages: 10, measured: 1 }]);
    expect(readableScore(r.inputs)).toEqual({ score: null, range: { min: 11.84, max: 27.63 } });
  });

  it('holds a large group with no measured page to the same floor, and lists it', () => {
    // s3 holds 5 of 21 pages (23.8 %), none measured; coverage 16 of 21 and 5 measured pass.
    const r = readablePoint(site([10, [0.2, 0.6, 0.4]], [6, [1, 1]], [5, []]));
    expect(r.sample.below_floor).toEqual({ ...NONE, large_group: true });
    expect(r.sample.large_groups).toEqual([{ key: '/s3/{slug}', pages: 5, measured: 0 }]);
  });

  it('asks a large group for no more measured pages than it has', () => {
    // A one-page site measured on its page is a census: one group of 1 page, 1 measured.
    expect(readableScore(readablePoint([page('/', 0.3)]).inputs)).toEqual({
      score: 9,
      range: null,
    });
    // A group of 2 pages holding 20 % or more needs both.
    expect(
      readablePoint(site([2, [0.5]], [3, [1, 1, 1]], [3, [1, 1, 1]])).sample.below_floor
        .large_group,
    ).toBe(true);
  });

  it('is a point when every group has a measured page, however few pages were measured (a census)', () => {
    // s1: 2 pages at 0.2, 0.4 → 0.3; s2: 2 pages at 1, 1; s3: 1 page at 0.5. Three groups, every one
    // measured, 5 measured pages. Readable = 30 × (2 × 0.3 + 2 × 1 + 1 × 0.5) / 5 = 18.6
    const r = readablePoint(site([2, [0.2, 0.4]], [2, [1, 1]], [1, [0.5]]));
    expect(r.sample).toMatchObject({ measured_pages: 5, groups_measured: 3, groups_total: 3 });
    expect(r.sample.below_floor).toEqual(NONE);
    expect(readableScore(r.inputs)).toEqual({ score: 18.6, range: null });
  });

  it('is the range 0 to 30 with nothing measured, as today', () => {
    const r = readablePoint(site([10, []], [6, []]));
    expect(r.site_text_share).toBeNull();
    expect(readableScore(r.inputs)).toEqual({ score: null, range: { min: 0, max: 30 } });
  });

  it('keeps each page’s crawl template key where the template is not split across groups', () => {
    const pages = site([10, [0.2, 0.6, 0.4]], [6, [1, 1]], [3, []]);
    expect(readablePoint(pages).inputs.map((p) => p.template_key)).toEqual(
      pages.map((p) => p.template_key),
    );
  });

  it('gives readableScore the design’s value on any page set (property, against a direct sum)', () => {
    const seg = fc.constantFrom('a', 'b', 'docs', 'blog', 'my-long-post', '2024', 'x1', 'zz');
    const path = fc.array(seg, { minLength: 0, maxLength: 3 }).map((s) => `/${s.join('/')}`);
    const share = fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: null });
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(path, share), { selector: ([p]) => p, maxLength: 40 }),
        (rows) => {
          const pages = rows.map(([p, s]) => page(p, s));
          const r = readablePoint(pages);
          // Direct: by group, the median of measured shares; Readable = 30 × Σ n_g v_g / n.
          const groups = new Map<string, { n: number; s: number[] }>();
          for (const p of pages) {
            const g = r.groups.get(p.url)!;
            const t = groups.get(g) ?? { n: 0, s: [] };
            t.n += 1;
            if (p.text_share !== null) t.s.push(p.text_share);
            groups.set(g, t);
          }
          const med = (xs: number[]) => {
            const s = [...xs].sort((a, b) => a - b);
            const m = s.length >> 1;
            return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
          };
          const n = pages.length;
          // A group of 20 % or more of the graded pages measured on fewer than min(2, its pages).
          const short = (t: { n: number; s: number[] }) =>
            t.n >= 0.2 * n && t.s.length < Math.min(2, t.n);
          let known = 0;
          let unr = 0;
          let shortPages = 0;
          let shortKnown = 0;
          for (const t of groups.values()) {
            if (t.s.length) known += t.n * med(t.s);
            else unr += t.n;
            if (short(t) && t.s.length) {
              shortPages += t.n;
              shortKnown += t.n * med(t.s);
            }
          }
          const got = readableScore(r.inputs);
          if (n === 0) {
            expect(got).toEqual({ score: null, range: { min: 0, max: 30 } });
            return;
          }
          const measured = pages.filter((p) => p.text_share !== null).length;
          const large = [...groups.values()].some(short);
          const floored = (n - unr) / n < 0.5 || (measured < 5 && unr > 0) || large;
          expect(r.sample.below_floor.large_group).toBe(large);
          if (!floored) {
            expect(got.score).toBeCloseTo((30 * known) / (n - unr), 1);
          } else {
            // Withheld: the groups with no measured page, and a large group measured on too few
            // pages, are counted at 0 and at 1.
            const sure = known - shortKnown;
            expect(got.range!.min).toBeCloseTo((30 * sure) / n, 1);
            expect(got.range!.max).toBeCloseTo((30 * (sure + unr + shortPages)) / n, 1);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
