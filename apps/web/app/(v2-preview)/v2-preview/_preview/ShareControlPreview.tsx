'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { LiveActions } from '../../../../components/v2/screens/account/LiveActions';

/**
 * When the previewed link expires: 06:02 EDT in the fixture's account zone. The control compares it
 * with the browser's clock, so it is far enough ahead that the picture does not turn to "expired".
 */
const EXPIRES_AT = '2099-07-01T10:02:00Z';
const SHARE_CONTROL = /^\/api\/reports\/[^/]+\/share-control$/;

/**
 * The screen as a signed-in owner sees it, with its public link's settings answered here: a preview
 * has no session, so the route would refuse them. Every other request goes out as usual. The screen
 * acts only once the answer is in place, since the control reads its settings as it mounts.
 */
export function ShareControlPreview({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const real = window.fetch;
    window.fetch = async (input, init) =>
      typeof input === 'string' && SHARE_CONTROL.test(input)
        ? Response.json({ expiresAt: EXPIRES_AT, revokedAt: null })
        : real(input, init);
    setReady(true);
    return () => {
      window.fetch = real;
    };
  }, []);
  return ready ? <LiveActions>{children}</LiveActions> : children;
}
