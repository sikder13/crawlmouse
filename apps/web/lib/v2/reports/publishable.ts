/**
 * Whether a check can be published as a public report: a finished one, or one that is partial only
 * because its crawl stopped at its page cap (S-511). Both of that check's jobs finished, so nothing
 * its snapshot shows was left unmeasured, and it was published before its status said `partial`. A
 * check partial for any other reason, or stored without its jobs, is not published.
 */
export interface PublishableCheck {
  status: string;
  coverage: {
    stopped?: { at_cap: boolean } | null;
    jobs?: { crawl: boolean; crawler_tests: boolean } | null;
  } | null;
}

export function publishable({ status, coverage }: PublishableCheck): boolean {
  if (status === 'finished') return true;
  return (
    status === 'partial' &&
    coverage?.stopped?.at_cap === true &&
    coverage.jobs?.crawl === true &&
    coverage.jobs.crawler_tests === true
  );
}
