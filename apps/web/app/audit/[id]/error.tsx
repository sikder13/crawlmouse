'use client';

/**
 * An audit page that could not be read in time (e1 note 035): a read that stalled twice
 * (lib/supabase/bounded-fetch.ts) ends here in seconds, with a way to try again, rather than leaving
 * the page blank until the function's limit. It says what happened in plain words and offers one
 * action; the error is reported, as the root boundary reports its own.
 */
import { useEffect } from 'react';
import '../../../styles/v2/tokens.css';
import { Button } from '../../../components/v2/Button';
import { Heading } from '../../../components/v2/Heading';
import layout from '../../../components/v2/layout.module.css';
import styles from '../../../components/v2/screens/result/ResultScreen.module.css';
import { reportToSentry } from '@/lib/sentry-lazy';
import { AUDIT_ERROR_LINE, AUDIT_ERROR_TITLE } from './_lib/failure-copy';

export default function AuditError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    void reportToSentry(error);
  }, [error]);
  return (
    <main className={layout.wrap} data-v2-audit-error="">
      <section className={styles.state}>
        <Heading level={1} size="m">
          {AUDIT_ERROR_TITLE}
        </Heading>
        <p className={styles.stateLine}>{AUDIT_ERROR_LINE}</p>
        <div>
          <Button variant="primary" onClick={reset}>
            Try again
          </Button>
        </div>
      </section>
    </main>
  );
}
