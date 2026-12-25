'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../Button';
import styles from './CrawlScreen.module.css';

/** The Cancel control's words: the running page's and the deferred page's (R1). */
export const CANCEL = 'Cancel this audit';
export const CANCEL_ASK = 'Cancel this audit?';
export const CANCEL_YES = 'Yes, cancel';
export const CANCEL_NO = 'Keep the audit';

/**
 * Cancel, asked once more in place: the first press asks, and `onCancel` is called by "Yes, cancel".
 * "Keep the audit" and Escape put the first button back. Focus follows the change: to "Keep the
 * audit" as the question opens, and back to Cancel when the audit is kept.
 */
export function CancelControl({
  onCancel,
  cancelling,
  children = CANCEL,
}: {
  onCancel(): void;
  cancelling: boolean;
  /** The first button's label, when it is laid out in a box of its own. */
  children?: ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    // Not on mount: only a press moves focus. The last button is the one to land on in both states.
    if (asking || opened.current) {
      box.current?.querySelector<HTMLButtonElement>('button:last-of-type')?.focus();
    }
    opened.current = asking;
  }, [asking]);

  if (!asking) {
    return (
      <span ref={box} className={styles.cancel}>
        <Button variant="quiet" size="sm" onClick={() => setAsking(true)} disabled={cancelling}>
          {children}
        </Button>
      </span>
    );
  }
  return (
    <span
      ref={box}
      className={styles.cancel}
      role="group"
      aria-label={CANCEL_ASK}
      data-v2-cancel-ask=""
      onKeyDown={(e) => {
        if (e.key === 'Escape') setAsking(false);
      }}
    >
      <span className={styles.cancelAsk}>{CANCEL_ASK}</span>
      <Button
        variant="quiet"
        size="sm"
        onClick={() => {
          setAsking(false);
          onCancel();
        }}
      >
        {CANCEL_YES}
      </Button>
      <Button variant="quiet" size="sm" onClick={() => setAsking(false)}>
        {CANCEL_NO}
      </Button>
    </span>
  );
}
