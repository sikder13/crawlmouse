'use client';

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';

type Interval = 'month' | 'year';

/** How long the figures stay faded before they change: the approved file's `setBill` (note 091). */
export const SWAP_MS = 160;

/**
 * The Monthly / Yearly switch, in place. The server renders the page body for both intervals and this
 * shows one; a click on a link marked `data-v2-interval` fades the figures (`fading` on the wrapper),
 * swaps the body after SWAP_MS, and puts the link's address in the bar, with no page load. React
 * reconciles the two bodies in place, so a half-filled form keeps what was typed. Under reduced
 * motion the swap is immediate. Without the script, each link is an ordinary link.
 */
export function IntervalSwap({
  initial,
  month,
  year,
  fading,
  className,
}: {
  initial: Interval;
  month: ReactNode;
  year: ReactNode;
  fading: string;
  className?: string;
}) {
  const [shown, setShown] = useState<Interval>(initial);
  const [fade, setFade] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const link = (e.target as Element).closest?.('a[data-v2-interval]');
    if (!link || !e.currentTarget.contains(link)) return;
    const next = link.getAttribute('data-v2-interval');
    if (next !== 'month' && next !== 'year') return;
    e.preventDefault();
    if (next === shown || timer.current) return;
    const href = link.getAttribute('href');
    const go = () => {
      timer.current = null;
      setShown(next);
      setFade(false);
      if (href) window.history.replaceState(window.history.state, '', href);
    };
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      go();
      return;
    }
    setFade(true);
    timer.current = setTimeout(go, SWAP_MS);
  };

  const cls = [className, fade ? fading : ''].filter(Boolean).join(' ');
  return (
    // The handler reads only clicks that bubble up from the interval links, which are links of
    // their own; the wrapper takes no input.
    <div className={cls || undefined} onClick={onClick}>
      {shown === 'month' ? month : year}
    </div>
  );
}
