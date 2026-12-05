/**
 * Why a check stopped, in plain words (CC-22b D4): one phrase per reason the pipeline stores, which
 * completes "What happened: …". Typed by `FailureReason`, so a reason added to the pipeline does
 * not compile until it has a phrase here. The stored word itself is never shown.
 */
import type { FailureReason } from '../../../../../../inngest/check-events';
import { listOf } from '../../../../lib/v2/format';
import type { Refusal } from '../../../../lib/v2/pipeline/statuses';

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

/** What the reader can do about it, where that is more than running it again. */
export const FAILURE_NEXT: Partial<Record<FailureReason, string>> = {
  capacity_wait_exceeded:
    'Start it again in a few minutes, once a crawler is free. A new audit is free.',
  site_unreachable:
    'Check the address and that the site is up, then run it again. A new audit is free.',
  nothing_read:
    'No grade was given. If robots.txt or a firewall keeps crawlers out, that is the first place to look. A new audit is free.',
};

/**
 * A nothing_read check none of whose pages answered 2xx (ebay, staging check fe4ab547: 500 pages,
 * all 403): the site answered, and refused. Its heading, its "What happened" line and what to do.
 */
export const REFUSED_TITLE = 'This site refused our crawler';
export const REFUSED_NEXT =
  'No grade was given. If a firewall or bot protection turns crawlers away, that is the first place to look; it may still let a browser in. A new audit is free.';

const count = (n: number) => n.toLocaleString('en-GB');

/**
 * What happened to a check whose pages all answered without a 2xx, built from what they answered
 * (`refusals`, non-empty), so it names each status the data holds and no other.
 */
export function refusedLine(refusals: readonly Refusal[]): string {
  const total = refusals.reduce((n, r) => n + r.pages, 0);
  const [only] = refusals;
  const detail =
    refusals.length === 1 && only
      ? total === 1
        ? `The one page that answered gave HTTP ${only.status}`
        : `All ${count(total)} pages answered HTTP ${only.status}`
      : `Of the ${count(total)} pages that answered, ${listOf(
          refusals.map((r) => `${count(r.pages)} gave HTTP ${r.status}`),
        )}`;
  return `What happened: the site refused our crawler on every page that answered. ${detail}, so there is nothing to grade.`;
}

/** An audit page whose reads stalled twice (lib/supabase/bounded-fetch.ts): the error boundary's words. */
export const AUDIT_ERROR_TITLE = 'This page did not load in time';
export const AUDIT_ERROR_LINE =
  'Reading this audit took longer than it should, so we stopped rather than keep you waiting. Nothing about the audit changed.';
