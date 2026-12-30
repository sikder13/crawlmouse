/**
 * The fix list by finding type (issue #595): the findings the engine records once per page are one row
 * with a page count. The docs.github.com check had 499 hreflang fixes, 74 missing schema descriptions
 * and 41 pages with no question heading, each of its 614 fixes on a row of its own.
 */
import { describe, expect, it } from 'vitest';
import { FixTypeSchema, type Fix, type FixType, type FixtureDataset } from '@crawlmouse/types/v2';
import { findCheck, fixture } from '../fixtures';
import { CHECKS } from '../recordings';
import { buildPublicSnapshot } from '../reports/build-snapshot';
import { groupByType, groupTitle, placeRanges } from './fix-groups';
import { resultView } from './result';

const CHECK = CHECKS.badFirstAudit;

/** The first audit of bad-site with `fixes` in place of its own, in the order given. */
function withFixes(fixes: { type: FixType; n: number; template?: string; over?: Partial<Fix> }[]) {
  const d: FixtureDataset = structuredClone(fixture('bad-site'));
  const check = findCheck(d, CHECK);
  const base = d.fixes.find((f) => f.type === 'hreflang_gap' && f.site_id === check.site_id)!;
  let i = 0;
  d.fix_events = [];
  d.fixes = fixes.flatMap(({ type, n, template, over }) =>
    Array.from({ length: n }, (): Fix => {
      i += 1;
      return {
        ...structuredClone(base),
        id: `f0000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        fingerprint: `fp-${i}`,
        number: i,
        rank: i,
        type,
        title: `${type} ${i}`,
        template_key: template ?? null,
        affected_pages: 1,
        first_seen_check_id: check.id,
        effect: { ...base.effect, technical_seo: 0, ai_readability: 0 },
        ...over,
      };
    }),
  );
  return d;
}
const rowsOf = (d: FixtureDataset, plan: 'free' | 'pro' = 'free', linked = false) =>
  resultView(d, CHECK, {
    map: null,
    plan,
    asFirstSeen: true,
    fixHref: (id) => `/fix/${id}`,
    ...(linked && { segmentHref: (k) => `/seg/${k}` }),
  }).fixes!;

describe('the docs.github.com fix list', () => {
  const docs = withFixes([
    { type: 'missing_schema_description', n: 2, template: '/en/{slug}' },
    { type: 'hreflang_gap', n: 499 },
    { type: 'missing_schema_description', n: 72, template: '/en/{slug}' },
    { type: 'no_question_headings', n: 41, template: '/en/{slug}' },
  ]);

  it('on a paid plan has one hreflang row, with its page count and its places', () => {
    const fixes = rowsOf(docs, 'pro', true);
    const hreflang = fixes.rows.filter((r) => r.title.includes('hreflang'));
    expect(hreflang).toEqual([
      expect.objectContaining({
        title: 'Complete the hreflang annotations of 499 pages',
        place: '3–501',
        count: 499,
        open: true,
        effort: null,
        scope: null,
        href: '/seg/structure',
      }),
    ]);
    // the fixes are still counted as fixes, and each other one keeps its row
    expect(fixes.total).toBe(614);
    expect(fixes.rows).toHaveLength(614 - 498);
    expect(fixes.rows.reduce((n, r) => n + r.count, 0)).toBe(614);
  });

  it('on Free has one open and one locked hreflang row at most, and the counts add up', () => {
    const fixes = rowsOf(docs);
    expect(fixes.rows.map((r) => [r.place, r.count, r.open])).toEqual([
      ['1', 1, true],
      ['2', 1, true],
      ['3', 1, true],
      ['4–501', 498, false],
      ['502', 1, false],
      ['503–614', 112, false],
    ]);
    expect(fixes.rows[3]!.title).toBe('Complete the hreflang annotations of 498 pages');
    expect(fixes.rows[5]!.title).toBe('112 more, grouped by type');
  });
});

describe('a grouped row', () => {
  it('stands where its first fix stood, and gives every place it holds when they are apart', () => {
    const d = withFixes([
      { type: 'orphan_pages', n: 1 },
      { type: 'hreflang_gap', n: 1 },
      { type: 'orphan_pages', n: 2 },
    ]);
    expect(rowsOf(d, 'pro').rows.map((r) => [r.place, r.title, r.count])).toEqual([
      ['1, 3–4', 'Link to 3 pages from another page', 3],
      ['2', 'hreflang_gap 2', 1],
    ]);
  });

  it('adds up its fixes’ points', () => {
    const effect = { ...withFixes([{ type: 'orphan_pages', n: 1 }]).fixes[0]!.effect };
    const d = withFixes([
      { type: 'orphan_pages', n: 3, over: { effect: { ...effect, technical_seo: 2 } } },
    ]);
    expect(rowsOf(d, 'pro').rows.map((r) => r.points)).toEqual(['+6 SEO']);
  });

  it('opens its first fix where the section pages have no address', () => {
    const d = withFixes([{ type: 'deep_pages', n: 3 }]);
    expect(rowsOf(d, 'pro').rows.map((r) => r.href)).toEqual([`/fix/${d.fixes[0]!.id}`]);
  });

  it('in a shared report has its own title and no effort, which would be one fix’s', () => {
    const d = withFixes([
      { type: 'deep_pages', n: 3, over: { effort: { kind: 'minutes', minutes: 10 } } },
    ]);
    const s = buildPublicSnapshot(d, CHECK, '2026-12-01T00:00:00Z');
    expect(s.topFixes).toEqual([
      expect.objectContaining({
        title: 'Bring 3 pages within 3 clicks of the homepage',
        effort: null,
      }),
    ]);
    expect(s.share!.findings.map((f) => f.summary)).toEqual([
      'Bring 3 pages within 3 clicks of the homepage',
    ]);
  });
});

describe('groupByType', () => {
  const PER_PAGE: FixType[] = [
    'orphan_pages',
    'deep_pages',
    'generic_anchor_text',
    'redirect_chain',
    'canonical_mismatch',
    'hreflang_gap',
  ];
  const fix = (type: FixType, affected_pages = 1) => ({ type, affected_pages });

  it('groups the findings recorded per page, and leaves those about a template or a crawler alone', () => {
    for (const type of FixTypeSchema.options) {
      const rows = groupByType([fix(type), fix(type)]);
      expect(rows, type).toHaveLength(PER_PAGE.includes(type) ? 1 : 2);
    }
  });

  it('counts an hreflang cluster’s marked pages, and one page for each other finding', () => {
    expect(PER_PAGE.map((type) => groupTitle([fix(type, 4), fix(type, 1)]))).toEqual([
      'Link to 2 pages from another page',
      'Bring 2 pages within 3 clicks of the homepage',
      'Use descriptive link text on 2 pages',
      'Fix the redirects of 2 URLs',
      'Correct the canonical of 2 pages',
      'Complete the hreflang annotations of 5 pages',
    ]);
  });

  it('writes a large count grouped, and refuses a type it does not group', () => {
    const many = Array.from({ length: 1332 }, () => fix('orphan_pages'));
    expect(groupTitle(many)).toBe('Link to 1,332 pages from another page');
    expect(() => groupTitle([fix('edge_rule_blocks_crawler')])).toThrow('No grouped title');
  });
});

describe('placeRanges', () => {
  it('writes a consecutive run as one range', () => {
    expect(placeRanges([6, 7, 8, 9, 10, 11, 12, 13])).toBe('6–13');
    expect(placeRanges([4, 5])).toBe('4–5');
  });

  it('writes places that are apart one by one', () => {
    expect(placeRanges([2, 5, 9])).toBe('2, 5, 9');
  });

  it('joins the runs and lists the gaps between them, in order', () => {
    expect(placeRanges([1, 2, 3, 4, 171, 172, 180])).toBe('1–4, 171–172, 180');
    expect(placeRanges([172, 3, 1, 171, 2])).toBe('1–3, 171–172');
  });

  it('writes one place as itself, and none as nothing', () => {
    expect(placeRanges([7])).toBe('7');
    expect(placeRanges([])).toBe('');
  });
});
