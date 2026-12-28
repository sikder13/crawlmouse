/**
 * The grade under the fair rules (issue #595): which hreflang defects cost Technical SEO, when
 * schema.org is absent rather than undecided, and which of the guard's example sites move.
 */
import { describe, expect, it } from 'vitest';
import { guardInputs } from '../../../fixtures/v2/grade/guard.js';
import { site, u } from '../../../fixtures/v2/detectors/builders.js';
import type { ContentFeatures } from '../content/read.js';
import type { Condition, Detection } from '../detectors/types.js';
import { MIN_READ_SHARE, schemaOrg } from './declarations.js';
import { gradeCheck } from './index.js';
import {
  combine,
  crawlability,
  defectivePages,
  defectUrls,
  type TechnicalSeoInput,
} from './technical-seo.js';

type Row = TechnicalSeoInput['detections'][number];

const urls = (n: number) => Array.from({ length: n }, (_, i) => u(`/p/${i}`));
const hreflang = (affected: string[], conditions: Condition[]): Row => ({
  type: 'hreflang_gap',
  state: 'detected',
  key: `hreflang:${affected[0]}`,
  fingerprint: `hreflang-${affected[0]}`,
  affected_urls: affected,
  conditions,
});

function seo(n: number, detections: Row[], fair: boolean): TechnicalSeoInput {
  const s = site(urls(n).map((url) => ({ path: url })));
  return {
    pages: s.pages,
    edges: [],
    homepage_url: u('/p/0'),
    homepage_client_rendered: false,
    detections,
    refusal: { excludedPageCount: 0, estimateSource: 'frontier', crawlTruncated: false },
    added_links: [],
    ...(fair && { fair_rules: true as const }),
  };
}

describe('Technical SEO under the fair rules (B1)', () => {
  it('the docs.github.com shape: 499 of 500 URLs lack an x-default alone, and cost nothing', () => {
    // The issue's arithmetic: 0.6 × 71.22 + 40 × 500/500 = 42.732 + 40 = 82.73. Today 1 of 500 is
    // clean: 42.732 + 40 × 1/500 = 42.812.
    const gaps = urls(500)
      .slice(1)
      .map((x) => hreflang([x], ['hreflang_missing_x_default']));
    expect(combine(71.22, crawlability(seo(500, gaps, true)))).toBe(82.73);
    expect(combine(71.22, crawlability(seo(500, gaps, false)))).toBe(42.81);
  });

  it('marks every URL of a cluster with an error-tier condition, and none of a cluster without', () => {
    const [a, b, c, d] = urls(4) as [string, string, string, string];
    const gaps = [
      hreflang([a, b], ['hreflang_missing_return', 'hreflang_missing_x_default']),
      hreflang([c, d], ['hreflang_missing_self', 'hreflang_missing_x_default']),
    ];
    expect(defectivePages(seo(10, gaps, true))).toEqual([a, b]);
    expect(defectivePages(seo(10, gaps, false))).toEqual([a, b, c, d]);
  });

  it('reads the record by its cluster’s conditions', () => {
    const [a, b] = urls(2) as [string, string];
    const soft = hreflang([a, b], ['hreflang_missing_self', 'hreflang_missing_x_default']);
    const hard = hreflang([a, b], ['hreflang_missing_self', 'hreflang_alternate_gone']);
    expect(defectUrls(soft, true)).toEqual([]);
    expect(defectUrls(hard, true)).toEqual([a, b]);
    expect(defectUrls(soft)).toEqual([a, b]);
    // one that does not carry its conditions is counted as before
    expect(defectUrls({ type: 'hreflang_gap', key: soft.key, affected_urls: [a] }, true)).toEqual([
      a,
    ]);
  });

  it('every other defect still counts: a redirect chain, a canonical, a repeated page, a missing title', () => {
    const [a, b, c, d] = urls(4) as [string, string, string, string];
    const row = (type: Detection['type'], key: string, affected: string[]): Row => ({
      type,
      state: 'detected',
      key,
      fingerprint: key,
      affected_urls: affected,
      conditions: [],
    });
    const input = seo(
      10,
      [
        row('redirect_chain', `redirect:${a}`, [d]),
        row('canonical_mismatch', `canonical:${b}`, [b]),
        row('duplicate_pagination', 'pagination:/p/{n}', [c]),
      ],
      true,
    );
    const pages = input.pages.map((p) =>
      p.url === d ? { ...p, title: { text: null, chars: 0, cut: false } } : p,
    );
    expect(defectivePages({ ...input, pages })).toEqual([a, b, c, d]);
  });
});

describe('schema.org under the fair rules (B2)', () => {
  const read = (n: number, marked = 0): ContentFeatures[] =>
    Array.from(
      { length: n },
      (_, i) =>
        ({
          json_ld:
            i < marked
              ? [
                  {
                    types: ['WebPage'],
                    has_description: false,
                    has_author: false,
                    has_dated_publication: false,
                  },
                ]
              : [],
        }) as ContentFeatures,
    );

  it('the developer.mozilla.org shape: 473 of 484 read (97.7 %) and none marked is absent', () => {
    expect(schemaOrg(read(473), 11, true)).toMatchObject({
      state: 'not_detected',
      evidence: 'No JSON-LD on the 473 graded pages read, of 484; 11 not read.',
    });
    expect(schemaOrg(read(473), 11).state).toBe('indeterminate');
  });

  it('is absent from 95 % read, and undecided below it', () => {
    expect(MIN_READ_SHARE).toBe(0.95);
    expect(schemaOrg(read(95), 5, true).state).toBe('not_detected');
    expect(schemaOrg(read(949), 51, true).state).toBe('indeterminate');
    expect(schemaOrg(read(19), 1, true).state).toBe('not_detected');
    expect(schemaOrg(read(18), 1, true).state).toBe('indeterminate');
  });

  it('one read page with JSON-LD is enough, whatever share was read; no page read is undecided', () => {
    expect(schemaOrg(read(1, 1), 99, true).state).toBe('detected');
    expect(schemaOrg([], 9, true).state).toBe('indeterminate');
    expect(schemaOrg([], 0, true).state).toBe('indeterminate');
    expect(schemaOrg(read(9), 0, true).state).toBe('not_detected');
  });
});

describe('the grade guard’s example sites under the fair rules', () => {
  it('none moves: none carries an hreflang gap, and each has its pages read or a page marked', () => {
    for (const [name, { input }] of Object.entries(guardInputs())) {
      expect(
        input.structure.some((d) => d.type === 'hreflang_gap' && d.state === 'detected'),
        name,
      ).toBe(false);
      const before = gradeCheck(input);
      const after = gradeCheck({ ...input, fair_rules: true });
      expect(after.technical_seo, name).toEqual(before.technical_seo);
      expect(after.ai_readability, name).toEqual(before.ai_readability);
      expect(after.signals, name).toEqual(before.signals);
    }
  });
});
