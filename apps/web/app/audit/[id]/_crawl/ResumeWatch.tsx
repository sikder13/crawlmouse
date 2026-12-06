'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** How often the page of a deferred check is asked for again once its resume time has come. */
export const RESUME_POLL_MS = 15_000;

/**
 * The page of a deferred check (R1) asks for itself again from `until`, the time its continuation
 * is due, and every RESUME_POLL_MS after: the continuation starts at or shortly after that time,
 * and the page then answers with the running crawl. Before `until` it asks nothing, because nothing
 * runs. A time that has passed, or none, asks at once. It draws nothing.
 */
export function ResumeWatch({ until }: { until: string | null }) {
  const router = useRouter();
  useEffect(() => {
    let every: number | undefined;
    const due = until === null ? 0 : Math.max(0, Date.parse(until) - Date.now());
    const first = window.setTimeout(() => {
      router.refresh();
      every = window.setInterval(() => router.refresh(), RESUME_POLL_MS);
    }, due);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [router, until]);
  return null;
}
