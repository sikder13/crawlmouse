'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The Cancel control's work on a check's page: `POST /api/checks/[id]/cancel`, then the page asked
 * for again when the check was cancelled, or had ended before the cancel arrived (409). Any other
 * answer, or no answer, sets `cancelFailed` and asks nothing. The running page (LiveCrawl) and the
 * deferred one (DeferredNotice) both use it.
 */
export function useCancelCheck(checkId: string) {
  const router = useRouter();
  // The latest router, so the callback stays the same while it changes.
  const refresh = useRef(() => router.refresh());
  useEffect(() => {
    refresh.current = () => router.refresh();
  }, [router]);
  const [cancelling, setCancelling] = useState(false);
  const [cancelFailed, setCancelFailed] = useState(false);
  const onCancel = useCallback(() => {
    setCancelling(true);
    setCancelFailed(false);
    fetch(`/api/checks/${checkId}/cancel`, { method: 'POST' })
      .then((res) => {
        // 409: it ended before the cancel arrived. Either way the page has something new to show.
        if (res.ok || res.status === 409) refresh.current();
        else setCancelFailed(true);
      })
      .catch(() => setCancelFailed(true))
      .finally(() => setCancelling(false));
  }, [checkId]);
  return { onCancel, cancelling, cancelFailed };
}
