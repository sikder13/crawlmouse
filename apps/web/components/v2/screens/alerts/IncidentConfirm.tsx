'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { useLive } from '../account/LiveActions';
import shared from '../account/AccountScreen.module.css';
import { CardHead } from '../account/parts';
import { CONFIRM_COPY as C, type ConfirmAction } from './incident-confirm';

/** What the route's refusals mean to the person who pressed. */
function refusal(status: number): string {
  if (status === 401) return C.signedOut;
  if (status === 402) return C.plan;
  if (status === 403) return C.role;
  if (status === 404) return C.gone;
  if (status === 409) return C.closed;
  return C.failed;
}

/**
 * The action an incident email's link asks for, ready to confirm (issue #663). `action` is what
 * `pendingConfirm` made of the address and the stored incident; null draws nothing. Drawing it, or
 * fetching the page ahead, sends nothing: only the press posts, to the incident's state route.
 * Outside a live page (`LiveActions`) the button is inert, as every account control is.
 *
 * The status line is in the page from the first render, so a screen reader announces what is put
 * into it. Once the action is saved the button goes, and focus moves to that line.
 */
export function IncidentConfirm({
  incidentId,
  action,
}: {
  incidentId: string;
  action: ConfirmAction | null;
}) {
  const live = useLive();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const status = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (done) status.current?.focus();
  }, [done]);

  if (action === null) return null;
  const copy = C[action];

  const press = async () => {
    if (!live || busy) return;
    setBusy(true);
    setSaid(null);
    try {
      const res = await fetch(`/api/incidents/${encodeURIComponent(incidentId)}/state`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as { changed?: boolean };
        setSaid(data.changed === false ? C.already : copy.done);
        setDone(true);
      } else {
        setSaid(refusal(res.status));
      }
    } catch {
      setSaid(C.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card as="section" className={shared.panel} aria-label={copy.title}>
      <CardHead title={copy.title} sub={copy.lead}>
        {done ? null : (
          <Button size="sm" onClick={press} disabled={busy || !live} busy={busy}>
            {copy.button}
          </Button>
        )}
      </CardHead>
      {/* With nothing to say, the head's bottom line would double the card's edge: it is tucked under. */}
      <div
        className={said === null ? undefined : shared.note}
        style={said === null ? { marginTop: -1 } : undefined}
      >
        <span role="status" ref={status} tabIndex={-1}>
          {said ?? ''}
        </span>
      </div>
    </Card>
  );
}
