/**
 * Why a check stopped, in plain words (CC-22b D4): one phrase per reason the pipeline stores, which
 * completes "What happened: …". Typed by `FailureReason`, so a reason added to the pipeline does
 * not compile until it has a phrase here. The stored word itself is never shown.
 */
import type { FailureReason } from '../../../../../../inngest/check-events';
import { listOf } from '../../../../lib/v2/format';
import type { RobotsMiss, RobotsMissWhy } from '../../../../lib/v2/pipeline/robots-miss';
import type { Answer } from '../../../../lib/v2/pipeline/statuses';

export const FAILURE_COPY: Record<FailureReason, string> = {
  paused: 'audits were paused on our side when this one was due to run',
  site_busy: 'another audit of this site was still running',
  // One stored word for two causes. A check known to be cancelled says CANCELLED_COPY instead.
  canceled:
    'the audit ended early, and what was recorded does not say whether it was cancelled or ran past its time limit',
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

/** A `canceled` check whose times rule out the time limit (pipeline/cancel-cause.ts). */
export const CANCELLED_COPY = 'the audit was cancelled';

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

/**
 * A nothing_read check none of whose pages answered 2xx: what the site answered, by the kind of answer
 * (CTO note 068). 401, 403, 429 or a challenge (whatever its status) refused our crawler; 404 and 410
 * were not found; a 5xx is a server error; a redirect to another site moved (the host is named); any
 * other status is named alone. Built from `answered` (statuses.ts), so it names the statuses and hosts
 * the data holds and no other, and calls only a refusal one.
 */
type Kind = 'refused' | 'not_found' | 'server_error' | 'moved' | 'other';

/** A challenge is read first, as the worker reads it (worker verdict/response.ts), then a redirect away. */
export function kindOf(a: Answer): Kind {
  if (a.challenged) return 'refused';
  if (a.moved_to !== null) return 'moved';
  if (a.status === 401 || a.status === 403 || a.status === 429) return 'refused';
  if (a.status === 404 || a.status === 410) return 'not_found';
  if (a.status >= 500 && a.status < 600) return 'server_error';
  return 'other';
}

export const REFUSED_NEXT =
  'No grade was given. If a firewall or bot protection turns crawlers away, that is the first place to look; it may still let a browser in. A new audit is free.';
const PLAIN_NEXT = 'No grade was given. A new audit is free.';
/** The most redirect hosts a sentence names; the rest are counted. */
const HOSTS_NAMED = 3;

const count = (n: number) => n.toLocaleString('en-GB');
const total = (as: readonly Answer[]) => as.reduce((n, a) => n + a.pages, 0);
const distinct = <T>(xs: readonly T[]) => [...new Set(xs)];

/** The statuses of a kind's answers, lowest first; a challenge says so. */
function statusesIn(as: readonly Answer[]): string {
  const parts = distinct(
    [...as]
      .sort((x, y) => x.status - y.status || Number(x.challenged) - Number(y.challenged))
      .map((a) => (a.challenged ? `a challenge page, HTTP ${a.status}` : `HTTP ${a.status}`)),
  );
  return listOf(parts);
}

/** The hosts a kind's redirects led to, most pages first: three named, the rest counted. */
function hostsOf(as: readonly Answer[]): string[] {
  const pages = new Map<string, number>();
  for (const a of as) if (a.moved_to) pages.set(a.moved_to, (pages.get(a.moved_to) ?? 0) + a.pages);
  return [...pages].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([h]) => h);
}

function hostsText(hosts: readonly string[]): string {
  if (hosts.length === 1) return `another site, ${hosts[0]}`;
  const named = hosts.slice(0, HOSTS_NAMED);
  const rest = hosts.length - named.length;
  return `other sites, ${listOf(rest > 0 ? [...named, `${rest} other host${rest === 1 ? '' : 's'}`] : named)}`;
}

/** What a kind's pages did, after their count: "refused our crawler (HTTP 403)". */
function didWhat(kind: Kind, as: readonly Answer[]): string {
  const one = total(as) === 1;
  const statuses = statusesIn(as);
  switch (kind) {
    case 'refused':
      return `refused our crawler (${statuses})`;
    case 'not_found':
      return `${one ? 'was' : 'were'} not found (${statuses})`;
    case 'server_error':
      return `answered with ${one ? 'a server error' : 'server errors'} (${statuses})`;
    case 'moved':
      return `redirected to ${hostsText(hostsOf(as))} (${statuses})`;
    case 'other':
      return `answered ${statuses}`;
  }
}

const TITLE: Record<Exclude<Kind, 'moved'>, string> = {
  refused: 'This site refused our crawler',
  not_found: 'This site’s pages were not found',
  server_error: 'This site answered with server errors',
  other: 'We could not read this site',
};

/** A check's answers grouped by kind, the kind with the most pages first. */
function byKind(answered: readonly Answer[]): [Kind, Answer[]][] {
  const groups = new Map<Kind, Answer[]>();
  for (const a of answered) groups.set(kindOf(a), [...(groups.get(kindOf(a)) ?? []), a]);
  return [...groups].sort((x, y) => total(y[1]) - total(x[1]));
}

/**
 * The page of a check none of whose pages answered 2xx (`answered`, non-empty): its heading, its
 * "What happened" line and what to do.
 */
export function answeredNotice(answered: readonly Answer[]): {
  title: string;
  line: string;
  next: string;
} {
  const kinds = byKind(answered);
  const n = total(answered);
  const [only] = kinds;
  const detail =
    kinds.length === 1 && only
      ? `${n === 1 ? 'the one page that answered' : `all ${count(n)} pages`} ${didWhat(...only)}`
      : `of the ${count(n)} pages that answered, ${listOf(
          kinds.map(([kind, as]) => `${count(total(as))} ${didWhat(kind, as)}`),
        )}`;
  const line = `What happened: ${detail}, so there is nothing to grade.`;
  if (kinds.length > 1 || !only) {
    return {
      title: 'No page of this site could be read',
      line,
      next: kinds.some(([k]) => k === 'refused') ? REFUSED_NEXT : PLAIN_NEXT,
    };
  }
  const [kind, as] = only;
  if (kind === 'moved') {
    const hosts = hostsOf(as);
    return hosts.length === 1
      ? {
          title: `This site has moved to ${hosts[0]}`,
          line,
          next: `No grade was given. Run the audit on ${hosts[0]}, where it redirects. A new audit is free.`,
        }
      : { title: 'This site redirected to other sites', line, next: PLAIN_NEXT };
  }
  const next =
    kind === 'refused'
      ? REFUSED_NEXT
      : kind === 'not_found'
        ? 'No grade was given. Check that the address is right and that the site is live. A new audit is free.'
        : kind === 'server_error'
          ? 'No grade was given. The site’s server answered with errors; run it again once it answers normally. A new audit is free.'
          : PLAIN_NEXT;
  return { title: TITLE[kind], line, next };
}

/** An audit page whose reads stalled twice (lib/supabase/bounded-fetch.ts): the error boundary's words. */
export const AUDIT_ERROR_TITLE = 'This page did not load in time.';
export const AUDIT_ERROR_LINE =
  'Reading this audit took longer than it should, so we stopped rather than keep you waiting. Nothing about the audit changed.';
/** What the stalled read touched and what it did not (D2's v2-404.html, screen 3). */
export const AUDIT_ERROR_CARD = {
  title: 'What happened',
  rows: [
    { term: 'Where', text: 'Reading the stored result. Your site was not contacted.' },
    { term: 'What was lost', text: 'Nothing. The audit and its result are as they were.' },
    {
      term: 'If it happens again',
      text: 'Email support: the message already carries this page’s address.',
    },
  ],
} as const;
