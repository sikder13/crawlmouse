'use client';

import { useEffect, useState } from 'react';
import { reportToSentry } from '@/lib/sentry-lazy';
import { SUPPORT_COPY } from '@/lib/v2/copy/support';
import { idsInPath, supportMailto } from '@/lib/v2/support/mailto';
import { reloadPage } from '@/lib/v2/support/reload';
import { GLOBAL_ERROR_CSS } from '@/lib/v2/global-error-style';

/**
 * The page's only styles: the root layout is gone, so nothing else loads (D2's v2-404.html, screen
 * 7, `.gerr`). The v2 tokens' values, inlined; see lib/v2/global-error-style.ts.
 */
const CSS = GLOBAL_ERROR_CSS;

/**
 * Last-resort boundary: renders only when the ROOT layout/template itself throws on the client,
 * so it must ship its own <html>/<body> (the normal layout is gone). It reports the error to
 * Sentry — without this, client-side React render errors in the App Router are invisible in prod
 * (server-side RSC/route errors are already covered by instrumentation.ts onRequestError) — and
 * links support with the page's address, the ids in it, the report's reference and the digest.
 */
export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
  /** Next passes it; unused, as Try again reloads the page instead (below). */
  reset: () => void;
}) {
  const [eventId, setEventId] = useState<string | null>(null);
  // The address bar's path: no router is mounted when the root layout has failed.
  const [path, setPath] = useState<string | null>(null);
  useEffect(() => {
    setPath(window.location.pathname);
    let current = true;
    void reportToSentry(error).then((id) => {
      if (current) setEventId(id ?? null);
    });
    return () => {
      current = false;
    };
  }, [error]);
  const support = supportMailto({
    topic: 'error',
    path: path ?? '',
    ...idsInPath(path),
    eventId,
    digest: error.digest ?? null,
  });

  return (
    <html lang="en">
      <head>
        <style>{CSS}</style>
      </head>
      <body>
        <main className="gerr">
          <p className="gw">crawlmouse</p>
          <h1>{SUPPORT_COPY.global.title}</h1>
          <p>{SUPPORT_COPY.global.what}</p>
          <p className="ga">
            {/* The root layout is gone, so a reset has nothing to re-render into: Try again reloads
                the address (D2's screen 7). */}
            <button type="button" onClick={reloadPage}>
              {SUPPORT_COPY.error.retry}
            </button>{' '}
            <a href={support}>{SUPPORT_COPY.error.support}</a>
          </p>
        </main>
      </body>
    </html>
  );
}
