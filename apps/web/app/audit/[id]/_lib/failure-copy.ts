/**
 * Why a check stopped, in plain words (CC-22b D4): one phrase per reason the pipeline stores, which
 * completes "What happened: …". Typed by `FailureReason`, so a reason added to the pipeline does
 * not compile until it has a phrase here. The stored word itself is never shown.
 */
import type { FailureReason } from '../../../../../../inngest/check-events';
import type { RobotsMiss, RobotsMissWhy } from '../../../../lib/v2/pipeline/robots-miss';

export const FAILURE_COPY: Record<FailureReason, string> = {
  paused: 'audits were paused on our side when this one was due to run',
  site_busy: 'another audit of this site was still running',
  canceled: 'the audit was cancelled, or ran past its time limit',
  stalled: 'the audit stopped responding part-way through and was ended',
  not_started: 'the audit was queued and never began',
  not_resumed: 'the audit stopped part-way through to resume later, and did not resume',
  worker_redeployed:
    'our crawler was updated part-way through, so its results could not be combined',
  worker_unavailable: 'our crawler could not be reached',
  capacity_wait_exceeded:
    'our crawlers were all busy with other audits, and yours waited too long for one; nothing was wrong with your site',
  site_unreachable:
    'the site did not answer our request (a DNS, connection or TLS failure, or a timeout)',
  nothing_read: 'we could not read a single page of this site, so there is nothing to grade',
  build_failed: 'the pages were crawled, and grading them failed on our side',
  persist_failed: 'the audit was graded, and saving the result failed on our side',
  internal: 'something failed on our side',
};

/** The heading of a failed check, where the reason is about the site and not about the audit. */
export const FAILURE_TITLE: Partial<Record<FailureReason, string>> = {
  site_unreachable: 'We could not reach this site',
  nothing_read: 'We could not read this site',
};

/**
 * What a check that read nothing says when our crawl stopped because the site kept answering 429: our
 * own back-off, at the site's request, which robots.txt and a firewall have nothing to do with.
 */
export const FAILURE_NEXT_BACKOFF =
  'The site kept answering our crawler "too many requests" (HTTP 429), so we stopped and waited, as it asked. No grade was given. Run it again in a few minutes; a new audit is free.';

/** What to do when our request got no answer: the site may be down, or turning crawlers away. */
const NO_ANSWER_NEXT =
  'If the site opens in a browser, it may be turning crawlers away before it answers; if it does not, check the address. A new audit is free.';

/** What the reader can do about it, where that is more than running it again. */
export const FAILURE_NEXT: Partial<Record<FailureReason, string>> = {
  capacity_wait_exceeded:
    'Start it again in a few minutes, once a crawler is free. A new audit is free.',
  // Not "check that the site is up": a site that turns crawlers away at the connection answers a
  // browser, and fails our request the same way (webflow, staging check cd710b21).
  site_unreachable: NO_ANSWER_NEXT,
  nothing_read:
    'No grade was given. If robots.txt or a firewall keeps crawlers out, that is the first place to look. A new audit is free.',
};

/** What a check that read nothing says when its homepage robots.txt could not be used. */
export interface RobotsMissCopy {
  title: string;
  /** Completes "What happened: …". */
  what: string;
  next: string;
}

const READ_TITLE = 'We could not read this site';
const REACH_TITLE = 'We could not reach this site';
/** We do not crawl an origin whose robots.txt we could not read (engine status.ts robots_unreachable). */
const NOT_CRAWLED =
  'so it could not be read, and we do not crawl a site whose robots.txt we could not read';
const answered = (status: number | null, what: string) =>
  status === null
    ? `the site answered our robots.txt request with ${what}`
    : `the site answered our robots.txt request with HTTP ${status}, ${what}`;

/**
 * Each why the batch can record (robots-miss.ts), built from the status it recorded: typed by the
 * why, so a why added there does not compile until it has its words here. A `network` is a DNS,
 * connection or TLS failure, which the record does not tell apart, so it names all three.
 */
export const ROBOTS_MISS_COPY: Record<RobotsMissWhy, (status: number | null) => RobotsMissCopy> = {
  challenged: (status) => ({
    title: 'This site challenged our crawler',
    what:
      status === null
        ? 'the site challenged our crawler (it answered our robots.txt request with a challenge), so nothing was read'
        : `the site challenged our crawler (it answered ${status} to our robots.txt request), so nothing was read`,
    next: 'It may allow a browser; it did not allow us. No grade was given. A new audit is free.',
  }),
  network: () => ({
    title: REACH_TITLE,
    what: 'our crawler’s request for robots.txt failed before the site answered: no status came back. A DNS, connection or TLS failure ends this way, and what was recorded does not say which',
    next: NO_ANSWER_NEXT,
  }),
  timeout: () => ({
    title: REACH_TITLE,
    what: 'our crawler’s request for robots.txt got no answer before its time limit',
    next: NO_ANSWER_NEXT,
  }),
  server_error: (status) => ({
    title: READ_TITLE,
    what: `${answered(status, 'a server error')}, ${NOT_CRAWLED}`,
    next: 'No grade was given. Run it again later. A new audit is free.',
  }),
  redirect_status: (status) => ({
    title: READ_TITLE,
    what: `${answered(status, 'a redirect that did not end at a file we could read')}, ${NOT_CRAWLED}`,
    next: 'No grade was given. If robots.txt redirects, it should end at a file that answers 200. A new audit is free.',
  }),
  byte_budget: () => ({
    title: READ_TITLE,
    what: `robots.txt was cut off by what was left of our crawl’s byte budget, ${NOT_CRAWLED}`,
    next: 'That limit is ours, not the site’s. No grade was given. Run it again; a new audit is free.',
  }),
};

/** The words for a recorded robots.txt miss. */
export const robotsMissCopy = (miss: RobotsMiss): RobotsMissCopy =>
  ROBOTS_MISS_COPY[miss.why](miss.status);

/** An audit page whose reads stalled twice (lib/supabase/bounded-fetch.ts): the error boundary's words. */
export const AUDIT_ERROR_TITLE = 'This page did not load in time';
export const AUDIT_ERROR_LINE =
  'Reading this audit took longer than it should, so we stopped rather than keep you waiting. Nothing about the audit changed.';
