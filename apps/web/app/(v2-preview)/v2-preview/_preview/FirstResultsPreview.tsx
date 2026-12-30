'use client';

import { useState } from 'react';
import type { FirstResults } from '../../../../lib/v2/first-results';
import type { ProgressEvent } from '../../../../lib/v2/progress';
import { LiveCrawlScreen } from '../../../audit/[id]/_crawl/FirstResultsCard';
import { LIVE_EMAIL_DOES } from '../../../audit/[id]/_crawl/LiveCrawl';
import { createLiveSource } from '../../../audit/[id]/_crawl/live-source';

/** A clock that stands still, so the screen is the same at each opening. */
const STOPPED = { now: () => 0 };

/** The live running screen with these messages received and no more to come. */
export function FirstResultsPreview({
  host,
  events,
  results,
  pagesTotal,
}: {
  host: string;
  events: ProgressEvent[];
  results: FirstResults;
  pagesTotal: number | null;
}) {
  const [source] = useState(() => {
    const s = createLiveSource(STOPPED, STOPPED);
    events.forEach((e, i) => s.receive(JSON.stringify(e), i === events.length - 1 ? '1' : ''));
    s.receive(JSON.stringify(results), '1');
    return s;
  });
  const [context] = useState({ domain: host, crawlers: [] });
  return (
    <LiveCrawlScreen
      source={source}
      context={context}
      resultHref="/v2-preview/screens/result"
      firstResults={{ pagesTotal }}
      live={{
        onCancel: () => undefined,
        cancelling: false,
        sendEmail: async () => 'stored',
        emailDoes: LIVE_EMAIL_DOES,
        notices: [],
        jobs: [],
        startedAt: null,
        place: null,
        signedIn: false,
      }}
    />
  );
}
