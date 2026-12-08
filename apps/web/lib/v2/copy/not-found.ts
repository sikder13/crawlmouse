/**
 * The words of the site's 404 (RC-20, F-026) and of an audit or fix the reader cannot see (D2's
 * v2-404.html, screens 1 and 2). Neither names an address or says who owns one.
 *
 * How long an unkept audit lasts is the product's rule, not D2's words: it can be read for
 * ANONYMOUS_EXPIRY_HOURS after it was requested (`pipeline/request.ts` sets `expires_at`), then the
 * daily cleanup deletes it (`pipeline/expire.ts`). D2 wrote "deleted 24 hours after it finishes".
 */
import { ANONYMOUS_EXPIRY_HOURS } from '../pipeline/anonymous-expiry';

/** "1 hour", "24 hours": takes a number, so a test can give the constant another value. */
const hours = (n: number): string => `${n} ${n === 1 ? 'hour' : 'hours'}`;
const READABLE_FOR = `can be read for ${hours(ANONYMOUS_EXPIRY_HOURS)} after it was requested`;

/** The address form both pages carry: its field's label. Its button is "Start the audit". */
export const ADDRESS_FORM_LABEL = 'Audit a site: type its address';

export const NOT_FOUND_COPY = {
  /** The H1 and the title stay production's (§13); D2's screen ends the H1 with a full stop. */
  title: 'This page isn’t here',
  /** The page's meta description: production's, kept apart from the lede so it does not move. */
  description: 'The address may be mistyped, or the page may have moved.',
  lead: 'The address may be mistyped, or the page may have moved. Nothing on crawlmouse.com has this address.',
  links: [
    { label: 'Pricing', href: '/pricing' },
    { label: 'Help', href: '/help' },
  ],
  reasons: {
    title: 'The usual reasons',
    typing: { term: 'A typing slip', text: 'One letter off in a long address is enough.' },
    /** Split around its link: "… in your account: log in to see it." */
    email: {
      term: 'An audit from an email',
      before: `An audit nobody keeps ${READABLE_FOR}. A kept one is in your account:`,
      link: { label: 'log in', href: '/login' },
      after: 'to see it.',
    },
    old: {
      term: 'An old link',
      text: 'The page may have moved. Start from the home page, or look in Help.',
    },
  },
} as const;

export const AUDIT_NOT_FOUND_COPY = {
  title: 'We can’t show this audit.',
  lead: 'It may belong to an account, or it may have expired. This page reads the same either way, so it never says whether a private result exists.',
  primary: { label: 'Log in', href: '/login' },
  reasons: {
    title: 'Why it might not open',
    rows: [
      {
        term: 'It was never kept',
        text: `An audit nobody keeps ${READABLE_FOR}; the daily cleanup deletes it after that.`,
      },
      {
        term: 'It is kept in an account',
        text: 'Log in with the email of the account that keeps it. Someone else’s account stays private.',
      },
      { term: 'It was a fix', text: 'A fix opens only inside its audit, for the same people.' },
    ],
  },
} as const;
