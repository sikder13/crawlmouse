'use client';

import { useEffect, useRef, useState } from 'react';
import { TOOLS_COPY } from '../../../../lib/v2/copy/integrations';
import { Button } from '../../Button';
import { VisuallyHidden } from '../../VisuallyHidden';
import { CopyText } from '../segment/CopyText';
import styles from './IntegrationsScreen.module.css';

/** Where the account's outgoing webhook is saved, tested and removed. */
export const WEBHOOK_ROUTE = '/api/integrations/webhook';

/** What a route answered: `body` is null for an answer that is not a JSON object. */
export interface Answer {
  status: number;
  ok: boolean;
  body: Readonly<Record<string, unknown>> | null;
}

/** One JSON request to the page's own origin; null when no answer came. Nothing of it is logged. */
export async function ask(
  url: string,
  method: 'POST' | 'PUT' | 'DELETE',
  body: Readonly<Record<string, unknown>> = {},
): Promise<Answer | null> {
  try {
    const res = await fetch(url, {
      method,
      cache: 'no-store',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const said = (await res.json().catch(() => null)) as unknown;
    const object = typeof said === 'object' && said !== null && !Array.isArray(said);
    return {
      status: res.status,
      ok: res.ok,
      body: object ? (said as Record<string, unknown>) : null,
    };
  } catch {
    return null;
  }
}

/**
 * State that holds a credential the page was given once. It is in this component's memory alone, and a
 * page the browser kept (Back after leaving) comes back without it.
 */
export function useOnce<T>(initial: T, empty: T) {
  const [value, setValue] = useState(initial);
  const none = useRef(empty);
  useEffect(() => {
    const forget = () => setValue(none.current);
    window.addEventListener('pagehide', forget);
    return () => window.removeEventListener('pagehide', forget);
  }, []);
  return [value, setValue] as const;
}

/**
 * A credential shown once, with its Copy. It is left out of session recordings: `ph-no-capture` and
 * `data-ph-mask` are the recorder's marks (instrumentation-client.ts), as in `SecretValue`.
 */
export function ShownOnce({
  value,
  label,
  what,
  note,
  onDone,
}: {
  value: string;
  label?: string;
  /** Names the value to a screen reader, after "Copy". */
  what: string;
  note: string;
  onDone?: () => void;
}) {
  return (
    <div className={styles.once} data-v2-shown-once="">
      {label ? <span className={styles.onceLabel}>{label}</span> : null}
      <code className={`${styles.onceValue} ph-no-capture`} data-ph-mask="">
        {value}
      </code>
      <p className={styles.note}>{note}</p>
      <div className={styles.controls}>
        <CopyText text={value} variant="default" size="md" ariaLabel={`${TOOLS_COPY.copy} ${what}`}>
          {TOOLS_COPY.copy}
        </CopyText>
        <Button variant="quiet" onClick={onDone}>
          {TOOLS_COPY.done}
          <VisuallyHidden>{`, hide ${what}`}</VisuallyHidden>
        </Button>
      </div>
    </div>
  );
}

/** The second step of a change that cannot be undone. It takes the focus of the button it replaces. */
export function Confirm({
  ask: question,
  yes,
  busy,
  onYes,
  onNo,
}: {
  ask: string;
  yes: string;
  busy: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div ref={ref} tabIndex={-1} role="group" aria-label={question} className={styles.confirm}>
      <p className={styles.ask}>{question}</p>
      <div className={styles.controls}>
        <Button onClick={onYes} disabled={busy} busy={busy}>
          {busy ? TOOLS_COPY.working : yes}
        </Button>
        <Button variant="quiet" onClick={onNo} disabled={busy}>
          {TOOLS_COPY.keep}
        </Button>
      </div>
    </div>
  );
}

export interface Said {
  text: string;
  bad: boolean;
}
export const NOTHING_SAID: Said = { text: '', bad: false };

/**
 * What the last press did. In the page while empty, so a screen reader announces what is put in it.
 * It takes the focus when the pressed button has gone, or was drawn disabled, and left it nowhere.
 */
export function SaidLine({ said, id }: { said: Said; id?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (said.text !== '' && document.activeElement === document.body) ref.current?.focus();
  }, [said]);
  return (
    <p
      ref={ref}
      id={id}
      role="status"
      tabIndex={-1}
      className={`${styles.said} ${said.bad ? styles.saidBad : ''}`}
    >
      {said.text}
    </p>
  );
}
