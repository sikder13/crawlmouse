/**
 * The words of the pages a client report's recipient is sent to (CC-31 D8): the confirmation
 * link's, the pause link's and "Don't ask me again". Each says what the button does before it is
 * pressed; none names an address.
 */
import { REASK_WINDOW_DAYS } from '../agency/confirm-bounds';

export const RECIPIENT_COPY = {
  /** The sender, for an account that has no name. */
  someone: 'A Crawlmouse customer',
  /** On the confirmation mail, the confirmation page and the pause page (owner ruling, Q42). */
  forGood: 'You can stop these requests for good with one click.',
  /** On the pause page, after it: the second button stops the reports as the first does. */
  forGoodStopsToo: 'It stops these reports as well.',
  declineButton: 'Don’t ask me again',
  /** Under the buttons of a link that can still be pressed: who sent it, and that nothing is sent unasked. */
  footnote:
    'Sent by a Crawlmouse customer about their own site. Crawlmouse sends only what you confirm.',
  confirm: {
    title: 'Confirm these reports?',
    lines: (sender: string, host: string) => [
      `${sender} would like to send reports about ${host} to this address.`,
      'Nothing is sent until you confirm. Each report carries a link that stops them.',
    ],
    button: 'Confirm the reports',
    done: 'Confirmed. Reports will come to this address.',
  },
  pause: {
    title: 'Stop these reports?',
    lines: (sender: string, host: string) => [
      `${sender} sends reports about ${host} to this address.`,
      `The button stops them. The sender cannot start them again: they start only if you are asked to confirm again and do. You are asked at most once in ${REASK_WINDOW_DAYS} days.`,
    ],
    button: 'Stop the reports',
    done: 'Stopped. No more reports come here.',
  },
  decline: {
    title: 'Stop these requests for good?',
    lines: (sender: string, host: string) => [
      `${sender} asked to send reports about ${host} to this address.`,
      'The button stops the requests for good: you are not asked again about this site, and no report about it is sent to this address.',
    ],
    /** For a link whose mail is too old to say who asked. */
    plain: [
      'The button stops the requests for good: you are not asked again about this site, and no report about it is sent to this address.',
    ],
    button: 'Don’t ask me again',
    done: 'Done. You will not be asked again.',
  },
  gone: {
    title: 'This link can no longer be used.',
    line: 'Open the link in the mail again. If it still cannot be used, it was replaced by a newer one or has expired: the latest mail you were sent has the link that works.',
  },
} as const;
