/**
 * too_few_pages_read through the builder, from worker batches: a crawl the site stopped, one whose
 * time ran out and one stopped at the page cap, each before five gradeable pages, withhold the AI
 * letter at every grade version; a complete crawl of a small site and a cut-short crawl of five pages
 * do not. The reason is the builder's own (its coverage and its Technical SEO refusal), so these vary
 * what the build reads to decide it: the batch's partial reason, the cap, and how many pages answered.
 */
import { describe, expect, it } from 'vitest';
import type { BatchPartialReason } from '@crawlmouse/types/v2';
import { crawlBatch, crawlRow, edge } from '../../../fixtures/v2/build/rows.js';
import { oneBatchBuild } from '../../../fixtures/v2/build/rows.js';
import { buildCheck } from './build.js';
import { GRADE_VERSIONS } from './grade-versions.js';
import type { BuildInput } from './types.js';

const HOME = 'https://cut-short.test';
const PATHS = ['/a', '/b', '/c', '/d', '/e', '/f', '/g'];

type Stop = 'site' | 'time' | 'cap' | 'none';

/** A crawl of the homepage and `posts` pages, each answering 200, ended as `stop` says. */
function input(posts: number, stop: Stop, version: string): BuildInput {
  const urls = [HOME, ...PATHS.slice(0, posts).map((p) => `${HOME}${p}`)];
  const rows = urls.map((url) => crawlRow({ url, outcome: 'fetched', status: 200, links_out: 1 }));
  const edges = urls.slice(1).flatMap((u) => [edge(HOME, u), edge(u, HOME)]);
  const more = stop === 'none' ? [] : [`${HOME}/not-read`];
  const reasons: Partial<Record<Stop, BatchPartialReason>> = {
    site: 'site_stopped',
    time: 'budget_seconds',
  };
  const reason = reasons[stop];
  const base = oneBatchBuild(HOME, rows, edges);
  return {
    ...base,
    check: {
      ...base.check,
      grade_version: version,
      page_cap: stop === 'cap' ? rows.length : base.check.page_cap,
    },
    batches: [crawlBatch(0, rows, edges, more, reason ? { reasons: [reason] } : null)],
  };
}

const VERSIONS = [...GRADE_VERSIONS];

describe('too_few_pages_read through the builder', () => {
  it('covers every grade version the engine grades', () => {
    expect(VERSIONS).toEqual(['2.0.0', '2.1.0', '2.2.0', '2.3.0']);
  });

  for (const [stop, flag] of [
    ['site', 'site_stopped'],
    ['time', 'time_ran_out'],
    ['cap', 'at_cap'],
  ] as const) {
    it(`stopped by ${stop} at 4 gradeable pages: withheld for too_few_pages_read at every version`, () => {
      for (const v of VERSIONS) {
        const built = buildCheck(input(3, stop, v));
        expect(built.check.coverage?.stopped?.[flag], `${v} ${flag}`).toBe(true);
        expect(built.check.coverage?.gradeable, v).toBe(4);
        expect(built.check.technical_seo?.refusal.triggers, v).toContain('too_few_gradeable_pages');
        expect(built.check.ai_readability, v).toMatchObject({ withheld: true, grade: null });
        expect(built.check.ai_readability?.withheld_reasons[0], v).toBe('too_few_pages_read');
        expect(built.grades.ai_readability, v).toEqual(built.check.ai_readability);
      }
    });
  }

  it('stopped by the site at 5 gradeable pages: the rule does not fire', () => {
    for (const v of VERSIONS) {
      const built = buildCheck(input(4, 'site', v));
      expect(built.check.coverage?.stopped?.site_stopped, v).toBe(true);
      expect(built.check.coverage?.gradeable, v).toBe(5);
      expect(built.check.technical_seo?.refusal.triggers, v).not.toContain(
        'too_few_gradeable_pages',
      );
      expect(built.check.ai_readability?.withheld_reasons, v).not.toContain('too_few_pages_read');
    }
  });

  it('a complete crawl of a 4-page site: refused as site_too_small_to_measure, and the rule does not fire', () => {
    for (const v of VERSIONS) {
      const built = buildCheck(input(3, 'none', v));
      expect(built.check.coverage?.stopped, v).toMatchObject({
        at_cap: false,
        time_ran_out: false,
        site_stopped: false,
      });
      expect(built.check.technical_seo?.refusal.triggers, v).toEqual(['site_too_small_to_measure']);
      expect(built.check.ai_readability?.withheld_reasons, v).not.toContain('too_few_pages_read');
    }
  });
});
