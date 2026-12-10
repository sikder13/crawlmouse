'use client';

import { useId, useState, type FormEvent } from 'react';
import { track } from '@/lib/analytics';
import type { DoorEvent } from '@/lib/auth/first-login';
import type { LandingSaid } from '@/lib/auth/landing';
import { AUTH_LINK_MINUTES } from '@/lib/auth/constants';
import { safeNextPath } from '@/lib/safe-next-path';
import { SignOutForm } from '../../../auth/SignOutForm';
import { Button } from '../../Button';
import { Field } from '../../Field';
import { Heading } from '../../Heading';
import { StatusPill } from '../../StatusPill';
import { PageShell } from '../../PageShell';
import layout from '../../layout.module.css';
import { SEND_COPY } from '../signup/send-link';
import { useLinkSender, VERIFYING_COPY, type SendState } from '../signup/useLinkSender';
import { LiveRegion } from '../signup/LiveRegion';
import styles from '../check-email/Door.module.css';
import { landedCopy } from './continue-copy';

export type ContinueState = 'idle' | 'expired';

/** The signed-in answer: whose account, where to go, and what the sign-in decided (lane e2). */
export interface Landed {
  email: string;
  next: string;
  said?: LandingSaid;
}

/**
 * Where a signed-in browser goes when the server's target is refused: `DASHBOARD` in
 * lib/auth/continue-intent.ts, which this client module cannot import (it loads node:crypto).
 */
const SIGNED_IN_FALLBACK = '/dashboard';

/**
 * The sign-in landing (CC-25 D3). The link's token is already in an httpOnly cookie when this page
 * renders, and this page never sees it. "Continue" posts to /login/verify. With JavaScript the post
 * asks for JSON, fires the funnel events the sign-in produced through track() (consent applies),
 * then navigates; without it the form posts and the server redirects.
 */
export function ContinueScreen({
  state: initial,
  landed,
  send,
}: {
  state: ContinueState;
  /** Drawn at once instead of the Continue button: the previews' signed-in states. */
  landed?: Landed;
  /** Fixes the expired form's send for previews (D2 co_verify, co_toomany, co_notperson, co_failed). */
  send?: SendState;
}) {
  const [state, setState] = useState<ContinueState>(initial);
  return (
    <PageShell header="app" footer={false}>
      <main className={`${layout.wrap} ${styles.main}`}>
        <section className={styles.column}>
          {state === 'idle' ? (
            <Idle onExpired={() => setState('expired')} landed={landed} />
          ) : (
            <Expired fixed={send} />
          )}
        </section>
      </main>
    </PageShell>
  );
}

function Idle({ onExpired, landed }: { onExpired: () => void; landed?: Landed }) {
  const [busy, setBusy] = useState(false);
  const [signedIn, setSignedIn] = useState<Landed | null>(landed ?? null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    try {
      const res = await fetch('/login/verify', {
        method: 'POST',
        headers: { Accept: 'application/json' },
      });
      const body = (await res.json()) as {
        next?: unknown;
        events?: DoorEvent[];
        email?: unknown;
        said?: LandingSaid;
      };
      if (typeof body.next !== 'string') throw new Error('no target');
      for (const ev of body.events ?? []) track(ev.name, ev.props);
      // The server sends a same-origin path; this holds the browser to the rule the server applies
      // (safeNextPath: no `//host`, no `/\`). The sign-in has already happened by now, so a refused
      // target goes to the dashboard rather than back through a spent link.
      const next = safeNextPath(body.next) ?? SIGNED_IN_FALLBACK;
      if (next.startsWith('/login/verify/continue')) onExpired();
      // Name the account before going on (Q3 of CC-V1FIX), so a link someone else sent is seen as theirs.
      else if (typeof body.email === 'string')
        setSignedIn({ email: body.email, next, ...(body.said ? { said: body.said } : {}) });
      else window.location.assign(next);
    } catch {
      // Fall back to the plain post: the server answers it with a redirect.
      form.submit();
    } finally {
      setBusy(false);
    }
  }

  if (signedIn) return <SignedIn {...signedIn} />;

  return (
    <>
      <Heading level={1} size="m">
        Continue to Crawlmouse.
      </Heading>
      <p className={styles.lead}>This link signs you in once. Continue to finish signing in.</p>
      <form method="post" action="/login/verify" onSubmit={submit} className={styles.actions}>
        <Button type="submit" variant="primary" disabled={busy}>
          Continue
        </Button>
      </form>
    </>
  );
}

/**
 * The account the link signed in, and what the sign-in decided: a trial started or refused, the
 * named site added or not (continue-copy.ts). "Sign out" posts to /api/auth/logout, which ends this
 * browser's session only (`scope: 'local'`), so a real owner signed in elsewhere is not signed out
 * there.
 */
function SignedIn({ email, next, said }: Landed) {
  const copy = landedCopy(said);
  // The dashboard is Sites in the account's navigation; any other target keeps "Continue".
  const toSites =
    copy !== null && new URL(next, 'https://x.invalid').pathname === SIGNED_IN_FALLBACK;
  return (
    <>
      <Heading level={1} size="m">
        {copy?.heading ?? 'You’re signed in.'}
      </Heading>
      {copy?.pill ? (
        <p className={styles.pill}>
          <StatusPill state={copy.pill.state}>{copy.pill.text}</StatusPill>
        </p>
      ) : null}
      <p className={styles.lead}>Signed in as {email}.</p>
      {copy?.lines.map((line) => (
        <p key={line} className={styles.landed} data-landed-line>
          {line}
        </p>
      ))}
      <div className={styles.actions}>
        <Button variant="primary" onClick={() => window.location.assign(next)}>
          {toSites ? 'Go to Sites' : 'Continue'}
        </Button>
      </div>
      <SignOutForm className={styles.actions}>
        <p className={styles.message}>Not you?</p>
        <Button type="submit">Sign out</Button>
      </SignOutForm>
    </>
  );
}

function Expired({ fixed }: { fixed?: SendState }) {
  const ids = useId();
  const sender = useLinkSender();
  const state = fixed ?? sender.state;

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = (e.currentTarget.elements.namedItem('email') as HTMLInputElement).value.trim();
    sender.request({ email });
  }

  const refused = state in SEND_COPY ? (state as keyof typeof SEND_COPY) : null;
  const busy = state === 'verifying' || state === 'sending';
  return (
    <>
      <Heading level={1} size="m">
        This link has been used or has expired.
      </Heading>
      <p className={styles.lead}>
        Sending a new one replaces it; it works for {AUTH_LINK_MINUTES} minutes.
      </p>
      <form
        className={styles.form}
        aria-label="Send a new sign-in link"
        noValidate
        onSubmit={submit}
      >
        <Field
          id={`${ids}-email`}
          name="email"
          label="Email"
          type="email"
          placeholder="you@company.com"
          autoComplete="email"
          invalid={refused === 'invalid_email'}
          describedBy={refused ? `${ids}-error` : undefined}
        />
        {sender.widget}
        <Button type="submit" variant="primary" disabled={busy}>
          Send a new link
        </Button>
        <LiveRegion
          role="alert"
          id={`${ids}-error`}
          className={`${styles.msg} ${styles.msgErr}`}
          text={refused ? sender.copy(refused) : null}
        />
        <LiveRegion
          role="status"
          className={state === 'verifying' ? styles.msg : styles.message}
          text={
            state === 'sent'
              ? `Sent. Check your email; the new link works for ${AUTH_LINK_MINUTES} minutes.`
              : state === 'verifying'
                ? VERIFYING_COPY
                : null
          }
        />
      </form>
    </>
  );
}
