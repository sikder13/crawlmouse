/**
 * What /settings, /settings/delete, /settings/integrations and /alerts say when a form sends the
 * reader back (CC-27b review, item 6; CC-28 D8): `?saved=1` or `?email=sent` on Settings, `?saved=1`
 * on Integrations, `?sent=1` on the delete step, and `?error=<code>` on all four, with a sentence for each code the routes behind them answer
 * (settings-notices.test.ts reads the codes from the routes' sources). A code with no sentence here
 * gets the generic one. Alerts has no success line: its route sends a form back with none.
 */

import { NAME_MAX } from '../account/profile-bounds';
import { numberWord } from '../words';

export const SETTINGS_NOTICES = {
  saved: 'Saved.',
  slackTested:
    'A test message was sent. If it is not in the channel within a minute, check the webhook in Slack.',
  emailSent:
    'We sent a confirmation link to the new address. The change takes effect when you open it, and the old address gets a notice with a link to undo it.',
  deleteSent:
    'The confirmation link is on its way to your sign-in address. Nothing is deleted until you confirm on the page it opens.',
  unknown:
    'That did not go through. Try again; if it keeps happening, write to support@crawlmouse.com.',
} as const;

/**
 * Settings of an account that is not the reader's own personal account (CC-31 D2b): what the page
 * says where it would offer the sign-in address change and Delete, which belong to that account
 * (the routes answer `personal_account_only`, below).
 */
export const OWN_ACCOUNT_COPY = {
  address: 'Your sign-in address belongs to your own account. Switch to it to change the address.',
  deletion: 'Deleting your account is done from your own account. Switch to it to delete.',
  switchTo: 'Switch to your own account',
} as const;

/**
 * The delete step's sentences where they differ from the routes' (CC-39 D4, walk-findings item 9).
 * `email_change_pending` holds a deletion while the change's confirmation link is live and, once the
 * change applies, while its undo link is (`email_change_live`): the step names both, and the undo
 * link's days.
 */
export const DELETE_BLOCKED_SENTENCES = {
  email_change_pending: (undoDays: number) =>
    `The sign-in address is being changed, so the account cannot be deleted yet: deleting waits until the change’s confirmation link is used or expires and, once the change applies, for the ${numberWord(undoDays)} days its undo link works.`,
} as const;

/** Said by the Slack field before it posts, and by the page after a post it did not stop. */
export const SLACK_ADDRESS_REFUSED =
  'That is not a Slack webhook address we can use. It starts with https://hooks.slack.com/services/. Nothing was changed.';

/** The same for the name in Settings. */
export const NAME_TOO_LONG = `The name can have at most ${NAME_MAX} characters, so nothing was saved.`;

export const REFUSAL_SENTENCES: Readonly<Record<string, string>> = {
  // Who may act
  auth_required: 'Your session has ended. Sign in again, then try once more.',
  no_account: 'This sign-in has no account to change.',
  account_ambiguous:
    'You sit on more than one account; open the one you mean from the dashboard first.',
  not_found: 'That is not part of this account.',
  role_refused: 'Only the account’s owner or an account manager can change these settings.',
  not_owner: 'Only the account’s owner can delete it.',
  email_change_owner_only: 'Only the account’s owner can change the sign-in address.',
  personal_account_only:
    'Your sign-in address and deleting your account belong to your own account. Switch to it, then try again.',
  upgrade_required: 'Slack alerts need Pro or Agency.',
  slack_not_connected: 'Slack is not connected, so there is nowhere to send a test.',
  slack_unreachable:
    'Slack could not be reached just now, so no test message was sent. Try again in a minute.',
  slack_failed:
    'Slack did not take the test message. Check that the webhook is still active in Slack, or replace it.',
  // One client's alert route (issue #647)
  agency_required: 'Alerts for each client need the Agency plan. Nothing was changed.',
  slack_address_refused: SLACK_ADDRESS_REFUSED,
  webhook_address_refused:
    'That webhook address cannot be used. It must start with https:// and its name must lead to a public server. Nothing was changed.',
  webhook_unknown: 'That webhook is not one this client can use. Nothing was changed.',
  address_unavailable:
    'A Slack or webhook address for one client cannot be saved yet, so nothing was changed. Leave both address fields empty to save the rest.',
  // What was sent
  invalid: 'Something in the form was not accepted. Check it and save again.',
  method_not_allowed: 'That form could not be sent that way. Reload the page and try again.',
  invalid_email: 'That is not an email address we can send to.',
  name_too_long: NAME_TOO_LONG,
  zone_refused: 'That time zone is not one of the list’s. Choose one from it; nothing was saved.',
  same_address: 'That is already the sign-in address.',
  hostname_mismatch: 'The hostname you typed does not match. Type it exactly as shown.',
  // The state of the account
  rate_limited: 'Too many tries today. Try again tomorrow.',
  email_change_pending:
    'An email change is waiting on its confirmation link. Confirm it or let it expire, then try again.',
  deletion_pending:
    'The account’s deletion is under way, so the sign-in address cannot change. Use the restore link in the deletion email to stop it.',
  account_deleting: 'This account is being deleted, so it cannot be changed.',
  address_taken: 'That address already signs in to another account.',
  try_again: 'Something changed while that was saved. Try again.',
  auth_failed: 'The sign-in service did not answer. Try again in a few minutes.',
  // Seats are managed in a later step (CC-31), so the sentence does not send the reader to a page.
  others_seated:
    'Other people are seated on this account, so it cannot be deleted while they are. Write to support@crawlmouse.com to remove their seats.',
  // erase_person_refusals' code; deletion_refusal leaves it out today. True of any live status: the
  // purge cancels whatever is still running when it erases the account.
  live_subscription:
    'The account’s subscription is still running. It ends when the account is erased, if it has not ended before.',
  v1_subscription:
    'A subscription from the earlier plan is still running. Cancel it in the billing portal first.',
  // An emailed link
  invalid_link: 'That link has been used, has expired, or was replaced by a newer one.',
  link_unusable: 'That link has been used, has expired, or was replaced by a newer one.',
  not_confirmed: 'That restore link belongs to a deletion that was never confirmed.',
  already_confirmed:
    'This deletion is already confirmed. The restore link in the deletion email undoes it for seven days.',
  window_closed: 'The seven days to restore the account have passed.',
};

export interface Notice {
  tone: 'ok' | 'error';
  text: string;
  /** Set where a page draws more than the sentence: the address change's link went out. */
  kind?: 'email_sent';
}

type Query = Readonly<Record<string, string | string[] | undefined>>;

/** The line a page shows for its query, or null. An error code is read ahead of a success line. */
export function settingsNotice(
  query: Query,
  page: 'settings' | 'delete' | 'alerts' | 'integrations',
): Notice | null {
  const error = query.error;
  if (error !== undefined) {
    const known = typeof error === 'string' && Object.hasOwn(REFUSAL_SENTENCES, error);
    return { tone: 'error', text: known ? REFUSAL_SENTENCES[error]! : SETTINGS_NOTICES.unknown };
  }
  if (page === 'settings') {
    if (query.email === 'sent')
      return { tone: 'ok', text: SETTINGS_NOTICES.emailSent, kind: 'email_sent' };
    if (query.saved === '1') return { tone: 'ok', text: SETTINGS_NOTICES.saved };
    return null;
  }
  if (page === 'alerts') return null;
  if (page === 'integrations') {
    if (query.tested === '1') return { tone: 'ok', text: SETTINGS_NOTICES.slackTested };
    return query.saved === '1' ? { tone: 'ok', text: SETTINGS_NOTICES.saved } : null;
  }
  return query.sent === '1' ? { tone: 'ok', text: SETTINGS_NOTICES.deleteSent } : null;
}
