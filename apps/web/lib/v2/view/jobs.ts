/**
 * Which jobs of a check finished (owner rule R3), for the screens that say what a check did not
 * compare: `coverage.jobs` as the build recorded it, or, for a check stored before that, read off its
 * coverage and its sampled pages as the pipeline reads it (pipeline/rows.ts jobsOfRow).
 */
import { stoppedAtPageCap, type Check } from '@crawlmouse/types/v2';
import type { ViewDataset } from '../dataset-lookups';
import { jobsOfRow } from '../pipeline/rows';
import { isRefused, SITE_REFUSED, SITE_STOPPED } from '../sentences';
import { count } from '../words';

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
  /** `not tested`: the crawler tests a refused audit skipped (S-610). */
  state: 'waiting' | 'running' | 'done' | 'not finished' | 'not tested';
  /** "21 of 38 pages", "21 pages" when the total is not known, null for a job that did not start. */
  count: string | null;
  /** While it runs, "by 15:52 at the latest" or "expected between 15:40 and 15:50"; null otherwise. */
  finish: string | null;
}

const LABEL = { crawl: 'Crawl', crawler_tests: 'Crawler tests', render: 'Rendering' } as const;
const UNIT = { crawl: 'pages', crawler_tests: 'pages tested', render: 'pages rendered' } as const;

/**
 * A refused crawl's count (S-610): "6 read, 2 refused, of 2,473 found". Read and refused are split as
 * the overview splits them (refused.ts `pagesRead`): a page that answered 429 was refused.
 */
function refusedCount(d: ViewDataset, check: Check): string {
  const rows = d.page_results.filter((p) => p.check_id === check.id);
  const refused = rows.filter((p) => p.status_code === 429).length;
  return [
    `${count(rows.length - refused)} read`,
    refused ? `${count(refused)} refused` : null,
    `of ${count(check.coverage!.pages_discovered)} found`,
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * The three jobs of a check, from what is stored, never from the stream (owner rule R2). A running
 * check reads `progress.jobs`; an ended one reads `coverage.jobs` (R3), so a job its check did not
 * finish says so, with the count its coverage kept. `clock` formats an instant for the reader.
 * `notFound` is the addresses that answered 404 or 410: crawled, but not pages, so they come off both
 * sides of the crawl's count as the result page's crawled line takes them off. An audit the site refused
 * does not run its crawler tests after the stop (S-610): with no page tested, they were not tested,
 * rather than not finished, and have no count.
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
  const skipped = isRefused(check) && tested === 0;
  return [
    {
      job: 'crawl',
      label: LABEL.crawl,
      state: done.crawl ? 'done' : 'not finished',
      count: isRefused(check)
        ? refusedCount(d, check)
        : `${count(c.pages_crawled - notFound)} of ${count(c.pages_discovered - notFound)} ${UNIT.crawl}`,
      finish: null,
    },
    {
      job: 'crawler_tests',
      label: LABEL.crawler_tests,
      state: skipped ? 'not tested' : done.crawler_tests ? 'done' : 'not finished',
      count: skipped ? null : `${count(tested)} of ${count(c.pages_sampled)} ${UNIT.crawler_tests}`,
      finish: null,
    },
  ];
}

/** How wide the expected-finish window is: an estimate that moves inside it reads the same. */
export const FINISH_WINDOW_MS = 10 * 60_000;

/**
 * A running job's finish as the page says it (e1 note 030). Until its rate has a basis the expected
 * finish is the time plan's end, by which the run stops the job: "by 15:52 at the latest". Then the
 * ten minutes it falls in, never past that end: "expected between 15:40 and 15:50", so an estimate
 * that moves by a few minutes between batches reads the same. A row written before `latest_at` keeps
 * "expected by".
 */
function finishOf(
  j: { eta_at: string | null; latest_at?: string | null },
  clock: (iso: string) => string,
): string | null {
  if (j.eta_at === null) return null;
  const latest = j.latest_at ?? null;
  if (latest === null) return `expected by ${clock(j.eta_at)}`;
  const eta = Date.parse(j.eta_at);
  const end = Date.parse(latest);
  if (eta >= end) return `by ${clock(latest)} at the latest`;
  const from = Math.floor(eta / FINISH_WINDOW_MS) * FINISH_WINDOW_MS;
  const to = Math.min(from + FINISH_WINDOW_MS, end);
  const iso = (ms: number) => new Date(ms).toISOString();
  return `expected between ${clock(iso(from))} and ${clock(iso(to))}`;
}

/**
 * A running check's three jobs as lines, from its stored `progress.jobs` (owner rule R2).
 *
 * `paused`: the check is deferred (R1) and its progress is what its last run kept. No job runs
 * until the continuation starts, so a job that was under way is "not finished", with the count it
 * reached, and no job names a finish: the kept estimate was the stopped run's.
 */
export function linesOfJobs(
  jobs: NonNullable<NonNullable<Check['progress']>['jobs']>,
  clock: (iso: string) => string,
  paused = false,
): JobLine[] {
  return (['crawl', 'crawler_tests', 'render'] as const).map((job) => {
    const j = jobs[job];
    const started = j.state !== 'next';
    return {
      job,
      label: LABEL[job],
      state:
        j.state === 'next'
          ? 'waiting'
          : j.state === 'done'
            ? 'done'
            : paused
              ? 'not finished'
              : 'running',
      count: !started
        ? null
        : j.total === null
          ? `${count(j.done)} ${UNIT[job]}`
          : `${count(j.done)} of ${count(j.total)} ${UNIT[job]}`,
      finish: paused ? null : finishOf(j, clock),
    };
  });
}

/**
 * The stored jobs with the crawl's count as the running page draws it above ("Pages read"): the row is
 * read again on an interval, so its own count lags the stream's. The total is never below the count.
 * A crawl the row says is done keeps its final count, unless the page has already drawn a higher one.
 */
export function withPagesRead(
  jobs: NonNullable<NonNullable<Check['progress']>['jobs']>,
  pages: number,
): typeof jobs {
  const { state, total } = jobs.crawl;
  const done = state === 'done' ? Math.max(jobs.crawl.done, pages) : pages;
  return {
    ...jobs,
    crawl: { ...jobs.crawl, done, total: total === null ? null : Math.max(total, done) },
  };
}

/** Every row of the crawl's batches takes a place under the page cap, not only the pages read. */
const LIMIT_COUNTS =
  'the limit counts pages fetched, not-found addresses and addresses robots.txt excludes';

/**
 * An ended check's job as one sentence. A crawl that stopped at its page cap did what the plan allows,
 * so it is neither "done" nor "not finished", whatever `coverage.jobs` recorded: "Crawl: stopped at
 * the 500-page limit, 500 of 12,901 pages; the limit counts…", with the cap the check stored and what
 * counts towards it (`LIMIT_COUNTS`). A crawl the site refused (S-610) says so and names no limit,
 * whatever its record says of the cap or of the job: "Crawl: the site refused our requests, 6 read, 2
 * refused, of 2,473 found". One that ended at a stop we have no name
 * for says that the site stopped it, and no more. Every other line reads as `jobSentence`.
 */
export function endedJobSentence(
  l: JobLine,
  coverage: Pick<NonNullable<Check['coverage']>, 'stopped'> &
    Partial<Pick<NonNullable<Check['coverage']>, 'jobs' | 'pages_discovered'>>,
): string {
  const { stopped } = coverage;
  const because = (why: string) => [`${l.label}: ${why}`, l.count].filter(Boolean).join(', ');
  if (l.job === 'crawl' && stopped?.refused) return because(SITE_REFUSED);
  if (l.job === 'crawl' && l.state === 'not finished' && stopped?.unknown_stop) {
    return `${jobSentence(l)}, ${SITE_STOPPED}`;
  }
  if (l.job !== 'crawl' || !stopped || !stoppedAtPageCap(coverage)) return jobSentence(l);
  return `${because(`stopped at the ${count(stopped.page_cap)}-page limit`)}; ${LIMIT_COUNTS}`;
}

/** A job line as one sentence: "Crawl: running, 21 of 38 pages, expected by 15:42 UTC". */
export const jobSentence = (l: JobLine): string =>
  [`${l.label}: ${l.state}`, l.count, l.finish].filter((x): x is string => x !== null).join(', ');
