'use client';

import { useEffect, useRef } from 'react';

/** How far the page scrolls before the bar draws its bottom rule: the file's `.scrolled`, past 8px. */
export const SCROLLED_PAST = 8;

/**
 * Marks the header it sits in with `data-scrolled` while the page is scrolled past SCROLLED_PAST, so
 * the stylesheet can draw the bar's bottom rule. It renders a hidden span and nothing else.
 */
export function HeaderScroll() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const header = ref.current?.closest('header');
    if (!header) return;
    const mark = () => header.toggleAttribute('data-scrolled', window.scrollY > SCROLLED_PAST);
    mark();
    window.addEventListener('scroll', mark, { passive: true });
    return () => window.removeEventListener('scroll', mark);
  }, []);
  return <span ref={ref} hidden />;
}
