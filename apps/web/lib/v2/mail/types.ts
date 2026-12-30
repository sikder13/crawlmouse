/**
 * The mailer's shared types (CC-28 D1, D2). Every v2 email is one of `MAIL_KINDS`; the list is the
 * `email_sends.kind` check as migration 20261115000001's section K sets it last: CC-28's kinds, CC-29's
 * `agency_plus_contact`, CC-31's three (20261114000002) and CC-33's two founder kinds. send.test.ts
 * ("the kinds") reads the migrations, and __tests__/v2-033-mail-kinds.test.ts reads the list from a
 * database with every migration applied.
 */

export const MAIL_KINDS = [
  'check_notify',
  'fix_to_developer',
  'trial_reminder',
  'email_change_confirm',
  'email_change_notice',
  'account_delete',
  'alert',
  'weekly_summary',
  'agency_plus_contact',
  // CC-31: a seat's invitation, and the two mails of a client report schedule.
  'seat_invite',
  'report_confirm',
  'client_report',
  // CC-33: the founder's instant notices and digests.
  'founder_event',
  'founder_digest',
] as const;
/**
 * Kinds the code sends whose migration is not in this repository's list yet, so `MAIL_KINDS`, which
 * the tests hold equal to the migrations, does not name them. `renewal_reminder` joins `MAIL_KINDS`
 * with the migration that adds it (#638); until a database has it, a claim for it is refused and
 * nothing is sent. Its one sender is registered only with V2_YEARLY_RENEWAL_EMAIL set.
 */
export const LATER_MAIL_KINDS = ['renewal_reminder'] as const;
export type MailKind = (typeof MAIL_KINDS)[number] | (typeof LATER_MAIL_KINDS)[number];

/**
 * Account mail (D7): about the person's own account, so it carries no unsubscribe and a suppression
 * does not stop it. The others are what `email_kind_suppressible` in the migration answers true for.
 * CC-31 adds two that a suppression does not stop either: a seat's invitation, which is the one way
 * into the seat, and the confirmation asked of a client's contact before any report is sent to it.
 * CC-33's founder notices and digest are in this class too (questions Q1): the founder sender
 * (lib/v2/ops/founder.ts) mails them to FOUNDER_NOTIFY_TO and to no other address.
 */
export const ACCOUNT_KINDS: ReadonlySet<MailKind> = new Set<MailKind>([
  'trial_reminder',
  'email_change_confirm',
  'email_change_notice',
  'account_delete',
  'seat_invite',
  'report_confirm',
  'founder_event',
  'founder_digest',
  'renewal_reminder',
]);

/**
 * Mail to our own inbox (CC-29: an Agency Plus request, to the sales inbox). Like account mail it
 * carries no unsubscribe and a suppression does not stop it: `email_kind_suppressible` answers false
 * for it, so a bounce recorded against that inbox cannot silence the requests sent to it.
 */
export const OWN_INBOX_KINDS: ReadonlySet<MailKind> = new Set<MailKind>(['agency_plus_contact']);

/**
 * The kinds whose List-Unsubscribe is a seat's signed link (D7), and what the link turns off. A
 * client report carries List-Unsubscribe as well: its target is the schedule's pause link, which the
 * report's handler builds (handlers.ts).
 */
export const UNSUBSCRIBE_KIND = {
  alert: 'alerts',
  weekly_summary: 'summary',
} as const satisfies Partial<Record<MailKind, string>>;
export type UnsubscribeKind = (typeof UNSUBSCRIBE_KIND)[keyof typeof UNSUBSCRIBE_KIND];

/** A file sent with a message (R-1: a client report's PDF). */
export interface MailAttachment {
  /** Letters, digits, dots and hyphens only (`reportFileName`); `buildOutgoing` refuses others. */
  filename: string;
  content: Uint8Array;
}

/** What a template renders: a pure function of its input (D2). */
export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
  /** Files sent with the message; none when absent. */
  attachments?: readonly MailAttachment[];
}

export type Template<I> = (input: I) => RenderedMail;

/** A message as the transport sends it: headers already validated (headers.ts). */
export interface OutgoingMail {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Extra headers, each name and value validated. */
  headers: Readonly<Record<string, string>>;
  /** The ledger key, sent to the provider as its idempotency key. */
  idempotencyKey: string;
  /** Files sent with the message; absent when there are none. */
  attachments?: readonly MailAttachment[];
}
