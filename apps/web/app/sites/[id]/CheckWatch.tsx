'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** How often the site's page is asked for again while a check of the site is under way. */
export const CHECK_POLL_MS = 10_000;

/**
 * The site's page asks for itself again every CHECK_POLL_MS, so a check asked for with "Run a check
 * now" moves on, and its result shows, without a reload. The page mounts it while a check of the
 * site is under way and leaves it out once none is, which ends the asking. `until` is when a
 * deferred check resumes: before then nothing moves, so nothing is asked. A hidden tab asks nothing
 * and asks once as it is shown again. It draws nothing.
 */
export function CheckWatch({ until }: { until: string | null }) {
  const router = useRouter();
  useEffect(() => {
    const due = until === null ? 0 : Date.parse(until);
    const ask = () => {
      if (document.visibilityState !== 'hidden' && Date.now() >= due) router.refresh();
    };
    const every = window.setInterval(ask, CHECK_POLL_MS);
    document.addEventListener('visibilitychange', ask);
    return () => {
      window.clearInterval(every);
      document.removeEventListener('visibilitychange', ask);
    };
  }, [router, until]);
  return null;
}
