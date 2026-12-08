'use client';

import { useCallback, useId, useState, type FormEvent } from 'react';
import { Button } from '../../Button';
import { Field } from '../../Field';
import { browserZone, rememberPending, type LinkRequest } from '../signup/send-link';
import { useLinkSender, type SendState } from '../signup/useLinkSender';
import { LiveRegion } from '../signup/LiveRegion';
import { LOGIN_COPY, type LoginRefusal } from './login-copy';
import styles from './Login.module.css';

export type LoginFormState = Extract<
  SendState,
  'idle' | 'verifying' | 'sending' | 'invalid_email' | 'rate_limited' | 'failed' | 'verification'
>;

/** Where a sent log-in link goes while the door is open: Check your email, the sign-in kind. */
export const LOGIN_SENT_HREF = '/check-email?kind=signin';

const refusalOf = (state: SendState): LoginRefusal | null =>
  state === 'invalid_site'
    ? 'failed'
    : Object.hasOwn(LOGIN_COPY.refused, state)
      ? (state as LoginRefusal)
      : null;

/**
 * The log-in form. It posts JSON to /api/auth/magic-link: the address, the browser's zone (an
 * address with no account gets one from this link) and `next`, the same-origin page that sent the
 * reader here, already checked by the route that drew the page. With the door open a sent link moves
 * on to Check your email, with what a resend needs kept in sessionStorage, `next` included; with it
 * closed /check-email is a 404, so the form says the link was sent in place.
 */
export function LoginForm({
  doorOpen,
  next,
  initial,
}: {
  doorOpen: boolean;
  next?: string;
  initial?: LoginFormState;
}) {
  const ids = useId();
  const [sentHere, setSentHere] = useState(false);
  const onSent = useCallback(
    (body: LinkRequest) => {
      if (!doorOpen) {
        setSentHere(true);
        return;
      }
      rememberPending(body);
      window.location.assign(LOGIN_SENT_HREF);
    },
    [doorOpen],
  );
  const sender = useLinkSender(onSent);
  const state = sender.state === 'idle' && initial ? initial : sender.state;

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSentHere(false);
    const email = (e.currentTarget.elements.namedItem('email') as HTMLInputElement).value.trim();
    sender.request({ email, tz: browserZone(), ...(next ? { next } : {}) });
  }

  const refused = refusalOf(state);
  const busy = state === 'verifying' || state === 'sending';
  const status = state === 'verifying' ? LOGIN_COPY.verifying : sentHere ? LOGIN_COPY.sent : null;
  return (
    <form className={styles.form} aria-label="Log in" noValidate onSubmit={submit}>
      <Field
        id={`${ids}-email`}
        name="email"
        label="Email"
        type="email"
        placeholder="you@company.com"
        autoComplete="email"
        required
        invalid={refused === 'invalid_email'}
        describedBy={refused === 'invalid_email' ? `${ids}-error` : undefined}
      />
      {sender.widget}
      <Button type="submit" variant="primary" disabled={busy} className={styles.submit}>
        {state === 'sending'
          ? LOGIN_COPY.sending
          : refused === 'failed'
            ? LOGIN_COPY.retry
            : LOGIN_COPY.submit}
      </Button>
      <LiveRegion
        role="alert"
        id={`${ids}-error`}
        className={styles.error}
        text={refused ? LOGIN_COPY.refused[refused].join(' ') : null}
      />
      <LiveRegion role="status" className={styles.status} text={status} />
    </form>
  );
}
