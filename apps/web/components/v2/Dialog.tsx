'use client';

import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Button } from './Button';
import { Heading } from './Heading';
import styles from './Dialog.module.css';

/**
 * A modal over the page. Its parent renders it to open it and stops rendering it to close it, which
 * `onClose` asks for: the Close button, Escape and a press outside the panel. The browser's own
 * modal dialog keeps focus inside and gives it back to the control that opened it.
 */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    // Closed before it leaves the page, so the browser returns focus.
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles.panel}>
        <div id={titleId}>
          <Heading level={2} size="s">
            {title}
          </Heading>
        </div>
        {children}
        <div className={styles.close}>
          <Button variant="quiet" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </dialog>
  );
}
