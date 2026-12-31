'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useReducer, useRef, useTransition } from 'react';

/** How often a page still being read again is asked to draw what has come. */
export const REDRAW_MS = 1_000;

/**
 * Has the server's page read again (`router.refresh()`), and says whether it is still on its way.
 *
 * The React inside Next 15.5 can miss that a page which arrives in parts has arrived: the new page is
 * in the browser and is not drawn until something else changes on the screen. So while a refresh is on
 * its way this draws its own component again every REDRAW_MS, which makes React look. It asks the
 * server nothing.
 */
export function useRefresh(): [refreshing: boolean, refresh: () => void] {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!refreshing) return;
    const timer = setInterval(redraw, REDRAW_MS);
    return () => clearInterval(timer);
  }, [refreshing]);
  // One function for the component's life, so an effect that names it is not run again.
  const latest = useRef(router);
  latest.current = router;
  const refresh = useCallback(() => start(() => latest.current.refresh()), []);
  return [refreshing, refresh];
}
