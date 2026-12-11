'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ALERTS_SENDER,
  AUTH_LINK_MINUTES,
  FIRST_AUDIT_MINUTES,
  RESEND_HINT_MINUTES,
  SIGNIN_SENDER,
} from '@/lib/auth/constants';
import { maskEmail } from '@/lib/auth/mask-email';
import { ANONYMOUS_VISIBLE_MS } from '@/lib/v2/view/result-constants';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { PageShell } from '../../PageShell';
import layout from '../../layout.module.css';
import { cadenceOf, trialDays } from '../signup/door-copy';
import { browserZone, readPending, SEND_COPY, type LinkRequest } from '../signup/send-link';
import { useLinkSender, VERIFYING_COPY } from '../signup/useLinkSender';
import { LiveRegion } from '../signup/LiveRegion';
import { hourMinuteZoned } from '@/lib/v2/format';
import { numberWord } from '@/lib/v2/words';
import styles from './Door.module.css';

export type CheckEmailKind = 'signin' | 'named-site' | 'from-audit';

/** When a resend went, and the zone to say it in: the browser's, since there may be no account yet. */
interface SentAgain {
  sentAt: string;
  zone: string;
}

/** The resend states a preview can fix besides sending and sent (D2 ce_verify, ce_notperson, ce_failed). */
export type FixedSend = 'verifying' | 'verification' | 'failed';

/** How long an anonymous audit stays visible, in hours (FACTS: 24). */
const ANONYMOUS_VISIBLE_HOURS = ANONYMOUS_VISIBLE_MS / 3_600_000;

/** "a minute" and "15 minutes", as the locked copy writes them. */
const minutes = (n: number, article: boolean) =>
  n === 1 ? (article ? 'a minute' : '1 minute') : `${n} minutes`;

/**
 * Check your email (CC-25), from Final-CheckEmail (a Keep) and Final-CheckEmail-NoAudit (a sign-up
 * naming a site), and the sign-in-only variant. The page holds no secret and never sees the link's
 * token. The address comes from this tab's sessionStorage (the form put it there; it is never in
 * the URL), masked; without it the sentence names none. `email` fixes it for previews.
 */
export function CheckEmailScreen({
  kind,
  site,
  checksPublic,
  email: fixedEmail,
  resend: fixedResend,
}: {
  kind: CheckEmailKind;
  /** A hostname, already validated by the route; null for the sign-in kind. */
  site: string | null;
  checksPublic: boolean;
  email?: string;
  /**
   * Fixes the resend's state for previews: on its way, the person check running, refused by it,
   * not sent, or sent at a time.
   */
  resend?: 'sending' | FixedSend | SentAgain;
}) {
  const [pending, setPending] = useState<LinkRequest | null>(
    fixedEmail ? { email: fixedEmail } : null,
  );
  useEffect(() => {
    if (!fixedEmail) setPending(readPending());
  }, [fixedEmail]);
  const [sentAgain, setSentAgain] = useState<SentAgain | null>(null);
  const onSent = useCallback(
    () => setSentAgain({ sentAt: new Date().toISOString(), zone: browserZone() ?? 'UTC' }),
    [],
  );
  const sender = useLinkSender(onSent);
  const fixedSend =
    typeof fixedResend === 'string' && fixedResend !== 'sending' ? fixedResend : null;
  const state = fixedSend ?? sender.state;
  const sending = fixedResend === 'sending' || state === 'verifying' || state === 'sending';
  const sentAt =
    typeof fixedResend === 'object' ? fixedResend : state === 'sent' ? sentAgain : null;
  // The page says to wait a minute before sending again: the button waits that long after the page
  // opens and after each link it sends.
  const [canResend, setCanResend] = useState(false);
  const sent = sender.state === 'sent';
  // A preview of a refused resend shows the button as it is by then: the minute has passed.
  const refusedPreview = fixedSend !== null && fixedSend !== 'verifying';
  useEffect(() => {
    if (refusedPreview) {
      setCanResend(true);
      return;
    }
    setCanResend(false);
    const t = window.setTimeout(() => setCanResend(true), RESEND_HINT_MINUTES * 60_000);
    return () => window.clearTimeout(t);
  }, [sent, refusedPreview]);
  const masked = pending ? maskEmail(pending.email) : null;
  const fromAudit = kind === 'from-audit';
  const goBack = () => window.history.back();

  const back = fromAudit ? (
    <Button variant="quiet" size="sm" onClick={goBack}>
      Back to the audit
    </Button>
  ) : (
    <Button variant="quiet" size="sm" href="/signup">
      Back
    </Button>
  );

  const refused = state in SEND_COPY ? (state as keyof typeof SEND_COPY) : null;
  return (
    <PageShell header="app" footer={false} actions={back}>
      <main className={`${layout.wrap} ${styles.main}`}>
        <section className={styles.column}>
          <Heading level={1} size="m">
            Check your email.
          </Heading>
          <p className={styles.lead}>
            We sent a sign-in link{' '}
            {masked ? (
              <>
                to <span className={styles.addressStrong}>{masked}</span>{' '}
              </>
            ) : null}
            from <span className={styles.address}>{SIGNIN_SENDER}</span>. It works once, for{' '}
            {minutes(AUTH_LINK_MINUTES, false)}, on any device; sending it again replaces it.
          </p>

          {kind === 'signin' ? null : (
            <Card className={styles.card}>
              <div className={styles.cardTitle}>
                {fromAudit
                  ? 'Opening the link keeps the audit, if the account has room for another site.'
                  : `Opening the link creates your account, with ${trialDays} of Pro if it is your first trial, or signs you in to the one you have.`}
              </div>
              <p className={styles.cardBody}>
                {fromAudit && checksPublic ? (
                  <>
                    From then on, {site} is re-checked {cadenceOf('pro')} for {trialDays} if it is
                    your first trial, and {cadenceOf('free')} after; if a check finds a change, the
                    note comes from <span className={styles.mono}>{ALERTS_SENDER}</span>. Until you
                    open it, the audit stays at its {ANONYMOUS_VISIBLE_HOURS}-hour link.
                  </>
                ) : fromAudit ? (
                  <>
                    Until you open it, the audit of {site} stays at its {ANONYMOUS_VISIBLE_HOURS}
                    -hour link.
                  </>
                ) : checksPublic ? (
                  <>
                    The first audit of <span className={styles.monoStrong}>{site}</span> starts the
                    moment you open it, about {numberWord(FIRST_AUDIT_MINUTES)} minutes, if the
                    account has room for another site; after that it is re-checked{' '}
                    {cadenceOf('pro')} for {trialDays} if it is your first trial and{' '}
                    {cadenceOf('free')} after that; if a check finds a change, the note comes from{' '}
                    <span className={styles.mono}>{ALERTS_SENDER}</span>.
                  </>
                ) : (
                  <>
                    <span className={styles.monoStrong}>{site}</span> is added to your account when
                    you open it, if the account has room for another site.
                  </>
                )}
              </p>
            </Card>
          )}

          <div className={styles.rows}>
            <div className={styles.rowLine} data-resend-row="">
              <span>Nothing after {minutes(RESEND_HINT_MINUTES, true)}? Check spam first.</span>
              <Button
                variant="quiet"
                size="sm"
                disabled={!canResend || !pending || sending}
                onClick={() => pending && sender.request(pending)}
              >
                {sending ? (
                  <>
                    <span className={styles.spin} aria-hidden="true" />
                    Sending…
                  </>
                ) : (
                  'Send the link again'
                )}
              </Button>
            </div>
            {sender.widget}
            <LiveRegion
              role="alert"
              className={`${styles.msg} ${styles.msgErr}`}
              text={refused ? sender.copy(refused) : null}
            />
            {/* One live region throughout: D2's boxed info notice once the link is sent again
                (ck_resent), the person check's line while it runs, and empty before either. */}
            <div
              role="status"
              data-v2-addition=""
              data-v2-note={sentAt !== null ? 'info' : undefined}
              className={
                sentAt !== null ? styles.note : state === 'verifying' ? styles.msg : layout.srOnly
              }
            >
              {sentAt !== null ? (
                <>
                  <span className={styles.noteMark}>
                    <svg viewBox="0 0 12 12" aria-hidden="true">
                      <path
                        d="M2.5 6.2 5 8.5l4.5-5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                  <p>
                    <b>Sent again at {hourMinuteZoned(sentAt.sentAt, sentAt.zone)}.</b> The earlier
                    link no longer works; use the newest email.
                  </p>
                </>
              ) : state === 'verifying' ? (
                VERIFYING_COPY
              ) : null}
            </div>
            <div className={styles.rowLine}>
              <span>Wrong address?</span>
              {fromAudit ? (
                <Button variant="quiet" size="sm" onClick={goBack}>
                  Use a different email
                </Button>
              ) : (
                <Button variant="quiet" size="sm" href="/signup">
                  Use a different email
                </Button>
              )}
            </div>
          </div>

          <div className={styles.closing}>
            You can close this tab.{' '}
            {kind === 'signin'
              ? 'The link signs you in and opens your dashboard.'
              : `Opened in this browser, the link signs you in and keeps ${fromAudit ? 'this audit' : site} in your account, if the account has room for another site.`}{' '}
            If the link has expired, the sign-in page offers a new one.
          </div>
        </section>
      </main>
    </PageShell>
  );
}
