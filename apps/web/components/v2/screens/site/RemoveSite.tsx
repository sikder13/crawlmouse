'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { SITE_COPY } from '../../../../lib/v2/copy/site';
import type { ActionView } from '../../../../lib/v2/view/account-actions';
import { Button } from '../../Button';
import { ActionControl } from '../account/ActionControl';
import { useLive } from '../account/LiveActions';
import styles from './SiteScreen.module.css';

/**
 * Remove, in two steps on a live page (issue #518): the first press asks, naming the site, and the
 * second posts the route's `confirm=remove`. Focus goes to Cancel when it asks, and back to Remove
 * when the reader cancels. Without script the ticked box asks instead.
 */
export function RemoveSite({ host, action }: { host: string; action: ActionView }) {
  const live = useLive();
  const question = useId();
  const box = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState<boolean | null>(null);

  useEffect(() => {
    // Null until the first press: the page does not take focus as it opens.
    if (asking !== null) {
      box.current?.querySelector<HTMLButtonElement>('button[type="button"]')?.focus();
    }
  }, [asking]);

  if (!live) return <ActionControl action={action} variant="quiet" />;
  if (!asking) {
    return (
      <div ref={box}>
        <Button size="sm" onClick={() => setAsking(true)}>
          {action.label}
        </Button>
        <noscript>
          <ActionControl action={action} variant="quiet" />
        </noscript>
      </div>
    );
  }
  return (
    <div ref={box} role="group" aria-labelledby={question} className={styles.removeAsk}>
      <p id={question}>{SITE_COPY.removeAsk(host)}</p>
      <form method="post" action={action.href} className={styles.removeForm}>
        {Object.entries(action.fields).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        {(action.inputs ?? []).map((i) => (
          <input key={i.name} type="hidden" name={i.name} value={i.value} />
        ))}
        <Button type="submit" size="sm">
          {SITE_COPY.fields.removeConfirm}
        </Button>
        <Button variant="quiet" size="sm" onClick={() => setAsking(false)}>
          {SITE_COPY.removeCancel}
        </Button>
      </form>
    </div>
  );
}
