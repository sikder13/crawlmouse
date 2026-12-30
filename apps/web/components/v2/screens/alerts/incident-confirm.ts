/**
 * What an incident email's link asks for (issue #663): `/alerts/<id>?confirm=acknowledge` ("I'm on
 * it") and `/alerts/<id>?confirm=intended` ("This is intended"). The link changes nothing. It makes
 * the page show that action ready to press, and it survives the sign-in in between.
 */
import { loginPath } from '../../../../lib/auth/login-path';

/** The link's word for each action, and the action the route takes. */
const ACTIONS = { acknowledge: 'acknowledge', intended: 'accept' } as const;

export type ConfirmParam = keyof typeof ACTIONS;
export type ConfirmAction = (typeof ACTIONS)[ConfirmParam];

export const CONFIRM_COPY = {
  acknowledge: {
    title: 'Is someone working on this incident?',
    lead: 'Nothing is saved until you confirm. The incident stays open until the problem is gone.',
    button: 'I’m on it',
    done: 'Saved. You are on it, and the incident stays open.',
  },
  accept: {
    title: 'Did you mean to make this change?',
    lead: 'Nothing is saved until you confirm. It closes the incident, and the same cause will not open another.',
    button: 'This is intended',
    done: 'Saved as intended. The incident is closed.',
  },
  already: 'This was already saved. Nothing changed.',
  closed: 'This incident is already closed. Nothing changed.',
  signedOut: 'You are signed out. Sign in, then confirm again.',
  role: 'Your role cannot answer incidents. Ask the account owner or an account manager.',
  plan: 'Answering incidents needs Pro or Agency.',
  gone: 'This incident is not available to you.',
  failed: 'It was not saved. Try again.',
} as const;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The page's `confirm` value when it is one of the two words, once; anything else is ignored. */
export function confirmParam(value: string | string[] | undefined): ConfirmParam | null {
  return typeof value === 'string' && Object.hasOwn(ACTIONS, value)
    ? (value as ConfirmParam)
    : null;
}

/**
 * The action to show ready to confirm. `stored` is the incident as `readIncidentForPage` returned it,
 * or null when the page shows a sample: a sample asks for nothing, a closed incident neither, and one
 * already acknowledged does not ask for it again.
 */
export function pendingConfirm(
  stored: { acknowledged_at: string | null; closed_at: string | null } | null,
  value: string | string[] | undefined,
): ConfirmAction | null {
  const param = confirmParam(value);
  if (stored === null || param === null || stored.closed_at !== null) return null;
  if (param === 'acknowledge' && stored.acknowledged_at !== null) return null;
  return ACTIONS[param];
}

/**
 * Where a signed-out reader of the page signs in, and comes back to. The way back is built here from
 * the incident's id and one of the two words, so nothing else of the address, and no address a link
 * supplies, is carried. An id that is not one goes back to the list.
 */
export function incidentLoginPath(
  id: string,
  value?: string | string[],
): ReturnType<typeof loginPath> {
  if (!ID.test(id)) return loginPath('/alerts');
  const param = confirmParam(value);
  return loginPath(`/alerts/${id}${param === null ? '' : `?confirm=${param}`}`);
}
