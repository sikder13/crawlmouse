'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { TODAY_COPY } from '../../../../lib/v2/copy/agency-today';
import { Button } from '../../Button';
import { useRefresh } from '../../../../lib/use-refresh';
import { VisuallyHidden } from '../../VisuallyHidden';
import shared from '../account/AccountScreen.module.css';
import board from './BoardTable.module.css';

const COPY = TODAY_COPY.look;

/**
 * How long after a look starts the board is read again: soon, for a site with no watched page, and once
 * more when its watched pages, which are read after the answer, have usually been.
 */
export const LOOK_REFRESHES_MS: readonly number[] = [10_000, 40_000];

/**
 * "Check now" on a Today row that is not checked (issue #710), after the row's other control, if it has
 * one. It asks for a look of the site and says what happened: started, not started and why in the
 * route's own words, or no answer.
 *
 * The status region is in the page from the first render, so a screen reader announces what is put into
 * it. Once the look has started the button goes, and focus that was on it moves to that line.
 */
export function LookButton({
  siteId,
  context,
  children,
}: {
  siteId: string;
  /** Read after the label by a screen reader: which row this is. */
  context: string;
  /** The row's other control. */
  children?: ReactNode;
}) {
  const [, refresh] = useRefresh();
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  // Two presses before the next render both see `busy` false.
  const asking = useRef(false);
  const status = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!started) return;
    // The reader may have moved on while the look was being asked for.
    if (document.activeElement === document.body) status.current?.focus();
    const timers = LOOK_REFRESHES_MS.map((ms) => window.setTimeout(refresh, ms));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [started, refresh]);

  const press = async () => {
    if (asking.current) return;
    asking.current = true;
    setBusy(true);
    setRefusal(null);
    try {
      const res = await fetch(`/api/sites/${encodeURIComponent(siteId)}/manual-look`, {
        method: 'POST',
        headers: { accept: 'application/json' },
      });
      const body = (await res.json().catch(() => null)) as {
        started?: unknown;
        message?: unknown;
      } | null;
      if (res.ok && body?.started === true) setStarted(true);
      else
        setRefusal(
          typeof body?.message === 'string' && body.message !== '' ? body.message : COPY.refused,
        );
    } catch {
      setRefusal(COPY.noAnswer);
    } finally {
      asking.current = false;
      setBusy(false);
    }
  };

  return (
    <span className={`${board.look} ${board.keep}`}>
      {children}
      {started ? null : (
        <Button onClick={() => void press()} disabled={busy} busy={busy}>
          {COPY.label}
          <VisuallyHidden>{` ${context}`}</VisuallyHidden>
        </Button>
      )}
      <span
        role="status"
        aria-live="polite"
        ref={status}
        tabIndex={-1}
        className={`${board.said} ${started ? shared.muted : shared.bad}`}
      >
        {started ? COPY.started : refusal}
      </span>
    </span>
  );
}
