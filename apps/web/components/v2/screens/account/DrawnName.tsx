'use client';

import { useSyncExternalStore } from 'react';
import styles from './Monitoring.module.css';

/** The widths where the Monitoring table stacks and draws no header row: Monitoring.module.css's. */
export const STACKED = '(max-width: 999px)';

function subscribe(changed: () => void) {
  const query = window.matchMedia?.(STACKED);
  query?.addEventListener('change', changed);
  return () => query?.removeEventListener('change', changed);
}
const stacked = () => window.matchMedia?.(STACKED).matches ?? false;

/**
 * A column's name as the header row draws it. Where the table stacks, the stylesheet clips it out of
 * sight and the screen-reader copy beside it is read, so this one leaves the accessibility tree. CSS
 * can only do that by taking the text out of the page, so the attribute follows the width here.
 */
export function DrawnName({ children }: { children: string }) {
  const hidden = useSyncExternalStore(subscribe, stacked, () => false);
  return (
    <span className={styles.drawnName} aria-hidden={hidden || undefined}>
      {children}
    </span>
  );
}
