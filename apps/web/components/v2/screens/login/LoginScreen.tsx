import { Heading } from '../../Heading';
import { PageShell } from '../../PageShell';
import { MARKETING_NAV } from '../../footer-links';
import layout from '../../layout.module.css';
import { LOGIN_COPY, SUPPORT_MAILTO } from './login-copy';
import { LoginForm, type LoginFormState } from './LoginForm';
import styles from './Login.module.css';

/** The note above the form: the reader just logged out, or a page that needs an account sent them. */
function Note({ kind }: { kind: 'signedOut' | 'next' }) {
  const { title, body } = LOGIN_COPY[kind];
  return (
    <div className={styles.note} role="status" data-login-note={kind}>
      <span className={styles.noteIcon}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          {kind === 'signedOut' ? (
            <path
              d="M3.5 8.3 6.6 11.2 12.5 4.8"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : (
            <>
              <circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <path
                d="M8 7.2v4M8 4.8v.2"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </>
          )}
        </svg>
      </span>
      <p>
        <b>{title}</b> {body}
      </p>
    </div>
  );
}

/**
 * Log in (lane e; design d2 v2-auth.html, "Log in" and its states). `doorOpen` is V2_ACCOUNT_DOOR:
 * with it closed /signup and /check-email are 404s and a first sign-in starts no trial, so the page
 * names neither. `next` is a same-origin path the route has already checked (`safeNextPath`);
 * `signedOut` is `?signed_out=1`, where logging out lands, and wins over `next`. The page never
 * names the page in `next`.
 */
export function LoginScreen({
  doorOpen,
  next,
  signedOut = false,
  initial,
}: {
  doorOpen: boolean;
  next?: string | null;
  signedOut?: boolean;
  /** Fix the form's state, for previews and tests. */
  initial?: LoginFormState;
}) {
  const note = signedOut ? 'signedOut' : next ? 'next' : null;
  return (
    <PageShell nav={MARKETING_NAV}>
      <main className={`${layout.wrap} ${styles.main}`}>
        <section className={styles.solo}>
          {note ? <Note kind={note} /> : null}
          <header className={styles.head}>
            <p className={styles.kicker}>{LOGIN_COPY.kicker}</p>
            <Heading level={1} size="m" className={styles.title}>
              {LOGIN_COPY.heading}
            </Heading>
            <p className={styles.lead}>{LOGIN_COPY.lede}</p>
          </header>
          <LoginForm doorOpen={doorOpen} next={next ?? undefined} initial={initial} />
          <div className={styles.other}>
            {doorOpen ? (
              <p>
                {LOGIN_COPY.newHere.before}{' '}
                <a href="/signup" className={styles.link}>
                  {LOGIN_COPY.newHere.link}
                </a>
                {LOGIN_COPY.newHere.after}
              </p>
            ) : null}
            <p>
              {LOGIN_COPY.lost.before}{' '}
              <a href={SUPPORT_MAILTO} className={styles.link}>
                {LOGIN_COPY.lost.link}
              </a>
            </p>
          </div>
        </section>
      </main>
    </PageShell>
  );
}
