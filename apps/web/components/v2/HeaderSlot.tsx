'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from './Button';
import { LOG_IN } from './footer-links';
import { ACCOUNT_NAV } from '../../lib/v2/view/account-actions';
import { hasSessionCookie, sessionEmail } from '../../lib/v2/session-cookie';
import { AccountMenu } from './AccountMenu';
import menuStyles from './AccountMenu.module.css';
import styles from './HeaderSlot.module.css';

/**
 * The public header's entry to the signed-in shell, offered in place of Log in: "Dashboard" for
 * every plan, to where the rail's first entry goes. Inside the shell the rail keeps its own label.
 */
export const SIGNED_IN_ENTRY = { label: 'Dashboard', href: ACCOUNT_NAV[0].href } as const;

/**
 * The placeholder in the server's signed-out HTML draws the signed-in state's box without its
 * content: the entry's label from CSS and an empty box sized by the account button's own class. So
 * the slot is as wide signed out as signed in, the HTML holds no text and no link to the dashboard,
 * and the placeholder follows the button's size at every width.
 */
const GHOST_LABEL = SIGNED_IN_ENTRY.label;

export interface HeaderSlotProps {
  /**
   * A page rendered per request passes the server's answer (Pricing). A prerendered page leaves it
   * out, and the slot reads the session cookie in the browser (`hasSessionCookie`), a hint that
   * `/dashboard` checks.
   */
  signedIn?: boolean;
  /** Drawn after Log in for a reader with no session: Home's sign-up button. */
  signup?: ReactNode;
  /**
   * Whether the account menu offers Settings: the page passes `checksPublicEnabled()`, since
   * /settings answers 404 without it and this client island cannot read the flag.
   */
  settings?: boolean;
}

/**
 * The public header's right-hand slot (note 087): Log in for a reader with no session, the
 * account's first entry for one with a session. Both states share one grid cell, so the slot is as
 * wide as the wider of them whichever is shown, and nothing moves when it resolves. Until then the
 * signed-in state is a placeholder whose label comes from CSS, so the server's HTML holds the
 * signed-out header and no link to the dashboard. Where the server already knows the reader is
 * signed in, nothing resolves later, and the signed-out state is not drawn at all.
 */
export function HeaderSlot({ signedIn = false, signup, settings = false }: HeaderSlotProps) {
  const [cookie, setCookie] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    setCookie(hasSessionCookie(document.cookie));
    setEmail(sessionEmail(document.cookie));
  }, []);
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
          <AccountMenu dashboardHref={SIGNED_IN_ENTRY.href} email={email} settings={settings} />
        </div>
      ) : (
        <span className={`${styles.state} ${styles.off}`} aria-hidden="true">
          <Button variant="quiet" presentational>
            <span className={styles.ghost} data-label={GHOST_LABEL} />
          </Button>
          <span className={menuStyles.trigger} />
        </span>
      )}
    </div>
  );
}
