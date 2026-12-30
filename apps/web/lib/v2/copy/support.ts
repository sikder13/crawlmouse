/**
 * The words of in-product support (CC-33 D5): the support email's fixed subject and prompt, the
 * error screen, and the links on Settings and the fix page. The ids the email carries are added by
 * `supportMailto` (lib/v2/support/mailto.ts); nothing here holds an id.
 */

/** The support address: the footer shows it (components/v2/footer-links.ts) and the link mails it. */
export const SUPPORT_EMAIL = 'support@crawlmouse.com';

export const SUPPORT_COPY = {
  mail: {
    subject: {
      general: 'Crawlmouse support',
      error: 'Crawlmouse: a page showed an error',
      fix: 'Crawlmouse: something is wrong with a fix',
    },
    /** The line after the ids, where the reader starts writing. */
    prompt: {
      general: 'Your question:',
      error: 'What were you doing when it happened?',
      fix: 'What is wrong with this fix?',
    },
  },
  error: {
    title: 'This page stopped with an error.',
    /** What happened, in one sentence. */
    what: 'Something went wrong while the page was loading, and the error was reported to us.',
    retry: 'Try again',
    support: 'Email support',
    reference: (eventId: string) => `Reference: ${eventId}`,
    /** Where the reference goes before Sentry has answered with one, or if it does not. */
    referencePending:
      'The reference appears here once the report reaches us; the support email works without it.',
    /** The card that says what the support email carries: each row only when the email has it. */
    email: {
      title: 'What your email to support will include',
      page: 'Page',
      site: 'Site',
      reference: { term: 'Reference', text: 'The one above, so we can find the error’s report.' },
      firstLine: 'Add one line of your own',
    },
  },
  /** The last resort (`global-error.tsx`): the root layout itself failed. */
  global: {
    title: 'Crawlmouse stopped with an error.',
    what: 'The whole page failed to load, and the error was reported to us. Nothing you saved is affected.',
  },
  settings: { lead: 'A question about this account?', link: 'Email support' },
  fix: { lead: 'Something wrong with this fix?', link: 'Tell us' },
} as const;
