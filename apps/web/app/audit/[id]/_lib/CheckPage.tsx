import '../../../../styles/v2/tokens.css';
import type { ReactNode } from 'react';
import { AuditEvent, AuditPageProvider } from '../../../../components/v2/screens/result/AuditPage';
import { ResultScreen } from '../../../../components/v2/screens/result/ResultScreen';
import {
  StoppedCrawl,
  type StoppedView,
} from '../../../../components/v2/screens/crawl/StoppedCrawl';
import { dateTimeZoned, hourMinuteZoned } from '../../../../lib/v2/format';
import type { CheckRead } from '../../../../lib/v2/pipeline/public';
import { jobSentence, linesOfJobs } from '../../../../lib/v2/view/jobs';
import type { CrawlCrumb } from '../../../../lib/v2/view/crawl';
import {
  ANONYMOUS_VISIBLE_MS,
  drawsMap,
  partialNotice,
  resultView,
} from '../../../../lib/v2/view/result';
import { DeferredCancel } from '../_crawl/DeferredCancel';
import { LiveCrawl } from '../_crawl/LiveCrawl';
import { ResumeWatch } from '../_crawl/ResumeWatch';
import {
  CANCELLED_COPY,
  FAILURE_COPY,
  FAILURE_NEXT,
  FAILURE_NEXT_BACKOFF,
  FAILURE_TITLE,
  answeredNotice,
  robotsMissCopy,
} from './failure-copy';
import { auditPage, viewOptions, type ReadyCheck } from './page-data';

/** Where a reader of an audit that cannot be read any more starts another. */
const NEW_AUDIT = { label: 'Start a new audit', href: '/' };

/** The result of a ready check, as its overview shows it, its times in `zone`; UTC when null. */
export function resultOf(read: ReadyCheck, zone: string | null = null) {
  const { hrefs, plan } = viewOptions(read);
  return resultView(read.dataset, read.checkId, {
    map: read.map,
    plan,
    segmentHref: hrefs.segment,
    fixHref: hrefs.fix,
    // A stored drawing of a single dot is what the hubs page would draw too: open the whole map.
    mapHref: read.map && !drawsMap(read.map) ? hrefs.map.all : hrefs.map.hubs,
    packeted: read.packeted,
    linksUncounted: read.linksUncounted,
    ...(zone ? { zone } : {}),
  });
}

/** The lines of the page that stands in for a failed or an expired check, its times in `zone`. */
export function noticeOf(read: Extract<CheckRead, { state: 'failed' | 'expired' }>, zone = 'UTC') {
  if (read.state === 'failed') {
    // Every page answered, none with a 2xx: the page says what the site answered, by kind (refused,
    // not found, server errors, moved). Our own back-off at its 429s keeps its own words.
    if (read.reason === 'nothing_read' && read.answered.length > 0 && !read.backoff) {
      const { title, line, next } = answeredNotice(read.answered);
      return { title, lines: [line, `It stopped on ${dateTimeZoned(read.failedAt, zone)}.`, next] };
    }
    // A check that read nothing because its robots.txt could not be used says what was recorded of
    // it. Our own back-off at the site's 429s keeps its own words.
    const readNothing = read.reason === 'nothing_read' || read.reason === 'site_unreachable';
    if (readNothing && read.robots !== null && !read.backoff) {
      const copy = robotsMissCopy(read.robots);
      return {
        title: copy.title,
        lines: [
          `What happened: ${copy.what}.`,
          `It stopped on ${dateTimeZoned(read.failedAt, zone)}.`,
          copy.next,
        ],
      };
    }
    return {
      title: FAILURE_TITLE[read.reason] ?? 'This audit did not finish',
      lines: [
        `What happened: ${read.cancelled ? CANCELLED_COPY : FAILURE_COPY[read.reason]}.`,
        `It stopped on ${dateTimeZoned(read.failedAt, zone)}.`,
        ...(read.backoff
          ? [FAILURE_NEXT_BACKOFF]
          : FAILURE_NEXT[read.reason]
            ? [FAILURE_NEXT[read.reason]!]
            : []),
      ],
    };
  }
  const until = dateTimeZoned(read.expiredAt, zone);
  // `finishedAt` is set for a check that was graded (load-for.ts); one that failed, was cancelled
  // or never ran has no result and no crawl to name.
  return {
    title: read.finishedAt ? 'This result has expired' : 'This audit has expired',
    lines: [
      read.finishedAt
        ? `It was crawled on ${dateTimeZoned(read.finishedAt, zone)} and nobody kept it, so it was visible until ${until}.`
        : `Nobody kept this audit, so it was visible until ${until}.`,
      // The window is the retention the row was written with (ANONYMOUS_VISIBLE_MS); the date above
      // is the row's own expires_at.
      `An audit nobody keeps stays visible for ${ANONYMOUS_VISIBLE_MS / 3_600_000} hours.`,
      'A new audit is free and takes about two minutes. One email keeps the next one.',
    ],
  };
}

/**
 * `result_viewed`'s properties (A-2): the result's variant, the check's reference (never its id),
 * `grade`, the letter the page's headline names (AI readability), or null when it is withheld, and
 * `is_first_check`, whether the site had no check before this one.
 */
export function resultViewedProps(
  read: ReadyCheck,
  data: ReturnType<typeof resultOf>,
  checkRef: string,
): { variant: string; check_ref: string; grade: string | null; is_first_check: boolean } {
  const ai = data.grades[1];
  const own = read.dataset.checks.find((c) => c.id === read.checkId);
  return {
    variant: data.variant,
    check_ref: checkRef,
    grade: ai.withheld ? null : ai.letter,
    is_first_check: (own?.previous_check_id ?? null) === null,
  };
}

/** The partial label of a deferred check's page (R1, owner choice d). */
export const DEFERRED_TITLE = 'This audit is partly done';

/**
 * #299: a continuation that meets a crawler update ends the check with what the earlier crawler read,
 * rather than failing it. The paused page says this can happen; the result page says it did, without
 * saying when: the batch rows show two releases, not whether the update came during the pause.
 */
export const UPDATE_DURING_PAUSE =
  'If our crawler is updated while this audit is paused, it ends with what it has read so far.';
export const CRAWLER_UPDATED =
  'Our crawler was updated while this audit was in progress, so it ended with what was read before the update.';

/**
 * The lines of the page of a deferred check (R1, owner choice d): when the rest resumes, then each
 * job as far as the last run took it, from the progress the check kept. A resume time at or before
 * `now` (the continuation is late) is not given as a time. Times are in `zone`.
 */
export function deferredNoticeOf(
  read: Extract<CheckRead, { state: 'waiting' }>,
  now: number,
  zone = 'UTC',
): { title: string; lines: string[] } {
  const p = deferredParts(read, now, zone);
  return { title: DEFERRED_TITLE, lines: [p.resumes, ...p.jobs, p.update, p.leave] };
}

/** The deferred notice's sentences by what each says, in the notice's order. */
function deferredParts(read: Extract<CheckRead, { state: 'waiting' }>, now: number, zone: string) {
  const clock = (iso: string) => hourMinuteZoned(iso, zone);
  const until = read.deferredUntil;
  const resumes =
    until !== null && Date.parse(until) > now
      ? `The rest resumes at about ${clock(until)}.`
      : 'The rest is resuming shortly.';
  const jobs = read.progress?.jobs;
  return {
    resumes,
    jobs: jobs
      ? linesOfJobs(jobs, clock, true).map(jobSentence)
      : ['What it read so far was not kept, so none is shown here.'],
    update: UPDATE_DURING_PAUSE,
    leave: 'This page shows the rest as it runs. You can leave it and come back.',
  };
}

/**
 * A check that is not running and has no result, as the Running 3 frame draws it (CTO 056, owner
 * green 2026-12-09): the notice's own sentences, each in its place. No map: none is stored for a
 * check that did not finish. Every time is in `zone`, the reader's account's; UTC when signed out.
 */
export function stoppedOf(
  read: Extract<CheckRead, { state: 'waiting' | 'failed' | 'expired' }>,
  now: number,
  zone = 'UTC',
): StoppedView {
  if (read.state === 'waiting') {
    const p = deferredParts(read, now, zone);
    return {
      state: 'deferred',
      host: read.host,
      eyebrow: 'Paused',
      heading: `The audit of ${read.host} is partly done`,
      line: p.resumes,
      counts: read.progress
        ? { pages: read.progress.pages_crawled, links: read.progress.links_found }
        : null,
      card: { title: 'Where each job stopped', list: p.jobs, lines: [p.update], action: null },
      leave: p.leave,
    };
  }
  const notice = noticeOf(read, zone);
  if (read.state === 'failed') {
    // Every failed notice says when it stopped second; that line goes under the heading.
    const [what, stopped, ...next] = notice.lines;
    return {
      state: 'failed',
      host: read.host,
      eyebrow: 'Stopped',
      // The title names the site where it says "this site" (the approved design).
      heading: notice.title.replace(/\bthis site\b/, read.host),
      line: stopped!,
      counts: null,
      // No card heading: its first line already begins "What happened:".
      card: { title: null, list: [], lines: [what!, ...next], action: NEW_AUDIT },
      leave: null,
    };
  }
  const [when, ...rest] = notice.lines;
  return {
    state: 'expired',
    host: read.host,
    eyebrow: 'Expired',
    heading: notice.title,
    line: when!,
    counts: null,
    card: { title: 'What you can do', list: [], lines: rest, action: NEW_AUDIT },
    leave: null,
  };
}

/** A graded check's notice: what was not measured, and that its pause met a crawler update. */
function noticeOfReady(read: ReadyCheck): string | null {
  const parts = [
    partialNotice(read.dataset, read.checkId),
    read.crawlerUpdated ? CRAWLER_UPDATED : null,
  ].filter((x): x is string => x !== null);
  return parts.length ? parts.join(' ') : null;
}

/**
 * A v2 check's overview (CC-22b D4), at `/audit/[id]/overview`: the crawl while it waits or runs,
 * what finished while it is deferred, the result once it is graded, and a notice for one that
 * failed or expired.
 */
export function CheckPage({
  read,
  theme = null,
  now = Date.now(),
  crumb,
  zone = null,
}: {
  read: CheckRead;
  /** The signed-in seat's theme (`sessionTheme`), applied in every state; null for none. */
  theme?: ReactNode;
  /**
   * The breadcrumb for this reader on the running and the stopped page (`sessionCrawlReader`);
   * "Free audit" when absent.
   */
  crumb?: CrawlCrumb;
  /**
   * The time zone of the reader's account, which every time on the page is in (#653); null when signed
   * out, and they are in UTC.
   */
  zone?: string | null;
  /** Milliseconds since the epoch: whether a deferred check's resume time has passed. */
  now?: number;
}) {
  const body = checkBody(read, now, crumb, zone);
  return theme ? (
    <>
      {theme}
      {body}
    </>
  ) : (
    body
  );
}

/**
 * A kept check is read only by a member of its account, so its reader is signed in and the server
 * draws the signed-in header (as `ResultShell` does). For any other check the header looks for a
 * session itself, in the browser (HeaderSlot).
 */
function checkBody(
  read: CheckRead,
  now: number,
  crumb: CrawlCrumb | undefined,
  zone: string | null,
) {
  if (read.state === 'waiting' && read.status === 'deferred') {
    // What finished, labelled partial, with when the rest resumes, and the running page's Cancel
    // control; never the running crawl, whose clock and copy say it is still going. The page is asked
    // for again from the resume time.
    return (
      <>
        <StoppedCrawl
          view={stoppedOf(read, now, zone ?? undefined)}
          cancel={<DeferredCancel checkId={read.checkId} />}
          signedIn={read.kept}
          crumb={crumb}
        />
        <ResumeWatch until={read.deferredUntil} />
      </>
    );
  }
  if (read.state === 'waiting') {
    // The row's stored counts and the step they were read in, drawn until the stream is past them
    // (note 019, issue #618); router.refresh reads them again.
    const stored = read.progress
      ? {
          pages_crawled: read.progress.pages_crawled,
          links_found: read.progress.links_found,
          steps: read.progress.steps,
        }
      : null;
    // Each job's state, count and expected finish, as the pipeline stored them (owner rule R2).
    return (
      <LiveCrawl
        checkId={read.checkId}
        host={read.host}
        stored={stored}
        jobs={read.progress?.jobs ?? null}
        startedAt={read.startedAt}
        {...(read.place !== undefined ? { place: read.place } : {})}
        signedIn={read.kept}
        followUp={!read.kept}
        {...(read.firstResults ? { firstResults: true } : {})}
        {...(zone ? { zone } : {})}
        {...(crumb ? { crumb } : {})}
      />
    );
  }
  if (read.state !== 'ready') {
    return (
      <StoppedCrawl
        view={stoppedOf(read, now, zone ?? undefined)}
        signedIn={read.state === 'failed' ? read.kept : false}
        crumb={crumb}
      />
    );
  }
  const data = resultOf(read, zone);
  const siteId = read.dataset.checks.find((c) => c.id === read.checkId)?.site_id;
  const page = {
    ...auditPage(read.checkId, 'result'),
    // A kept audit is read by a member of the account keeping it: it is theirs to share and export.
    ...(read.kept && siteId ? { report: { siteId, plan: read.plan } } : {}),
  };
  return (
    <AuditPageProvider page={page}>
      <AuditEvent event="result_viewed" props={resultViewedProps(read, data, page.checkRef)} />
      <ResultScreen data={data} notice={noticeOfReady(read)} />
    </AuditPageProvider>
  );
}
