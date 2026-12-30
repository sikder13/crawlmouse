'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, type ButtonSize, type ButtonVariant } from '../../Button';
import { track } from '../../../../lib/analytics';
import { useAuditPage } from '../result/AuditPage';
import styles from './SegmentScreen.module.css';

/** A-2 — what a copied fix is, for `fix_copied {type, fix_id, surface}`. */
export interface CopiedFix {
  type: 'prompt';
  /** The fix's id; null where the page does not name one. */
  fix_id: string | null;
  /** The page it was copied on. */
  surface: 'result' | 'segment' | 'fix_page';
}

/** How long the "Copied" notice stays before the status region empties again. */
const NOTICE_MS = 3000;

/**
 * A button that copies `text` (a fix packet, a raw response) and says so in a status region.
 * Where the clipboard API is missing or refuses, it says so rather than pretending.
 */
export function CopyText({
  text,
  children,
  ariaLabel,
  variant = 'quiet',
  size = 'sm',
  fix,
  onCopied,
}: {
  text: string;
  children: string;
  /** The accessible name where the words shown are short; it begins with them. */
  ariaLabel?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** A fix's packet: a copy that succeeds on an audit page sends one `fix_copied` (A-2). */
  fix?: CopiedFix;
  /** S-13: called after a copy that succeeded. */
  onCopied?: () => void;
}) {
  const page = useAuditPage();
  const [notice, setNotice] = useState('');
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const say = (words: string) => {
    setNotice(words);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(''), NOTICE_MS);
  };

  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error('no clipboard API');
      await navigator.clipboard.writeText(text);
      say('Copied');
      onCopied?.();
      if (fix && page) {
        // The fix page's packet names no id; the page's own address does (`/audit/<id>/fix/<fixId>`).
        const fromPath = /\/fix\/([^/?#]+)$/.exec(window.location.pathname)?.[1] ?? null;
        track('fix_copied', { ...fix, fix_id: fix.fix_id ?? fromPath });
      }
    } catch {
      say('This browser did not allow copying; select the text to copy it.');
    }
  };

  return (
    <>
      <Button variant={variant} size={size} ariaLabel={ariaLabel} onClick={() => void copy()}>
        {children}
      </Button>
      <span role="status" className={styles.notice}>
        {notice}
      </span>
    </>
  );
}
