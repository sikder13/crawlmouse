'use client';

import type { Check } from '@crawlmouse/types/v2';
import { jobSentence, linesOfJobs, withPagesRead } from '../../../../lib/v2/view/jobs';
import { hourMinuteZoned } from '../../../../lib/v2/format';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRefresh } from '../../../../components/v2/use-refresh';
import { LiveCrawlScreen } from './FirstResultsCard';
import type { EmailOutcome } from '../../../../components/v2/screens/crawl/EmailAsk';
import { auditHref } from '../../../../lib/v2/view/audit-hrefs';
import {
  liveNotices,
  RECONNECT_LINE_MS,
  type CrawlContext,
  type CrawlCrumb,
} from '../../../../lib/v2/view/crawl';
import { createLiveSource } from './live-source';
import { useCancelCheck } from './use-cancel';

/**
 * The crawl screen of a real check: it follows `GET /api/checks/[id]/stream` and draws what the
 * stream says. Nothing is replayed or estimated: while the server refuses the stream the screen
 * keeps the last state it was sent and says so (LiveCrawl.dom.test.tsx, "a retry the server refuses
 * again leaves the last counts on the screen").
 */
export interface LiveCrawlProps {
  checkId: string;
  /** The site's host, as the check's site row holds it. */
  host: string;
  /**
   * The AI crawlers to list while the check runs. The stream carries no verdict, so without them
   * the screen shows no crawler panel.
   */
  crawlers?: CrawlContext['crawlers'];
  /**
   * The check row's stored counts and steps, as the page last read them (note 019). Drawn when they
   * are ahead of what the stream gave; the page is read again every SILENT_MS while it is silent. The
   * steps come with the counts, or the screen says "Starting" beside pages read (issue #618).
   */
  stored?: Pick<NonNullable<Check['progress']>, 'pages_crawled' | 'links_found' | 'steps'> | null;
  /** When the check started, from its row; null while it is queued. The elapsed time counts from it. */
  startedAt?: string | null;
  /**
   * Each job of the check as the pipeline stored it (owner rule R2): read with the page, so the screen
   * says what each job has done even when no stream arrives. The crawl's page count is the exception:
   * it is the "Pages read" count drawn above, so the two agree (`withPagesRead`).
   */
  jobs?: NonNullable<Check['progress']>['jobs'] | null;
  /**
   * A queued big audit's place in line, as the page last read it. A queued check's stream sends no
   * frame, so the page is read again every SILENT_MS and the place follows the line.
   */
  place?: number | null;
  /** The breadcrumb's first link for this reader (`crawlCrumb`); "Free audit" when absent. */
  crumb?: CrawlCrumb;
  /** The time zone of the reader's account, which every time on the screen is in; UTC when signed out. */
  zone?: string;
  /** The server knows the reader is signed in; otherwise the header reads the session cookie. */
  signedIn?: boolean;
  /**
   * Whether an address left here gets the day-2 follow-up as well: the ask then says so, and the post
   * carries `follow_up`, which is what the route enrolls on.
   */
  followUp?: boolean;
  /** V2_RUNNING_FIRST_RESULTS, as the server read it for this reader (S-643). */
  firstResults?: boolean;
}

/** How long without a frame before the page is read again for the stored count (note 019). */
export const SILENT_MS = 15_000;

/** What the email ask says of the address on a real check: where it goes in this step. */
export const LIVE_EMAIL_DOES = 'We use that address to send you this result, and for nothing else.';

/** The same where the day-2 follow-up is sent too (issue #529): on an audit no account keeps. */
export const LIVE_EMAIL_DOES_FOLLOW_UP =
  'We use that address to send you this result and one follow-up two days later, and for nothing else.';

/** How long after the server refuses a connection the next is tried: doubling, to a minute. */
export const retryDelayMs = (refusals: number): number =>
  Math.min(60_000, 5000 * 2 ** Math.max(0, refusals - 1));

const NO_CRAWLERS: CrawlContext['crawlers'] = [];

export function LiveCrawl({
  checkId,
  host,
  crawlers = NO_CRAWLERS,
  stored = null,
  jobs = null,
  startedAt = null,
  place = null,
  crumb,
  zone = 'UTC',
  signedIn = false,
  followUp = false,
  firstResults = false,
}: LiveCrawlProps) {
  const [, readAgain] = useRefresh();
  // The page is asked again through the latest router, without the stream reopening when it changes.
  const refresh = useRef(readAgain);
  useEffect(() => {
    refresh.current = readAgain;
  }, [readAgain]);
  // It starts from the row's stored counts and steps, so the first frame, and the server's, says what
  // is read and at which step.
  const source = useMemo(() => {
    const s = createLiveSource({ now: () => performance.now() });
    if (stored) s.stored(stored.pages_crawled, stored.links_found, stored.steps);
    return s;
  }, []);
  // When the last frame came, and whether the stored count is what is drawn (note 019).
  const lastFrame = useRef(performance.now());
  // CTO 057.4: whether the stream has given no frame and no accepted connection for longer than
  // RECONNECT_LINE_MS (refused, dropping or silent); until then it is retried without a word.
  const [reconnecting, setReconnecting] = useState(false);
  useEffect(() => {
    if (stored) source.stored(stored.pages_crawled, stored.links_found, stored.steps);
  }, [source, stored]);
  useEffect(() => {
    source.started(startedAt === null ? null : Date.parse(startedAt));
  }, [source, startedAt]);
  // The job lines are the page's, not the stream's (CTO 050): while one is not done, the page is read
  // again every SILENT_MS even when frames keep coming, or a line keeps what the page said at first.
  const jobsOpen = useRef(false);
  jobsOpen.current = jobs !== null && Object.values(jobs).some((j) => j.state !== 'done');
  useEffect(() => {
    let askedAt = -Infinity;
    const watch = window.setInterval(() => {
      if (source.getState().ended !== null) return;
      const now = performance.now();
      setReconnecting(now - lastFrame.current > RECONNECT_LINE_MS);
      if (now - askedAt < SILENT_MS) return;
      if (now - lastFrame.current >= SILENT_MS) {
        askedAt = now;
        refresh.current();
      } else if (jobsOpen.current) {
        askedAt = now;
        refresh.current();
      }
    }, 1000);
    return () => window.clearInterval(watch);
  }, [source]);
  const { onCancel, cancelling, cancelFailed } = useCancelCheck(checkId);
  const state = useSyncExternalStore(source.subscribe, source.getState, source.getState);

  useEffect(() => {
    let stream: EventSource | null = null;
    let retry: number | undefined;
    let refusals = 0;
    let stopped = false;
    // An accepted connection is the stream back, whether or not a frame follows at once.
    const connected = () => {
      lastFrame.current = performance.now();
    };

    const connect = () => {
      const es = new EventSource(`/api/checks/${checkId}/stream`);
      stream = es;
      // A new EventSource sends no Last-Event-ID, so once the server accepts it the run is sent
      // from its beginning and the screen starts over. Until then, and when the server refuses,
      // what is drawn stays. A later open of the same EventSource is the browser's own reconnect,
      // which sends the last id.
      let first = true;
      es.onopen = () => {
        if (first) source.reset();
        first = false;
        connected();
      };
      es.onmessage = (e: MessageEvent<string>) => {
        refusals = 0;
        lastFrame.current = performance.now();
        source.receive(e.data, e.lastEventId);
        if (source.getState().ended === null) return;
        // The check is over: the page now answers this URL with the result, or how it failed.
        es.close();
        refresh.current();
      };
      // The server holds fewer pages than it showed (a batch failed). A new EventSource sends no
      // Last-Event-ID, so the run is sent again from the stored rows, and `onopen` starts over. The
      // row this page read may hold the count that was too high, so it is read again as well.
      es.addEventListener('restart', () => {
        es.close();
        source.interrupted();
        source.forgetStored();
        refresh.current();
        connect();
      });
      es.onerror = () => {
        source.interrupted();
        // Still connecting: the browser is reconnecting by itself, with its last event id.
        if (es.readyState !== EventSource.CLOSED) return;
        // The server refused. The page is asked again once (the check may be kept, over or gone),
        // and the stream is tried again after a wait.
        es.close();
        if (stopped) return;
        refusals++;
        if (refusals === 1) refresh.current();
        retry = window.setTimeout(connect, retryDelayMs(refusals));
      };
    };
    connect();
    const clock = window.setInterval(() => source.tick(), 1000);
    return () => {
      stopped = true;
      stream?.close();
      window.clearTimeout(retry);
      window.clearInterval(clock);
    };
  }, [checkId, source]);

  const sendEmail = useCallback(
    async (email: string): Promise<EmailOutcome> => {
      const res = await fetch(`/api/checks/${checkId}/notify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(followUp ? { email, follow_up: true } : { email }),
      });
      if (res.ok) return 'stored';
      if (res.status === 409) return 'ended';
      if (res.status === 429) return 'limited';
      return 'failed';
    },
    [checkId, followUp],
  );

  // A refresh hands a new crumb object with the same words: the context changes only when they do.
  const crumbLabel = crumb?.label;
  const crumbHref = crumb?.href;
  const context = useMemo<CrawlContext>(
    () => ({
      domain: host,
      crawlers,
      ...(crumbLabel !== undefined && crumbHref !== undefined
        ? { crumb: { label: crumbLabel, href: crumbHref } }
        : {}),
    }),
    [host, crawlers, crumbLabel, crumbHref],
  );
  return (
    <LiveCrawlScreen
      source={source}
      context={context}
      resultHref={auditHref(checkId)}
      firstResults={firstResults ? { pagesTotal: jobs?.crawl.total ?? null } : null}
      live={{
        onCancel,
        cancelling,
        sendEmail,
        emailDoes: followUp ? LIVE_EMAIL_DOES_FOLLOW_UP : LIVE_EMAIL_DOES,
        // In line the stream has nothing to send: its silence is not a lost connection.
        notices: liveNotices(state, {
          reconnecting: reconnecting && place === null,
          cancelFailed,
        }),
        jobs: jobs
          ? linesOfJobs(withPagesRead(jobs, state.pages_crawled), (iso) =>
              hourMinuteZoned(iso, zone),
            ).map(jobSentence)
          : [],
        startedAt,
        zone,
        place,
        signedIn,
      }}
    />
  );
}
