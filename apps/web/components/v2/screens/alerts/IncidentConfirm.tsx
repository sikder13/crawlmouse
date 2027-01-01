'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { useRefresh } from '../../../../lib/use-refresh';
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
 * into it. Once the action is saved the question and its button go, focus moves to that line, and
 * the page is read again so its header says what is stored (issue #783). `action` is null from then
 * on; the saved action is kept here, so the line and its focus stay.
 */
export function IncidentConfirm(props: Props) {
  return useLive() ? <LiveConfirm {...props} /> : <Confirm {...props} onSaved={null} />;
}

type Props = { incidentId: string; action: ConfirmAction | null };

function LiveConfirm(props: Props) {
  const [, refresh] = useRefresh();
  return <Confirm {...props} onSaved={refresh} />;
}

/** A press sends one request; none where `onSaved` is null. */
function Confirm({ incidentId, action, onSaved }: Props & { onSaved: (() => void) | null }) {
  /** Set on the press itself: a second one can come before the button is drawn disabled. */
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [saved, setSaved] = useState<ConfirmAction | null>(null);
  const status = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (saved !== null) status.current?.focus();
  }, [saved]);

  const shown = saved ?? action;
  if (shown === null) return null;
  const copy = C[shown];

  const press = async () => {
    if (!onSaved || sending.current) return;
    sending.current = true;
    setBusy(true);
    setSaid(null);
    try {
      const res = await fetch(`/api/incidents/${encodeURIComponent(incidentId)}/state`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ action: shown }),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as { changed?: boolean };
        setSaid(data.changed === false ? C.already : copy.done);
        setSaved(shown);
        onSaved();
      } else {
        setSaid(refusal(res.status));
      }
    } catch {
      setSaid(C.failed);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Card
      as="section"
      className={shared.panel}
      aria-label={saved === null ? copy.title : undefined}
    >
      {saved === null ? (
        <CardHead title={copy.title} sub={copy.lead}>
          <Button size="sm" onClick={press} disabled={busy || !onSaved} busy={busy}>
            {copy.button}
          </Button>
        </CardHead>
      ) : null}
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
