'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckNowProvider } from '@/components/v2/screens/site/CheckNow';
import { useRefresh } from '@/components/v2/use-refresh';
import type { SiteCheckStatus } from '@/lib/v2/view/first-check';
import { OpenAtHash } from './OpenAtHash';

/** The least time between two questions about the site's check while it is under way. */
export const CHECK_POLL_MS = 10_000;
/** How many times the page is loaded, CHECK_POLL_MS apart, for a check that ended while it shows it. */
export const CHECK_LOADS = 3;

/** The status address's answer, or null when it did not give one. */
async function askStatus(siteId: string, signal: AbortSignal): Promise<SiteCheckStatus | null> {
  try {
    const res = await fetch(`/api/sites/${siteId}/status`, { cache: 'no-store', signal });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<SiteCheckStatus> | null;
    return typeof body?.now === 'string' && body.check !== undefined
      ? { now: body.now, check: body.check }
      : null;
  } catch {
    return null;
  }
}

/**
 * Keeps the site's page current while a check of the site is under way (issues #519 and #582). It
 * asks the status address where the check is, at most once every CHECK_POLL_MS, and hands the answer
 * to the heads under it (`CheckNow`). Once that check is no longer under way it loads the page again,
 * which shows the result or the failure, and asks no more about it; a load that does not come is made
 * again, CHECK_LOADS in all. A question that fails is asked again at the next interval, and does not
 * load the page.
 *
 * `check` is the check under way when the page was built at `readAt`, or null, which asks nothing;
 * `until` is when a deferred check resumes: before then nothing moves, so nothing is asked. A hidden
 * tab asks nothing, and asks once it is shown again.
 */
export function CheckWatch({
  siteId,
  check,
  readAt,
  children,
}: {
  siteId: string;
  check: { id: string; until: string | null } | null;
  readAt: string;
  children: ReactNode;
}) {
  const [, refresh] = useRefresh();
  const [status, setStatus] = useState<SiteCheckStatus | null>(null);
  // Kept from one check to the next, so a check that follows another is not asked about sooner.
  const askedAt = useRef<number | null>(null);
  const checkId = check?.id ?? null;
  const until = check?.until ?? null;

  useEffect(() => {
    if (checkId === null) return;
    let due = until === null ? 0 : Date.parse(until);
    let timer: number | undefined;
    let asking: AbortController | null = null;
    let over = false;
    // The page itself has just said where the check is.
    askedAt.current ??= Date.now();

    const next = () => Math.max((askedAt.current ?? 0) + CHECK_POLL_MS, due);
    const wait = () => {
      window.clearTimeout(timer);
      const ms = Math.min(Math.max(next() - Date.now(), 0), CHECK_POLL_MS);
      timer = window.setTimeout(tick, ms);
    };
    // The page that comes shows no such check, and this ends with it.
    const load = (left: number) => {
      refresh();
      if (left > 1) timer = window.setTimeout(() => load(left - 1), CHECK_POLL_MS);
    };
    const ask = async () => {
      askedAt.current = Date.now();
      const request = new AbortController();
      asking = request;
      // One question at a time: one with no answer by the next interval is given up.
      const late = window.setTimeout(() => request.abort(), CHECK_POLL_MS);
      const answer = await askStatus(siteId, request.signal);
      window.clearTimeout(late);
      if (over) return;
      asking = null;
      if (answer && answer.check?.id !== checkId) {
        over = true;
        load(CHECK_LOADS);
        return;
      }
      if (answer?.check) {
        setStatus(answer);
        due = answer.check.deferred_until === null ? 0 : Date.parse(answer.check.deferred_until);
      }
      wait();
    };
    const tick = () => {
      // Shown again, the tab ticks at once (below), so a hidden one needs no timer.
      if (over || asking !== null || document.visibilityState === 'hidden') return;
      if (Date.now() < next()) wait();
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
  }, [refresh, siteId, checkId, until]);

  // A page built after the answer knows more than it.
  const newer = status !== null && Date.parse(status.now) >= Date.parse(readAt);
  return (
    <CheckNowProvider value={newer ? status : null}>
      <OpenAtHash />
      {children}
    </CheckNowProvider>
  );
}
