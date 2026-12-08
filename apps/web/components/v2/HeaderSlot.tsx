'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from './Button';
import { LOG_IN } from './footer-links';
import { ACCOUNT_NAV } from '../../lib/v2/view/account-actions';
import { hasSessionCookie } from '../../lib/v2/session-header';
import styles from './HeaderSlot.module.css';

/** The signed-in shell's first rail entry (Sites, the dashboard), offered in place of Log in. */
export const SIGNED_IN_ENTRY = ACCOUNT_NAV[0];

export interface HeaderSlotProps {
  /**
   * A page rendered per request passes the server's answer (Pricing). A prerendered page leaves it
   * out, and the slot reads the session cookie in the browser (`hasSessionCookie`), a hint that
   * `/dashboard` checks.
   */
  signedIn?: boolean;
  /** Drawn after Log in for a reader with no session: Home's sign-up button. */
  signup?: ReactNode;
}

/**
 * The public header's right-hand slot (note 087): Log in for a reader with no session, the
 * account's first entry for one with a session. Both states share one grid cell, so the slot is as
 * wide as the wider of them whichever is shown, and nothing moves when it resolves. Until then the
 * signed-in state is a placeholder whose label comes from CSS, so the server's HTML holds the
 * signed-out header and no link to the dashboard. Where the server already knows the reader is
 * signed in, nothing resolves later, and the signed-out state is not drawn at all.
 */
export function HeaderSlot({ signedIn = false, signup }: HeaderSlotProps) {
  const [cookie, setCookie] = useState(false);
  useEffect(() => setCookie(hasSessionCookie(document.cookie)), []);
  const signedInNow = signedIn || cookie;
  return (
    <div className={styles.slot} data-v2-header-slot="">
      {signedIn ? null : (
        <div className={`${styles.state} ${signedInNow ? styles.off : ''}`}>
          <Button variant="quiet" href={LOG_IN.href}>
            {LOG_IN.label}
          </Button>
          {signup}
        </div>
      )}
      {signedInNow ? (
        <div className={styles.state}>
          <Button variant="quiet" href={SIGNED_IN_ENTRY.href}>
            {SIGNED_IN_ENTRY.label}
          </Button>
        </div>
      ) : (
        <span className={`${styles.state} ${styles.off}`} aria-hidden="true">
          <Button variant="quiet" presentational>
            <span className={styles.ghost} data-label={SIGNED_IN_ENTRY.label} />
          </Button>
        </span>
      )}
    </div>
  );
}
