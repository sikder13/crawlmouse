import { AUTH_LINK_MINUTES } from '../../../../lib/auth/constants';
import { TRIAL_DAYS } from '../../../../lib/billing/state-machine';
import { retryTime, SEND_COPY, type SendOutcome } from '../signup/send-link';

/** A refusal the log-in form can meet: the route's answers, less the site a log-in never sends. */
export type LoginRefusal = Exclude<SendOutcome, 'sent' | 'invalid_site'>;

/**
 * The words of Log in (design: d2 v2-auth.html, "Log in" and its states). Each refusal is a title
 * and an optional second sentence, read together by the alert. "Too many" differs from the design
 * in two words: it says "later" where the design names a clock time (the route reports no wait
 * yet), and it drops "today", since both of the route's limits count per hour
 * (`grep -n HOUR_MS app/api/auth/magic-link/route.ts`).
 */
export const LOGIN_COPY = {
  kicker: 'Step 1 of 3',
  heading: 'Log in with a link we email you.',
  lede: `No password. The link works once, for ${AUTH_LINK_MINUTES} minutes, on any device: open it on your phone and this browser stays logged out.`,
  submit: 'Send my sign-in link',
  retry: 'Try again',
  sending: 'Sending…',
  // useLinkSender's VERIFYING_COPY and one more sentence, written out: that module is a client
  // module, and a server component importing a constant from it gets a reference, not the string.
  verifying: 'One check that you are a person, then the link is sent. It usually takes a second.',
  /** With the door closed /check-email is a 404, so a sent link is said in place. */
  sent: `Open the link we just emailed you. It works once, for ${AUTH_LINK_MINUTES} minutes, on any device.`,
  newHere: {
    before: 'New here?',
    link: 'Make an account',
    after: `. An address with no account gets one from this link too, with the ${TRIAL_DAYS} days of Pro.`,
  },
  lost: { before: 'Lost access to that address?', link: 'Email support' },
  signedOut: {
    title: 'You are logged out on this browser.',
    body: 'Other devices stay signed in.',
  },
  next: {
    title: 'Log in to open that page.',
    body: 'After the link, we take you straight back to it.',
  },
  refused: {
    invalid_email: ['That does not look like an email address. Check for a missing @ or a typo.'],
    rate_limited: rateLimitedLines(null),
    failed: [
      'The link could not be sent.',
      'Your connection or our mail service did not answer. Nothing was sent. Try again.',
    ],
    verification: [SEND_COPY.verification],
  } satisfies Record<LoginRefusal, readonly string[]>,
} as const;

export const SUPPORT_MAILTO = 'mailto:support@crawlmouse.com';

/** The login form's two lines for too many links (note 189), with the time from `nextAllowedAt`. */
export function rateLimitedLines(nextAllowedAt: string | null, timeZone?: string): string[] {
  const at = retryTime(nextAllowedAt, timeZone);
  return [
    'Too many sign-in links in the last hour.',
    `Nothing was sent. Try again ${at ? `at ${at}` : 'later'}, or use the last link we sent if you still have it.`,
  ];
}
