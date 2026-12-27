'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { PlacesProvider } from '@/components/v2/screens/account/InLine';
import { askStatus, CHECK_POLL_MS } from '@/components/v2/screens/site/site-status';

/**
 * Keeps the dashboard's places in line current (issue #588). It asks each waiting site's status
 * address and hands the numbers to the row and the top message under it. The sites are asked
 * together, so their numbers are of one moment, and once every CHECK_POLL_MS for each of them, so an
 * account with many waiting sites asks no more often than a site page does.
 *
 * When a check has left the line the page is loaded again, which shows what it does now. A question
 * that fails changes nothing and is asked again. A hidden tab asks nothing until it is shown.
 */
export function LineWatch({
  checks,
  readAt,
  children,
}: {
  checks: readonly { siteId: string; checkId: string }[];
  /** When the page was built: an answer older than it is not shown. */
  readAt: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const [latest, setLatest] = useState<Record<string, { at: string; place: number }>>({});
  // A string, so a page built again with the same checks does not start the wait over.
  const watched = checks.map((c) => `${c.siteId} ${c.checkId}`).join(',');

  useEffect(() => {
    if (watched === '') return;
    const waiting = watched.split(',').map((pair) => {
      const [siteId, checkId] = pair.split(' ');
      return { siteId: siteId!, checkId: checkId! };
    });
    const every = CHECK_POLL_MS * waiting.length;
    // The page itself has just said the places.
    let askedAt = Date.now();
    let timer: number | undefined;
    let asking: AbortController | null = null;
    let over = false;

    const wait = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(tick, Math.max(askedAt + every - Date.now(), 0));
    };
    const ask = async () => {
      askedAt = Date.now();
      const request = new AbortController();
      asking = request;
      const late = window.setTimeout(() => request.abort(), CHECK_POLL_MS);
      const answers = await Promise.all(waiting.map((c) => askStatus(c.siteId, request.signal)));
      window.clearTimeout(late);
      if (over) return;
      asking = null;
      const places: typeof latest = {};
      let left = false;
      answers.forEach((a, i) => {
        if (a === null) return;
        const { checkId } = waiting[i]!;
        if (a.check?.id === checkId && a.place !== undefined)
          places[checkId] = { at: a.now, place: a.place };
        else left = true;
      });
      setLatest((before) => ({ ...before, ...places }));
      if (left) router.refresh();
      wait();
    };
    const tick = () => {
      if (over || asking !== null || document.visibilityState === 'hidden') return;
      if (Date.now() < askedAt + every) wait();
      else void ask();
    };

    wait();
    document.addEventListener('visibilitychange', tick);
    return () => {
      over = true;
      window.clearTimeout(timer);
      asking?.abort();
      document.removeEventListener('visibilitychange', tick);
    };
  }, [router, watched]);

  const places = Object.fromEntries(
    Object.entries(latest)
      .filter(([, a]) => Date.parse(a.at) >= Date.parse(readAt))
      .map(([id, a]) => [id, a.place]),
  );
  return <PlacesProvider value={places}>{children}</PlacesProvider>;
}
