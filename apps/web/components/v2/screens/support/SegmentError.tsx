'use client';

import { usePathname } from 'next/navigation';
import { startTransition, useEffect, useState } from 'react';
import { reportToSentry } from '../../../../lib/sentry-lazy';
import { idsInPath, type SupportRequest } from '../../../../lib/v2/support/mailto';
import type { ShellView } from '../../../../lib/v2/view/account-shell';
import { menuOnlyShell } from '../../../../lib/v2/view/error-shell';
import { useRefresh } from '../../../../lib/use-refresh';
import { LiveActions } from '../account/LiveActions';
import { ErrorScreen } from './ErrorScreen';

export interface SegmentErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

/** The reader's menu and switcher (`GET /api/me/shell`), or null when they cannot be read. */
async function readShell(): Promise<ShellView | null> {
  try {
    const res = await fetch('/api/me/shell');
    return res.ok ? ((await res.json()) as ShellView) : null;
  } catch {
    return null;
  }
}

/**
 * The error boundary of a signed-in segment (`error.tsx`, CC-33 D5), inside the account's own frame,
 * so the reader can open another page or switch account (issue #642): it reports the error to Sentry
 * and shows the error screen with its reference, and a support link carrying the page's path, the
 * ids in it, that reference and the error's digest. A client boundary holds no account id (questions
 * Q5). The reference is the event's id, or the digest of an error the server threw and has already
 * reported (`reportToSentry`, S-653).
 *
 * Retrying refreshes the route before resetting the boundary. In Next 15 `reset` only clears the
 * boundary's state (next/dist/client/components/error-boundary.js, `this.reset`), re-rendering the
 * server components' payload the browser already holds, so an error a server component threw would
 * throw again; `router.refresh()` requests the route from the server and re-renders its server
 * components (Next 15's useRouter reference). Both run in one transition.
 */
export function SegmentError({ error, reset }: SegmentErrorProps) {
  const [eventId, setEventId] = useState<string | null>(null);
  const path = usePathname();
  const [, refresh] = useRefresh();
  useEffect(() => {
    let current = true;
    void reportToSentry(error).then((id) => {
      if (current) setEventId(id);
    });
    return () => {
      current = false;
    };
  }, [error]);
  const [shell, setShell] = useState<ShellView | null>(null);
  useEffect(() => {
    let current = true;
    void readShell().then((read) => {
      if (current) setShell(read);
    });
    return () => {
      current = false;
    };
  }, []);
  const request: SupportRequest = {
    topic: 'error',
    path: path ?? '',
    ...idsInPath(path),
    eventId,
    digest: error.digest ?? null,
  };
  const retry = () =>
    startTransition(() => {
      refresh();
      reset();
    });
  return (
    // Live, so the switcher's forms post and the reader can leave for another account.
    <LiveActions>
      <ErrorScreen
        request={request}
        onRetry={retry}
        shell={shell ?? menuOnlyShell(path ?? '')}
        // Read once the reader's frame has come, in the browser: the menu alone has no such entry.
        view={shell && new URLSearchParams(window.location.search).get('view')}
        known={shell !== null}
      />
    </LiveActions>
  );
}
