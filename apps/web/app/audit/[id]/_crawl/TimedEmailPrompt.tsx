'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '../../../../components/v2/Button';
import { Field } from '../../../../components/v2/Field';
import type { EmailOutcome, SendEmail } from '../../../../components/v2/screens/crawl/EmailAsk';
import styles from './FirstResults.module.css';

const REFUSED: Record<Exclude<EmailOutcome, 'stored'>, string> = {
  ended: 'This audit has already ended. Reload the page to see how.',
  limited: 'Too many addresses were sent from here today. Try again tomorrow.',
  failed: 'That did not go through. Try again.',
};

const ERROR_ID = 'v2-long-audit-error';

/**
 * The email request of a long audit (S-643). It takes the place of the screen's own ask, which the
 * stylesheet hides while this is drawn, so one form and one primary action are on the screen.
 */
export function TimedEmailPrompt({
  lead,
  does,
  send,
}: {
  /** How long the audit is, with a time only when one was computed. */
  lead: string;
  /** What the address is used for. */
  does: string;
  /** Posts the address to `/api/checks/[id]/notify` (LiveCrawl.tsx). */
  send: SendEmail;
}) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sentRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (sentTo !== null) sentRef.current?.focus();
  }, [sentTo]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem('email') as HTMLInputElement;
    const value = input.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setError('Enter an email address, like you@company.com.');
      input.focus();
      return;
    }
    setError(null);
    const outcome = await send(value).catch((): EmailOutcome => 'failed');
    if (outcome === 'stored') setSentTo(value);
    else setError(REFUSED[outcome]);
  }

  return (
    <section className={styles.prompt} aria-label="Email me the result" data-v2-long-audit="">
      <div className={styles.promptWords}>
        {sentTo === null ? (
          <p className={styles.lead}>{lead}</p>
        ) : (
          <p ref={sentRef} tabIndex={-1} className={styles.lead}>
            We’ll email the result to {sentTo} when it’s done. You can close this tab.
          </p>
        )}
        <p className={styles.does}>{does}</p>
      </div>
      {sentTo === null ? (
        <form className={styles.form} method="post" noValidate onSubmit={(e) => void submit(e)}>
          <div className={styles.field}>
            <Field
              id="v2-long-audit-email"
              name="email"
              label="Email"
              hideLabel
              type="email"
              placeholder="you@company.com"
              autoComplete="email"
              invalid={error !== null}
              describedBy={error ? ERROR_ID : undefined}
            />
            <p id={ERROR_ID} role="alert" className={styles.error}>
              {error}
            </p>
          </div>
          <Button type="submit" variant="primary">
            Email me the result
          </Button>
        </form>
      ) : null}
    </section>
  );
}
