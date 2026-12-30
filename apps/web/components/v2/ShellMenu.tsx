'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './AccountShell.module.css';

const OPEN = 'Open the menu';
const CLOSE = 'Close the menu';

/**
 * The top bar's menu button, drawn under 1024px only, where the rail is not. Without script it is a link to the rail,
 * whose `:target` rule shows it, so the rail's links are reachable before and without hydration.
 * It stays a link once hydrated (Enter opens it, as a link), so the markup never changes under the
 * reader. With script it toggles the frame's `data-menu`: opening moves focus to the page the reader is on,
 * and Escape or the button closes it with focus back on the button (d1 _shared.md, "At 390").
 */
export function ShellMenu({ railId }: { railId: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const frame = button.current?.closest<HTMLElement>('[data-v2-account-shell]');
    if (!frame) return;
    if (!open) {
      frame.removeAttribute('data-menu');
      return;
    }
    frame.setAttribute('data-menu', 'open');
    const rail = document.getElementById(railId);
    const here =
      rail?.querySelector<HTMLElement>('a[aria-current]') ?? rail?.querySelector<HTMLElement>('a');
    here?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    // A rail link changes page without reloading the document, so the menu closes itself: the link
    // to the page the reader is already on would otherwise leave it open over that page.
    const onRail = (e: MouseEvent) => {
      if ((e.target as Element).closest('a')) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    rail?.addEventListener('click', onRail);
    return () => {
      document.removeEventListener('keydown', onKey);
      rail?.removeEventListener('click', onRail);
    };
  }, [open, railId]);

  return (
    <a
      ref={button}
      href={`#${railId}`}
      className={styles.menuButton}
      data-v2-menu-button=""
      aria-label={open ? CLOSE : OPEN}
      aria-controls={railId}
      aria-expanded={open}
      onClick={(e) => {
        e.preventDefault();
        // Closing leaves focus on the button, whichever way the click arrived.
        if (open) e.currentTarget.focus();
        setOpen(!open);
      }}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
        <path
          d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    </a>
  );
}
