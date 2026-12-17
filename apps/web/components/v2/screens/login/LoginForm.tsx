'use client';

import { useCallback, useId, useState, type FormEvent } from 'react';
import { browserIsIdentified, track } from '../../../../lib/analytics';
import { Button } from '../../Button';
import { Field } from '../../Field';
import { browserZone, rememberPending, type LinkRequest } from '../signup/send-link';
import { useLinkSender, type SendState } from '../signup/useLinkSender';
import { LiveRegion } from '../signup/LiveRegion';
import layout from '../../layout.module.css';
import { LOGIN_COPY, rateLimitedLines, type LoginRefusal } from './login-copy';
import styles from './Login.module.css';

export type LoginFormState = Extract<
  SendState,
  'idle' | 'verifying' | 'sending' | 'invalid_email' | 'rate_limited' | 'failed' | 'verification'
>;

/** Where a sent log-in link goes while the door is open: Check your email, the sign-in kind. */
export const LOGIN_SENT_HREF = '/check-email?kind=signin';

/**
 * A refusal other than the address's own, as D2's `.note.bad` above the button: the first sentence
 * in bold when there are two. Rendered from the start (visually hidden while empty), so a screen
 * reader that has met the region announces what arrives in it, as LiveRegion does.
 */
function RefusalNote({ lines }: { lines: readonly string[] | null }) {
  const [title, ...rest] = lines ?? [];
  return (
    <div role="alert" className={lines ? styles.noteBad : layout.srOnly} data-v2-addition="">
      {lines ? (
        <>
          <span className={styles.noteIcon}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M8 1.8 15 14H1z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
              <path
                d="M8 6.2v3.6M8 11.6v.2"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </span>
          <p>
            {rest.length > 0 ? (
              <>
                <b>{title}</b> {rest.join(' ')}
              </>
            ) : (
              title
            )}
          </p>
        </>
      ) : null}
    </div>
  );
}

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
    // A-2: one per submit, with no address; sent at once, since a sent link leaves the page.
    track(
      'login_link_requested',
      { from_page: 'login', is_returning: browserIsIdentified() },
      { instant: true },
    );
    sender.request({ email, tz: browserZone(), ...(next ? { next } : {}) });
  }

  const refused = refusalOf(state);
  // D2 keeps the button live through the person check (li_verify): pressing it again only re-queues
  // the address. Only a send in flight holds it.
  const busy = state === 'sending';
  const fieldError =
    refused === 'invalid_email' ? LOGIN_COPY.refused.invalid_email.join(' ') : null;
  return (
    <form className={styles.form} aria-label="Log in" noValidate onSubmit={submit}>
      <div className={styles.fld}>
        <Field
          id={`${ids}-email`}
          name="email"
          label="Email"
          type="email"
          placeholder="you@company.com"
          autoComplete="email"
          required
          className={styles.field}
          invalid={refused === 'invalid_email'}
          describedBy={refused === 'invalid_email' ? `${ids}-error` : undefined}
        />
        <LiveRegion
          role="alert"
          id={`${ids}-error`}
          className={styles.fieldError}
          text={fieldError}
        />
      </div>
      {sender.widget}
      <RefusalNote
        lines={
          refused === 'rate_limited'
            ? rateLimitedLines(sender.nextAllowedAt)
            : refused && refused !== 'invalid_email'
              ? LOGIN_COPY.refused[refused]
              : null
        }
      />
      <LiveRegion
        role="status"
        className={styles.hum}
        text={state === 'verifying' ? LOGIN_COPY.verifying : null}
      />
      <Button type="submit" variant="primary" disabled={busy} className={styles.submit}>
        {state === 'sending' ? <span className={styles.spin} aria-hidden="true" /> : null}
        {state === 'sending'
          ? LOGIN_COPY.sending
          : refused === 'failed'
            ? LOGIN_COPY.retry
            : LOGIN_COPY.submit}
      </Button>
      <LiveRegion
        role="status"
        className={styles.status}
        text={sentHere ? LOGIN_COPY.sent : null}
      />
    </form>
  );
}
