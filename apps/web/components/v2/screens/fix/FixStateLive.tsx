'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import posthog from 'posthog-js';
import { track } from '../../../../lib/analytics';
import type { ActionView } from '../../../../lib/v2/view/account-actions';
import type { FixState } from '../../../../lib/v2/view/fix';
import { ActionControl } from '../account/ActionControl';
import { useLive } from '../account/LiveActions';
import { MARK_FAILED, MARK_REFUSED } from '../site/MarkDone';
import { usePageRefresh } from './PageRefresh';

/** How often an open fix page asks for the fix's state while its re-check runs (note 023). */
export const STATE_POLL_MS = 15_000;

const capturing = () => posthog.__loaded && !posthog.has_opted_out_capturing();

type Answer = { state: FixState | null; markable: boolean };

async function readState(href: string): Promise<Answer | null> {
  try {
    const res = await fetch(href, { headers: { accept: 'application/json' } });
    return res.ok ? ((await res.json()) as Answer) : null;
  } catch {
    return null;
  }
}

/**
 * The fix page's line after Mark done and the button itself (journey 6c, note 023), on a kept audit.
 *
 * The press says `live.marking` at once and takes the button away, then sends the mark as JSON. A
 * mark that stands is followed by one read of the fix's state (`live.stateHref`, which reads the fix,
 * its events and the site's checks, none of the audit's edges), whose line is drawn in place; a
 * refusal says why beside the button and puts the line back. While the state says a re-check runs,
 * the page asks again every STATE_POLL_MS, so it reaches the outcome without a reload; the answer that
 * ends the run also asks for the page's server-drawn parts again, so the proof card says it too. A
 * page that is not live (a preview) draws the line it was given and nothing else.
 */
export function FixStateLive({
  initial,
  markable: markableAtFirst,
  live,
  lineClassName,
  actionClassName,
}: {
  initial: FixState | null;
  /** Whether Mark done is offered when the page is drawn (the view's `markDone`). */
  markable: boolean;
  live: {
    stateHref: string;
    marking: string;
    mark: { action: ActionView; fixType: string };
  };
  lineClassName?: string;
  actionClassName?: string;
}) {
  const isLive = useLive();
  const [state, setState] = useState(initial);
  const [markable, setMarkable] = useState(markableAtFirst);
  const [marking, setMarking] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  // Held in a ref, so a new function on a render does not restart the timer below.
  const pageRefresh = usePageRefresh();
  const refresh = useRef(pageRefresh);
  useEffect(() => {
    refresh.current = pageRefresh;
  }, [pageRefresh]);

  const running = isLive && !marking && state?.running === true;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(async () => {
      const answer = await readState(live.stateHref);
      if (answer === null) return;
      setState(answer.state);
      setMarkable(answer.markable);
      if (answer.state?.running !== true) refresh.current();
    }, STATE_POLL_MS);
    return () => clearInterval(timer);
  }, [running, live.stateHref]);

  const submit = async (e: FormEvent<HTMLElement>) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    e.preventDefault();
    setMarking(true);
    setRefused(null);
    let res: Response;
    try {
      const fields = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v)]));
      res = await fetch(form.action, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(fields),
      });
    } catch {
      setRefused(MARK_FAILED);
      setMarking(false);
      return;
    }
    if (!res.ok) {
      setRefused(MARK_REFUSED[res.status] ?? MARK_FAILED);
      setMarking(false);
      return;
    }
    if (capturing()) track('fix_done_confirmed', { type: live.mark.fixType });
    const answer = await readState(live.stateHref);
    if (answer === null) {
      // The mark stands; the page is drawn again from the data, as before the state route.
      window.location.reload();
      return;
    }
    setState(answer.state);
    setMarkable(answer.markable);
    setMarking(false);
  };

  const shown = marking ? { line: live.marking, link: null } : state;
  return (
    <>
      {shown ? (
        <p className={lineClassName} role="status" data-v2-addition="">
          <strong>{shown.line}</strong>
          {shown.link ? (
            <>
              {' '}
              <a href={shown.link.href}>{shown.link.label}</a>
            </>
          ) : null}
        </p>
      ) : null}
      {isLive && markable && !marking ? (
        <div className={actionClassName}>
          <span data-v2-addition="" onSubmit={submit}>
            <ActionControl action={live.mark.action} variant="quiet" />
            {refused ? <span role="alert">{` ${refused}`}</span> : null}
          </span>
        </div>
      ) : null}
    </>
  );
}
