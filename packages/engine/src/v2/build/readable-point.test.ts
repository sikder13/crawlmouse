/**
 * Readable as a point (readable-design.md §2.3–4): the numbers below are worked by hand in the
 * comments, not read from the code under test.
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
 * 16 graded pages in four groups:
 *   /             1 page,  measured 0.5
 *   /blog/{slug}  6 pages, measured 0.2, 0.6, 0.4  → median 0.4
 *   /{page}       5 top-level pages (/ has 5 children), measured 1.0 on one
 *   /docs/{slug}  4 pages, none measured
 */
const BLOG = ['one', 'two', 'three', 'four', 'five', 'six'].map((s) => `/blog/post-${s}`);
const TOP = ['/alpha', '/beta', '/gamma', '/delta', '/epsilon'];
const DOCS = ['a', 'b', 'c', 'd'].map((s) => `/docs/page-${s}`);
function site(blogShares: (number | null)[], docs = DOCS) {
  return [
    page('/', 0.5),
    ...BLOG.map((p, i) => page(p, blogShares[i] ?? null)),
    ...TOP.map((p, i) => page(p, i === 0 ? 1 : null)),
    ...docs.map((p) => page(p, null)),
  ];
}

describe('the version and the floor', () => {
  it('names 2.1.0 for the switch on and today’s version for it off', () => {
    expect(READABLE_POINT_GRADE_VERSION).toBe('2.1.0');
    expect(gradeVersionFor(false)).toBe(GRADE_VERSION);
    expect(gradeVersionFor(true)).toBe('2.1.0');
    expect([isReadablePoint(GRADE_VERSION), isReadablePoint('2.1.0')]).toEqual([false, true]);
  });

  it('pins the floor at half the graded pages covered and 5 measured pages', () => {
    expect(READABLE_FLOOR).toEqual({ min_covered_share: 0.5, min_measured_pages: 5 });
  });
});

describe('Readable as a point', () => {
  it('fills a group with no measured page with the site share over the groups', () => {
    // site share = (1×0.5 + 6×0.4 + 5×1.0) / 12 = 7.9 / 12; Readable = 30 × (7.9 + 4 × 7.9/12) / 16
    // = 30 × 7.9 / 12 = 19.75
    const r = readablePoint(site([0.2, 0.6, 0.4]));
    expect(r.sample).toEqual({
      measured_pages: 5,
      graded_pages: 16,
      groups_measured: 3,
      groups_total: 4,
      covered_pages: 12,
      below_floor: { coverage: false, renders: false },
    });
    expect(r.site_text_share).toBeCloseTo(7.9 / 12, 12);
    expect(readableScore(r.inputs)).toEqual({ score: 19.75, range: null });
  });

  it('is withheld as a range over the groups with fewer than 5 measured pages and a group left out', () => {
    // known = 0.5 + 6 × median(0.2, 0.6) + 5 × 1 = 7.9; 4 pages unmeasured
    // low = 30 × 7.9 / 16 = 14.8125, high = 30 × 11.9 / 16 = 22.3125
    const r = readablePoint(site([0.2, 0.6]));
    expect(r.sample.below_floor).toEqual({ coverage: false, renders: true });
    expect(r.sample.measured_pages).toBe(4);
    expect(readableScore(r.inputs)).toEqual({ score: null, range: { min: 14.81, max: 22.31 } });
  });

  it('is withheld when the groups with a measured page hold under half the graded pages', () => {
    // 20 docs pages unmeasured: covered 12 of 32 = 37.5 %
    const docs = Array.from({ length: 20 }, (_, i) => `/docs/page-n${i}`);
    const r = readablePoint(site([0.2, 0.6, 0.4], docs));
    expect(r.sample).toMatchObject({
      covered_pages: 12,
      graded_pages: 32,
      below_floor: { coverage: true, renders: false },
    });
    // low = 30 × 7.9 / 32 = 7.40625, high = 30 × 27.9 / 32 = 26.15625
    expect(readableScore(r.inputs)).toEqual({ score: null, range: { min: 7.41, max: 26.16 } });
  });

  it('names both floors when both hold', () => {
    const docs = Array.from({ length: 20 }, (_, i) => `/docs/page-n${i}`);
    expect(readablePoint(site([0.2], docs)).sample.below_floor).toEqual({
      coverage: true,
      renders: true,
    });
  });

  it('is a point when every group has a measured page, however few pages were measured (a census)', () => {
    // 3 groups, 3 measured pages: / 0.5 (1 page), /blog/{slug} 0.2 (6 pages), /{page} 1.0 (5 pages)
    // Readable = 30 × (0.5 + 1.2 + 5) / 12 = 16.75
    const r = readablePoint(site([0.2], []));
    expect(r.sample).toMatchObject({ measured_pages: 3, groups_measured: 3, groups_total: 3 });
    expect(r.sample.below_floor).toEqual({ coverage: false, renders: false });
    expect(readableScore(r.inputs)).toEqual({ score: 16.75, range: null });
  });

  it('is the range 0 to 30 with nothing measured, as today', () => {
    const r = readablePoint(site([], []).map((p) => ({ ...p, text_share: null })));
    expect(r.site_text_share).toBeNull();
    expect(readableScore(r.inputs)).toEqual({ score: null, range: { min: 0, max: 30 } });
  });

  it('keeps each page’s crawl template key where the template is not split across groups', () => {
    const r = readablePoint(site([0.2, 0.6, 0.4]));
    expect(r.inputs.map((p) => p.template_key)).toEqual(site([]).map((p) => p.template_key));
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
          let known = 0;
          let unr = 0;
          for (const t of groups.values()) {
            if (t.s.length) known += t.n * med(t.s);
            else unr += t.n;
          }
          const n = pages.length;
          const got = readableScore(r.inputs);
          if (n === 0) {
            expect(got).toEqual({ score: null, range: { min: 0, max: 30 } });
            return;
          }
          const measured = pages.filter((p) => p.text_share !== null).length;
          const floored = (n - unr) / n < 0.5 || (measured < 5 && unr > 0);
          if (!floored) {
            expect(got.score).toBeCloseTo((30 * known) / (n - unr), 1);
          } else {
            expect(got.range!.min).toBeCloseTo((30 * known) / n, 1);
            expect(got.range!.max).toBeCloseTo((30 * (known + unr)) / n, 1);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
