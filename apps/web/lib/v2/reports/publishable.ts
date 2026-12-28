/**
 * Whether a check can be published as a public report: a finished one, or one that is partial only
 * because its crawl stopped at its page cap (S-511; `stoppedAtPageCap`). Both of that check's jobs
 * finished, so nothing its snapshot shows was left unmeasured, and it was published before its status
 * said `partial`. A check partial for any other reason, or stored without its jobs, is not published.
 */
import { stoppedAtPageCap } from '@crawlmouse/types/v2';

export interface PublishableCheck {
  status: string;
  coverage: {
    pages_discovered?: number;
    stopped?: { at_cap: boolean; page_cap?: number } | null;
    jobs?: { crawl: boolean; crawler_tests: boolean } | null;
  } | null;
}

export function publishable({ status, coverage }: PublishableCheck): boolean {
  if (status === 'finished') return true;
  return (
    status === 'partial' &&
    stoppedAtPageCap(coverage) &&
    coverage?.jobs?.crawl === true &&
    coverage.jobs.crawler_tests === true
  );
}
