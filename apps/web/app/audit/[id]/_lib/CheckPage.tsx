import '../../../../styles/v2/tokens.css';
import type { ReactNode } from 'react';
import { AuditEvent, AuditPageProvider } from '../../../../components/v2/screens/result/AuditPage';
import { ResultScreen } from '../../../../components/v2/screens/result/ResultScreen';
import { AuditNotice } from '../../../../components/v2/screens/result/ResultStates';
import { dateTimeUtc } from '../../../../lib/v2/format';
import type { CheckRead } from '../../../../lib/v2/pipeline/public';
import { partialNotice, resultView } from '../../../../lib/v2/view/result';
import { LiveCrawl } from '../_crawl/LiveCrawl';
import {
  FAILURE_COPY,
  FAILURE_NEXT,
  FAILURE_NEXT_BACKOFF,
  FAILURE_TITLE,
  robotsMissCopy,
} from './failure-copy';
import { auditPage, viewOptions, type ReadyCheck } from './page-data';

/** Where a reader of an audit that cannot be read any more starts another. */
const NEW_AUDIT = { label: 'Start a new audit', href: '/' };

/** The result of a ready check, as its overview shows it. */
export function resultOf(read: ReadyCheck) {
  const { hrefs, plan } = viewOptions(read);
  return resultView(read.dataset, read.checkId, {
    map: read.map,
    plan,
    segmentHref: hrefs.segment,
    fixHref: hrefs.fix,
    mapHref: hrefs.map.hubs,
  });
}

/** The lines of the page that stands in for a failed or an expired check. */
export function noticeOf(read: Extract<CheckRead, { state: 'failed' | 'expired' }>) {
  if (read.state === 'failed') {
    // A check that read nothing because its robots.txt could not be used says what was recorded of
    // it. Our own back-off at the site's 429s keeps its own words.
    const readNothing = read.reason === 'nothing_read' || read.reason === 'site_unreachable';
    if (readNothing && read.robots !== null && !read.backoff) {
      const copy = robotsMissCopy(read.robots);
      return {
        title: copy.title,
        lines: [
          `What happened: ${copy.what}.`,
          `It stopped on ${dateTimeUtc(read.failedAt)}.`,
          copy.next,
        ],
      };
    }
    return {
      title: FAILURE_TITLE[read.reason] ?? 'This audit did not finish',
      lines: [
        `What happened: ${FAILURE_COPY[read.reason]}.`,
        `It stopped on ${dateTimeUtc(read.failedAt)}.`,
        ...(read.backoff
          ? [FAILURE_NEXT_BACKOFF]
          : FAILURE_NEXT[read.reason]
            ? [FAILURE_NEXT[read.reason]!]
            : []),
      ],
    };
  }
  const until = dateTimeUtc(read.expiredAt);
  // `finishedAt` is set for a check that was graded (load-for.ts); one that failed, was cancelled
  // or never ran has no result and no crawl to name.
  return {
    title: read.finishedAt ? 'This result has expired' : 'This audit has expired',
    lines: [
      read.finishedAt
        ? `It was crawled on ${dateTimeUtc(read.finishedAt)} and nobody kept it, so it was visible until ${until}.`
        : `Nobody kept this audit, so it was visible until ${until}.`,
      'A new audit is free and takes about two minutes. One email keeps the next one.',
    ],
  };
}

/**
 * A v2 check's overview (CC-22b D4), at `/audit/[id]/overview`: the crawl while it waits or runs,
 * the result once it is graded, and a notice for one that failed or expired.
 */
export function CheckPage({
  read,
  theme = null,
}: {
  read: CheckRead;
  /** The signed-in seat's theme (`sessionTheme`), applied in every state; null for none. */
  theme?: ReactNode;
}) {
  const body = checkBody(read);
  return theme ? (
    <>
      {theme}
      {body}
    </>
  ) : (
    body
  );
}

function checkBody(read: CheckRead) {
  if (read.state === 'waiting') {
    // The row's stored counts, drawn when the stream goes silent (note 019); router.refresh reads
    // them again.
    const stored = read.progress
      ? { pages_crawled: read.progress.pages_crawled, links_found: read.progress.links_found }
      : null;
    // Each job's state, count and expected finish, as the pipeline stored them (owner rule R2).
    return (
      <LiveCrawl
        checkId={read.checkId}
        host={read.host}
        stored={stored}
        jobs={read.progress?.jobs ?? null}
        startedAt={read.startedAt}
      />
    );
  }
  if (read.state !== 'ready') {
    return <AuditNotice domain={read.host} {...noticeOf(read)} action={NEW_AUDIT} />;
  }
  const data = resultOf(read);
  const page = auditPage(read.checkId, 'result');
  return (
    <AuditPageProvider page={page}>
      <AuditEvent
        event="result_viewed"
        props={{ variant: data.variant, check_ref: page.checkRef }}
      />
      <ResultScreen data={data} notice={partialNotice(read.dataset, read.checkId)} />
    </AuditPageProvider>
  );
}
