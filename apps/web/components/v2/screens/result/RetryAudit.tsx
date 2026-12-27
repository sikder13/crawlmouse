'use client';

import { Turnstile } from '@/components/ui/Turnstile';
import { Button } from '../../Button';
import { urlOf } from '../home/start-check';
import { useStartCheck } from '../home/use-start-check';
import styles from './ResultScreen.module.css';

export const RETRY_THE_AUDIT = 'Retry the audit';

/**
 * S-610: starts a new audit of a site that refused this one, through the same route and limits as
 * the audit form. A refusal is said under the button, in the route's own words, and nothing starts.
 * The alert and the status are on the page from the start, empty until used.
 */
export function RetryAudit({ host }: { host: string }) {
  const { message, busy, begin, onToken } = useStartCheck();
  return (
    <div>
      <Button
        onClick={() => begin(urlOf(host), `Starting a new audit of ${host}…`)}
        disabled={busy}
        busy={busy}
      >
        {RETRY_THE_AUDIT}
      </Button>
      <p className={styles.retryError} role="alert">
        {message?.kind === 'error' ? message.text : null}
      </p>
      <p className={styles.retryNote} role="status">
        {message?.kind === 'ok' ? message.text : null}
      </p>
      {onToken ? <Turnstile onToken={onToken} /> : null}
    </div>
  );
}
