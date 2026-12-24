'use client';

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from 'react';
import { VisuallyHidden } from '../../VisuallyHidden';
import styles from './RowMenu.module.css';

/** The panel's distance from its button, and from the window's edges. */
const GAP = 6;
const EDGE = 8;

/**
 * A table row's actions behind one button: a disclosure, as the header's NavMenu is, so Tab moves
 * through the actions. Escape, a press outside and focus moving outside close it. The panel is
 * placed against the window (`position: fixed`), since the table's scroll region would cut it off.
 */
export function RowMenu({
  label,
  context,
  items,
}: {
  label: string;
  /** Names the row for a screen reader: "for example.com". */
  context: string;
  items: { key: string; control: ReactNode }[];
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLUListElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const b = button.current!.getBoundingClientRect();
      const { width, height } = panel.current!.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      // Its right edge on the button's; its left edge there where that would leave the window.
      const left = b.right - width < EDGE ? b.left : b.right - width;
      const below = b.bottom + GAP;
      const above = b.top - GAP - height;
      const top = below + height > clientHeight - EDGE && above >= EDGE ? above : below;
      panel.current!.style.left = `${Math.max(EDGE, Math.min(left, clientWidth - width - EDGE))}px`;
      panel.current!.style.top = `${top}px`;
    };
    place();
    // Captured, so the table's own sideways scroll moves it too.
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const press = (e: Event) => {
      if (e.target instanceof Node && root.current?.contains(e.target)) return;
      setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const active = document.activeElement;
      const lost = !active || active === document.body || Boolean(root.current?.contains(active));
      setOpen(false);
      if (lost) button.current?.focus();
    };
    document.addEventListener('pointerdown', press);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', press);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const onBlur = (e: FocusEvent) => {
    const next = e.relatedTarget;
    if (next instanceof Node && !root.current?.contains(next)) setOpen(false);
  };

  return (
    <div
      ref={root}
      className={open ? `${styles.menu} ${styles.open}` : styles.menu}
      data-v2-row-actions=""
      onBlur={onBlur}
    >
      <button
        ref={button}
        type="button"
        className={styles.trigger}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {label}
        <VisuallyHidden>{` ${context}`}</VisuallyHidden>
        <svg className={styles.chevron} viewBox="0 0 10 6" aria-hidden="true" focusable="false">
          <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      <ul ref={panel} id={id} className={styles.panel} hidden={!open}>
        {items.map((i) => (
          <li key={i.key}>{i.control}</li>
        ))}
      </ul>
    </div>
  );
}
