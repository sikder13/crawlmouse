/**
 * too_few_pages_read through the builder, from worker batches: a crawl the site stopped, one whose
 * time ran out and one stopped at the page cap, each before five gradeable pages, withhold the AI
 * letter at every grade version; a complete crawl of a small site and a cut-short crawl of five pages
 * do not. The reason is the builder's own (its coverage and its Technical SEO refusal), so these vary
 * what the build reads to decide it: the batch's partial reason, the cap, and how many pages answered.
 */
import { describe, expect, it } from 'vitest';
import type { BatchPartialReason } from '@crawlmouse/types/v2';
import { crawlBatch, crawlRow, edge, siteStop } from '../../../fixtures/v2/build/rows.js';
import { oneBatchBuild } from '../../../fixtures/v2/build/rows.js';
import { buildCheck, buildCheckWithStatus } from './build.js';
import { decideContinue } from './continue.js';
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

// S-511: a check says why its crawl stopped, is partial when URLs were left, and keeps what it read.
describe('a crawl that stopped short, through the builder', () => {
  const VERSION = VERSIONS[0]!;
  const NONE = { at_cap: false, time_ran_out: false, site_stopped: false };

  it.each([
    ['cap', { at_cap: true }],
    ['time', { time_ran_out: true }],
    ['site', { site_stopped: true }],
  ] as const)(
    'stopped by %s: partial, every page read is kept, and only that reason',
    (stop, why) => {
      const { built, status } = buildCheckWithStatus(input(4, stop, VERSION));
      const { check, page_results } = built;
      expect(check.status).toBe('partial');
      // With no crawler test the input is partial whatever stopped it, so the flag is what shows the
      // cap was seen, and kept when build.ts decides the status again for the untested sample.
      expect(status.capped).toBe(stop === 'cap');
      expect(check.coverage?.stopped).toMatchObject({ ...NONE, ...why });
      expect(page_results).toHaveLength(5);
      expect(check.coverage).toMatchObject({ pages_crawled: 5, pages_discovered: 6 });
    },
  );

  it('refused by six 429s in a row: partial and not deferred, its pages and their fixes kept (S-610)', () => {
    const stopped = input(4, 'site', VERSION);
    const refused = {
      ...stopped,
      batches: stopped.batches.map((b) => ({
        ...(b as object),
        findings: [siteStop('six_consecutive_429_responses')],
      })),
    };
    const before = buildCheckWithStatus(stopped);
    const { built, status } = buildCheckWithStatus(refused);
    expect(built.check.coverage?.stopped).toEqual({
      ...before.built.check.coverage!.stopped,
      refused: true,
    });
    expect(built.check.status).toBe('partial');
    expect(built.page_results).toEqual(before.built.page_results);
    expect(built.fixes).toEqual(before.built.fixes);
    expect(decideContinue(status, 0, null)).toEqual({ action: 'persist', why: 'not_continuable' });
    // The same crawl stopped by the site for another reason is finished later, as before.
    expect(decideContinue(before.status, 0, null)).toMatchObject({ action: 'defer' });
  });

  it('stopped for a reason this build does not know: the audit is kept, as one the site stopped (S-610)', () => {
    const stopped = input(4, 'none', VERSION);
    const withStop = (more: string[]) =>
      buildCheckWithStatus({
        ...stopped,
        batches: stopped.batches.map((b) => ({
          ...(b as object),
          discovered_urls: more,
          findings: [siteStop('connection_resets', false)],
        })),
      });
    const { built, status } = withStop([`${HOME}/not-read`]);
    expect(built.check.status).toBe('partial');
    expect(built.page_results).toHaveLength(5);
    expect(built.check.coverage?.stopped).toEqual({
      page_cap: stopped.check.page_cap,
      ...NONE,
      site_stopped: true,
      unknown_stop: true,
    });
    // It is not the six-429 stop: the crawl may be finished later.
    expect(status.refused).toBe(false);
    // A crawl that had read everything it found was not cut short by it.
    expect(withStop([]).built.check.coverage?.stopped).toEqual({
      page_cap: stopped.check.page_cap,
      ...NONE,
    });
  });

  it('at the cap the crawl is not a job left undone: changes are compared as before', () => {
    // No access batch: the crawler tests are what this input leaves unfinished.
    expect(buildCheck(input(4, 'cap', VERSION)).check.coverage?.jobs?.crawl).toBe(true);
    expect(buildCheck(input(4, 'time', VERSION)).check.coverage?.jobs?.crawl).toBe(false);
  });
});

describe('too_few_pages_read through the builder', () => {
  it('covers every grade version the engine grades', () => {
    expect(VERSIONS).toEqual(['2.0.0', '2.1.0', '2.2.0', '2.3.0', '2.4.0']);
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

  it('refused by six 429s in a row at 4 gradeable pages: neither grade is given, at every version (S-610)', () => {
    for (const v of VERSIONS) {
      const stopped = input(3, 'site', v);
      const { check } = buildCheck({
        ...stopped,
        batches: stopped.batches.map((b) => ({
          ...(b as object),
          findings: [siteStop('six_consecutive_429_responses')],
        })),
      });
      expect(check.coverage, v).toMatchObject({ gradeable: 4, stopped: { refused: true } });
      expect(check.technical_seo, v).toMatchObject({ grade: null, score: null });
      expect(check.ai_readability, v).toMatchObject({ withheld: true, grade: null, total: null });
    }
  });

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
