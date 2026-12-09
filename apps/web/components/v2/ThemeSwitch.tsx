'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { THEME_STORE, applyTheme, storedTheme } from './theme-apply';
import type { ThemeChoice } from './theme-choices';
import styles from './ThemeSwitch.module.css';

/**
 * The approved Home file's icons (`home-a-hifi.html`, `.thsw`): a screen, a sun, a moon. A function,
 * not a table of elements, so importing the module builds no JSX.
 */
const icon = (choice: ThemeChoice): ReactNode =>
  ({
    system: (
      <>
        <rect
          x="1.8"
          y="2.5"
          width="12.4"
          height="8.5"
          rx="1.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <path
          d="M5.5 13.8h5M8 11v2.8"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </>
    ),
    light: (
      <>
        <circle cx="8" cy="8" r="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </>
    ),
    dark: (
      <path
        d="M13.2 10.1A5.6 5.6 0 0 1 5.9 2.8a5.6 5.6 0 1 0 7.3 7.3z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    ),
  })[choice];
const ORDER: { value: ThemeChoice; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/**
 * The public theme switch (note 092), drawn in Home's footer only. A click applies the choice and
 * keeps it in this browser under `crawlmouse-theme`, which the root layout reads before a page
 * paints (`lib/theme-boot.ts`). Signed in, the account's `ThemeControl` writes the same key.
 */
export function ThemeSwitch() {
  const [choice, setChoice] = useState<ThemeChoice>('system');

  // The server cannot know this browser's choice; the pressed button follows it once mounted.
  useEffect(() => setChoice(storedTheme() ?? 'system'), []);

  const choose = (next: ThemeChoice) => {
    setChoice(next);
    applyTheme(next);
    try {
      window.localStorage.setItem(THEME_STORE, next);
    } catch {
      // private windows and blocked storage: the choice still applies to this page
    }
  };

  return (
    <div className={styles.thsw} role="group" aria-label="Theme" data-v2-theme-switch="">
      {ORDER.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          aria-label={label}
          title={label}
          aria-pressed={choice === value}
          onClick={() => choose(value)}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            {icon(value)}
          </svg>
        </button>
      ))}
    </div>
  );
}
