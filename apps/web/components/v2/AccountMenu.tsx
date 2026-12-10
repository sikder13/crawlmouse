'use client';

import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { SignOutForm } from '../auth/SignOutForm';
import { SIGN_OUT } from './AccountShell';
import styles from './AccountMenu.module.css';

/** The header's account menu entries, in order, before Log out. */
export const ACCOUNT_MENU_SETTINGS = { label: 'Settings', href: '/settings' } as const;

export interface AccountMenuProps {
  /** Where Dashboard goes: the header's entry button's href. */
  dashboardHref: string;
  /** The reader's address, where the browser knows it; the button shows a person icon without it. */
  email?: string | null;
  /** The plan line the rail shows ("Pro trial · 8 days left"), where known. */
  planLine?: string | null;
  /** Whether Settings is offered: /settings is served only with V2_CHECKS_PUBLIC (the caller's flag). */
  settings?: boolean;
}

/**
 * The signed-in public header's account button: a round button with the first letter of the
 * reader's address, opening a menu of Dashboard, Settings and Log out (the rail's own sign-out
 * form), under the address and the plan line when they are known. Escape closes it and returns
 * focus to the button; ArrowUp and ArrowDown move through its items; a press outside closes it.
 */
export function AccountMenu({
  dashboardHref,
  email = null,
  planLine = null,
  settings = true,
}: AccountMenuProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const items = () =>
    [...(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])] as HTMLElement[];

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const press = (e: Event) => {
      if (e.target instanceof Node && root.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', press);
    return () => document.removeEventListener('pointerdown', press);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (!open) return;
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    if (!open) {
      setOpen(true);
      return;
    }
    const all = items();
    if (all.length === 0) return;
    const at = all.indexOf(document.activeElement as HTMLElement);
    const step = e.key === 'ArrowDown' ? 1 : -1;
    const next =
      at === -1 ? (step === 1 ? 0 : all.length - 1) : (at + step + all.length) % all.length;
    all[next]!.focus();
  };

  const onBlur = (e: FocusEvent) => {
    const next = e.relatedTarget;
    if (next instanceof Node && !root.current?.contains(next)) setOpen(false);
  };

  const letter = email ? email.trim().charAt(0).toUpperCase() : '';
  return (
    <div
      ref={root}
      className={styles.menu}
      data-v2-account-menu=""
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    >
      <button
        ref={button}
        type="button"
        className={styles.trigger}
        aria-label="Account"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {letter ? (
          <span aria-hidden="true">{letter}</span>
        ) : (
          <svg className={styles.person} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <circle cx="8" cy="5.5" r="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path
              d="M2.5 14.5c0-3 2.5-4.5 5.5-4.5s5.5 1.5 5.5 4.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
          </svg>
        )}
      </button>
      <div id={id} className={styles.panel} hidden={!open}>
        {email || planLine ? (
          // The reader's address: kept out of autocapture and replay.
          <div className={`${styles.who} ph-no-capture`} data-ph-mask="">
            {email ? <span className={styles.email}>{email}</span> : null}
            {planLine ? <span className={styles.plan}>{planLine}</span> : null}
          </div>
        ) : null}
        <ul ref={list} role="menu" aria-label="Account" className={styles.list}>
          <li role="none">
            <a role="menuitem" href={dashboardHref} className={styles.item}>
              Dashboard
            </a>
          </li>
          {settings ? (
            <li role="none">
              <a role="menuitem" href={ACCOUNT_MENU_SETTINGS.href} className={styles.item}>
                {ACCOUNT_MENU_SETTINGS.label}
              </a>
            </li>
          ) : null}
          <li role="none">
            <SignOutForm className={styles.form}>
              <button type="submit" role="menuitem" className={styles.item}>
                {SIGN_OUT}
              </button>
            </SignOutForm>
          </li>
        </ul>
      </div>
    </div>
  );
}
