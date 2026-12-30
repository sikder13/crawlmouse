/** view/jobs.ts jobLinesOf: each job of a check, from what is stored, never the stream (owner rule R2). */
import { describe, expect, it } from 'vitest';
import { fixture, type ViewDataset } from '../fixtures';
import { jobLinesOf, linesOfJobs } from './jobs';

const clock = (iso: string) => iso.slice(11, 16);

describe('jobLinesOf', () => {
  it('a running check: each job’s state, count and expected finish, from progress.jobs', () => {
    const d = fixture('clean-site') as ViewDataset;
    const running = d.checks.find((c) => c.status === 'running')!;
    expect(jobLinesOf(d, running, clock)).toEqual([
      {
        job: 'crawl',
        label: 'Crawl',
        state: 'running',
        count: '21 of 38 pages',
        finish: 'expected between 15:40 and 15:50',
      },
      { job: 'crawler_tests', label: 'Crawler tests', state: 'waiting', count: null, finish: null },
      { job: 'render', label: 'Rendering', state: 'waiting', count: null, finish: null },
    ]);
  });

  it('says a finish as the latest until the rate has a basis, then as the ten minutes it falls in (e1 note 030)', () => {
    const d = structuredClone(fixture('clean-site')) as ViewDataset;
    const running = d.checks.find((c) => c.status === 'running')!;
    const crawl = running.progress!.jobs!.crawl;
    const finish = () => jobLinesOf(d, running, clock)![0]!.finish;
    crawl.eta_at = '2026-10-27T15:52:00.000Z';
    crawl.latest_at = '2026-10-27T15:52:00.000Z';
    expect(finish()).toBe('by 15:52 at the latest');
    // An estimate that moves by a few minutes inside its ten reads the same.
    for (const eta of ['2026-10-27T15:31:00.000Z', '2026-10-27T15:38:30.000Z'])
      expect(((crawl.eta_at = eta), finish())).toBe('expected between 15:30 and 15:40');
    // The window never runs past the latest.
    crawl.eta_at = '2026-10-27T15:51:00.000Z';
    expect(finish()).toBe('expected between 15:50 and 15:52');
    // A row written before latest_at keeps the plain estimate.
    crawl.latest_at = null;
    expect(finish()).toBe('expected by 15:51');
  });

  it('a count with no known total says how many, and a running check stored before the jobs has none', () => {
    const d = structuredClone(fixture('clean-site')) as ViewDataset;
    const running = d.checks.find((c) => c.status === 'running')!;
    running.progress!.jobs!.crawl.total = null;
    expect(jobLinesOf(d, running, clock)![0]!.count).toBe('21 pages');
    running.progress!.jobs = null;
    expect(jobLinesOf(d, running, clock)).toBeNull();
  });

  it('an ended check: a job it did not finish says so, with the count its coverage kept', () => {
    const d = fixture('challenged-site') as ViewDataset;
    const partial = d.checks.find((c) => c.status === 'partial')!;
    const lines = jobLinesOf(d, partial, clock)!;
    expect(lines.map((l) => [l.job, l.state])).toEqual([
      ['crawl', 'not finished'],
      ['crawler_tests', 'done'],
    ]);
    expect(lines[0]!.count).toBe(
      `${partial.coverage!.pages_crawled} of ${partial.coverage!.pages_discovered} pages`,
    );
    expect(lines.every((l) => l.finish === null)).toBe(true);
  });
});

describe('jobLinesOf, the crawl’s count on an ended check', () => {
  it('takes the addresses that answered not found off both sides', () => {
    const d = fixture('challenged-site') as ViewDataset;
    const partial = d.checks.find((c) => c.status === 'partial')!;
    const { pages_crawled: crawled, pages_discovered: found } = partial.coverage!;
    expect(jobLinesOf(d, partial, (iso) => iso, 3)![0]!.count).toBe(
      `${crawled - 3} of ${found - 3} pages`,
    );
  });

  it('groups the thousands', () => {
    const d = structuredClone(fixture('challenged-site')) as ViewDataset;
    const partial = d.checks.find((c) => c.status === 'partial')!;
    partial.coverage = { ...partial.coverage!, pages_crawled: 1204, pages_discovered: 12901 };
    expect(jobLinesOf(d, partial, clock)![0]!.count).toBe('1,204 of 12,901 pages');
  });
});

describe('linesOfJobs, paused: a deferred check’s jobs as far as they got (R1, owner choice d)', () => {
  const jobs = {
    crawl: {
      state: 'now' as const,
      done: 120,
      total: 300,
      eta_at: '2026-10-27T15:52:00.000Z',
      latest_at: '2026-10-27T15:52:00.000Z',
    },
    crawler_tests: { state: 'done' as const, done: 40, total: 40, eta_at: null, latest_at: null },
    render: { state: 'next' as const, done: 0, total: null, eta_at: null, latest_at: null },
  };

  it('a job that was under way is not finished, keeps its count, and names no finish', () => {
    expect(linesOfJobs(jobs, clock, true)).toEqual([
      {
        job: 'crawl',
        label: 'Crawl',
        state: 'not finished',
        count: '120 of 300 pages',
        finish: null,
      },
      {
        job: 'crawler_tests',
        label: 'Crawler tests',
        state: 'done',
        count: '40 of 40 pages tested',
        finish: null,
      },
      { job: 'render', label: 'Rendering', state: 'waiting', count: null, finish: null },
    ]);
  });

  it('groups the thousands of every count', () => {
    const big = {
      crawl: { ...jobs.crawl, done: 1204, total: 12901 },
      crawler_tests: { ...jobs.crawler_tests, done: 1000, total: 1000 },
      render: { ...jobs.render, state: 'now' as const, done: 1500 },
    };
    expect(linesOfJobs(big, clock).map((l) => l.count)).toEqual([
      '1,204 of 12,901 pages',
      '1,000 of 1,000 pages tested',
      '1,500 pages rendered',
    ]);
  });

  it('a running check’s lines are as before', () => {
    expect(linesOfJobs(jobs, clock).map((l) => [l.state, l.finish])).toEqual([
      ['running', 'by 15:52 at the latest'],
      ['done', null],
      ['waiting', null],
    ]);
  });
});
