/**
 * Which jobs of a check finished (owner rule R3), for the screens that say what a check did not
 * compare: `coverage.jobs` as the build recorded it, or, for a check stored before that, read off its
 * coverage and its sampled pages as the pipeline reads it (pipeline/rows.ts jobsOfRow).
 */
import type { Check } from '@crawlmouse/types/v2';
import type { ViewDataset } from '../dataset-lookups';
import { jobsOfRow } from '../pipeline/rows';

export type Jobs = { crawl: boolean; crawler_tests: boolean };

export function jobsOf(d: ViewDataset, check: Check): Jobs {
  if (check.status === 'finished') return { crawl: true, crawler_tests: true };
  const recorded = check.coverage?.jobs;
  if (recorded) return recorded;
  const untested = d.page_results.filter(
    (p) => p.check_id === check.id && p.sampled && p.crawlers_reached === null,
  ).length;
  // Old rows do not keep the page cap but where `stopped` does; without it, the counts alone decide.
  const cap = check.coverage?.stopped?.page_cap ?? Number.POSITIVE_INFINITY;
  return jobsOfRow({ status: check.status, coverage: check.coverage }, cap, untested);
}

/** The jobs that did not finish, in a fixed order. */
export const unfinishedJobs = (j: Jobs): (keyof Jobs)[] =>
  (['crawl', 'crawler_tests'] as const).filter((k) => !j[k]);

/** One job as the running page states it (owner rule R2): its name, its state, its count, its finish. */
export interface JobLine {
  job: 'crawl' | 'crawler_tests' | 'render';
  label: string;
  state: 'waiting' | 'running' | 'done' | 'not finished';
  /** "21 of 38 pages", "21 pages" when the total is not known, null before the job starts. */
  count: string | null;
  /** "expected by 15:42" while it runs; null otherwise. */
  finish: string | null;
}

const LABEL = { crawl: 'Crawl', crawler_tests: 'Crawler tests', render: 'Rendering' } as const;
const UNIT = { crawl: 'pages', crawler_tests: 'pages tested', render: 'pages rendered' } as const;

/**
 * The three jobs of a check, from what is stored, never from the stream (owner rule R2). A running
 * check reads `progress.jobs`; an ended one reads `coverage.jobs` (R3), so a job its check did not
 * finish says so, with the count its coverage kept. `clock` formats an instant for the reader.
 * `notFound` is the addresses that answered 404 or 410: crawled, but not pages, so they come off both
 * sides of the crawl's count as the result page's crawled line takes them off.
 */
export function jobLinesOf(
  d: ViewDataset,
  check: Check,
  clock: (iso: string) => string,
  notFound = 0,
): JobLine[] | null {
  const running = check.progress?.jobs;
  if (check.status === 'running') return running ? linesOfJobs(running, clock) : null;
  if ((check.status !== 'finished' && check.status !== 'partial') || !check.coverage) return null;
  const done = jobsOf(d, check);
  const c = check.coverage;
  // Finished crawler tests tested every sampled page (the pipeline's jobsOfRow reads them so); the
  // record may keep fewer rows than it sampled, so a finished job is not counted from its rows.
  const tested = done.crawler_tests
    ? c.pages_sampled
    : d.page_results.filter(
        (p) => p.check_id === check.id && p.sampled && p.crawlers_reached !== null,
      ).length;
  return [
    {
      job: 'crawl',
      label: LABEL.crawl,
      state: done.crawl ? 'done' : 'not finished',
      count: `${c.pages_crawled - notFound} of ${c.pages_discovered - notFound} ${UNIT.crawl}`,
      finish: null,
    },
    {
      job: 'crawler_tests',
      label: LABEL.crawler_tests,
      state: done.crawler_tests ? 'done' : 'not finished',
      count: `${tested} of ${c.pages_sampled} ${UNIT.crawler_tests}`,
      finish: null,
    },
  ];
}

/** A running check's three jobs as lines, from its stored `progress.jobs` (owner rule R2). */
export function linesOfJobs(
  jobs: NonNullable<NonNullable<Check['progress']>['jobs']>,
  clock: (iso: string) => string,
): JobLine[] {
  return (['crawl', 'crawler_tests', 'render'] as const).map((job) => {
    const j = jobs[job];
    const started = j.state !== 'next';
    return {
      job,
      label: LABEL[job],
      state: j.state === 'next' ? 'waiting' : j.state === 'now' ? 'running' : 'done',
      count: !started
        ? null
        : j.total === null
          ? `${j.done} ${UNIT[job]}`
          : `${j.done} of ${j.total} ${UNIT[job]}`,
      finish: j.eta_at === null ? null : `expected by ${clock(j.eta_at)}`,
    };
  });
}

/** A job line as one sentence: "Crawl: running, 21 of 38 pages, expected by 15:42 UTC". */
export const jobSentence = (l: JobLine): string =>
  [`${l.label}: ${l.state}`, l.count, l.finish].filter((x): x is string => x !== null).join(', ');
