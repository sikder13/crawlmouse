/** The Feedback form's words and limits (issue #499), shared by the form, its route and its mail. */
import { SUPPORT_EMAIL } from './support';

/** The optional kinds, in the order the form lists them. */
export const FEEDBACK_KINDS = ['Bug', 'Missing', 'Confusing', 'Idea'] as const;

/**
 * Longest message the form takes. It is stored with its kind in contact_requests.note, whose check
 * is 2000 characters, so this leaves room for the kind's line.
 */
export const FEEDBACK_MESSAGE_MAX = 1900;

export const FEEDBACK_COPY = {
  button: 'Feedback',
  title: 'What should we fix or add?',
  message: 'Your message',
  kind: 'Kind (optional)',
  noKind: 'Not sure',
  send: 'Send',
  sending: 'Sending',
  cancel: 'Cancel',
  close: 'Close',
  thanks: 'Thank you. Your feedback was sent.',
  thanksDetail: 'If it needs an answer, we reply to the email address on your account.',
  errors: {
    empty: 'Write a message first.',
    auth_required: 'You are signed out. Sign in again, then send your feedback.',
    rate_limited: `That is the most feedback you can send today. Email ${SUPPORT_EMAIL} instead.`,
    failed: `Your feedback did not send. Try again, or email ${SUPPORT_EMAIL}.`,
  },
} as const;
