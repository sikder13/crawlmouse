/** rows.ts jobsOfRow: a stored check's jobs, read off a row written before `diff_inputs.jobs` (owner rule R3). */
import { describe, expect, it } from 'vitest';
import { diffInputsFromRow, jobsOfRow } from './rows';

const cover = (crawled: number, found: number, extra: Record<string, unknown> = {}) => ({
  pages_crawled: crawled,
  pages_discovered: found,
  excluded_by_robots: 0,
  stopped: null,
  ...extra,
});
const row = (status: string, coverage: unknown) => ({ status, coverage });

describe('jobsOfRow', () => {
  it('a finished check finished both jobs, whatever its coverage says', () => {
    expect(jobsOfRow(row('finished', cover(3, 900)), 500, null)).toEqual({
      crawl: true,
      crawler_tests: true,
    });
  });

  it.each([
    [
      'the time ran out',
      cover(40, 40, {
        stopped: { page_cap: 500, at_cap: false, time_ran_out: true, site_stopped: false },
      }),
      false,
    ],
    [
      'the site stopped it',
      cover(40, 40, {
        stopped: { page_cap: 500, at_cap: false, time_ran_out: false, site_stopped: true },
      }),
      false,
    ],
    [
      'it stopped for neither',
      cover(40, 90, {
        stopped: { page_cap: 500, at_cap: false, time_ran_out: false, site_stopped: false },
      }),
      true,
    ],
    ['it read fewer pages than it found, below its cap (no stopped record)', cover(35, 36), false],
    ['it read every page it found', cover(36, 36), true],
    ['robots.txt kept it from the rest', cover(30, 36, { excluded_by_robots: 6 }), true],
    ['it reached its page cap', cover(500, 2473), true],
  ])('a partial check: the crawl, when %s, finished = %s', (_, coverage, crawl) => {
    expect(jobsOfRow(row('partial', coverage), 500, 3).crawl).toBe(crawl);
  });

  it('a partial check: the crawler tests finished only when no sampled page lacks one, and are not trusted unread', () => {
    expect(jobsOfRow(row('partial', cover(35, 36)), 500, 0).crawler_tests).toBe(true);
    expect(jobsOfRow(row('partial', cover(35, 36)), 500, 4).crawler_tests).toBe(false);
    expect(jobsOfRow(row('partial', cover(35, 36)), 500, null).crawler_tests).toBe(false);
  });

  it('a partial check this reads as having finished both is trusted with neither', () => {
    expect(jobsOfRow(row('partial', cover(36, 36)), 500, 0)).toEqual({
      crawl: false,
      crawler_tests: false,
    });
  });

  it('a stored `jobs` is read as written, and a row without one has them derived', () => {
    const inputs = { page_cap: 500, robots_txt: null, detectors: [], indeterminate: [] };
    const jobs = { crawl: false, crawler_tests: true };
    expect(
      diffInputsFromRow({ status: 'partial', diff_inputs: { ...inputs, jobs } })?.jobs,
    ).toEqual(jobs);
    expect(
      diffInputsFromRow({ status: 'partial', coverage: cover(36, 36), diff_inputs: inputs }, 2)
        ?.jobs,
    ).toEqual({
      crawl: true,
      crawler_tests: false,
    });
    expect(diffInputsFromRow({ status: 'finished', diff_inputs: null })).toBeNull();
  });
});
