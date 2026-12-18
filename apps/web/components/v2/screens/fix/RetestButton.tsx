'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '../../Button';
import { FIX_PROOF_CARD_COPY as C } from '../../../../lib/v2/view/fix-proof-card';
import { useLive } from '../account/LiveActions';

export interface RetestOffer {
  href: string;
  label: string;
  hint: string;
}

/**
 * S-14: Retest, on a live kept fix page. It posts to the fix's retest route and says what happened:
 * started, joined a queued re-check, not started and why, or refused by Free's one proof per site.
 * A preview draws the button inert.
 *
 * The status region is in the page from the first render, so a screen reader announces what is
 * put into it. Once the retest has started the button goes, and focus moves to that line rather
 * than to the page's body.
 */
export function RetestButton({ offer }: { offer: RetestOffer }) {
  const live = useLive();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const status = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (done) status.current?.focus();
  }, [done]);

  const press = async () => {
    if (!live || busy) return;
    setBusy(true);
    setSaid(null);
    try {
      const res = await fetch(offer.href, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: '{}',
      });
      const data = (await res.json().catch(() => ({}))) as {
        status?: string;
        gate?: string;
        recheck?: { queued: boolean; created?: boolean; reason?: string };
      };
      if (res.ok && data.status === 'retest_started') {
        setSaid(data.recheck?.created === false ? C.joined : C.started);
        setDone(true);
      } else if (res.ok) {
        setSaid(C.notStarted[data.recheck?.reason ?? ''] ?? C.refused);
      } else if (res.status === 402 && data.gate === 'fixProofs') {
        setSaid(C.limit);
      } else {
        setSaid(C.refused);
      }
    } catch {
      setSaid(C.refused);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span data-v2-retest="">
      {done ? null : (
        <Button size="sm" variant="quiet" onClick={press} disabled={busy || !live}>
          {offer.label}
        </Button>
      )}
      {said ? null : <span>{` ${offer.hint}`}</span>}
      <span role="status" ref={status} tabIndex={-1}>
        {said ? ` ${said}` : ''}
      </span>
    </span>
  );
}
