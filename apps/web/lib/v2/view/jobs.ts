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
