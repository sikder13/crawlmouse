/** view/jobs.ts jobLinesOf: each job of a check, from what is stored, never the stream (owner rule R2). */
import { describe, expect, it } from 'vitest';
import { fixture, type ViewDataset } from '../fixtures';
import { jobLinesOf } from './jobs';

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
        finish: 'expected by 15:42',
      },
      { job: 'crawler_tests', label: 'Crawler tests', state: 'waiting', count: null, finish: null },
      { job: 'render', label: 'Rendering', state: 'waiting', count: null, finish: null },
    ]);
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
});
