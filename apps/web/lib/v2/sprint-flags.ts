/**
 * The sprint's switches, read here and nowhere else. Each is off unless set: `1` turns it on for
 * everyone, `preview` only for the user ids listed in `V2_SPRINT_PREVIEW_USERS` (separated by commas
 * or spaces), and any other value is off. Whitespace around a value is ignored, as in the other flag
 * readers. None is a NEXT_PUBLIC_ variable, so a client bundle that imported this would see them off.
 *
 * - `V2_DIRECT_BUY`: buy buttons beside the trials on Pricing and Home, and Pricing's link to /refunds.
 * - `V2_YEARLY_RENEWAL_EMAIL`: the reminder 30 days before a yearly plan renews.
 *
 * A static page has no person to compare with the list, so it follows `…Public` alone.
 */

type Env = Readonly<Record<string, string | undefined>>;

export type SwitchState = 'off' | 'preview' | 'on';

function stateOf(value: string | undefined): SwitchState {
  const v = value?.trim();
  return v === '1' ? 'on' : v === 'preview' ? 'preview' : 'off';
}

/** The user ids a switch set to `preview` is on for; none when unset. */
export function sprintPreviewUsers(env: Env = process.env): ReadonlySet<string> {
  return new Set((env.V2_SPRINT_PREVIEW_USERS ?? '').split(/[\s,]+/).filter(Boolean));
}

function onFor(state: SwitchState, userId: string | null, env: Env): boolean {
  if (state !== 'preview') return state === 'on';
  return userId !== null && sprintPreviewUsers(env).has(userId);
}

/** Whether the buy buttons are shown to this person; null is a visitor with no session. */
export const directBuyFor = (userId: string | null, env: Env = process.env): boolean =>
  onFor(stateOf(env.V2_DIRECT_BUY), userId, env);

/** Whether the buy buttons are shown to everyone. */
export const directBuyPublic = (env: Env = process.env): boolean =>
  stateOf(env.V2_DIRECT_BUY) === 'on';

/** Whether the reminder job is registered: on, or on for the preview users. */
export const renewalEmailRegistered = (env: Env = process.env): boolean =>
  stateOf(env.V2_YEARLY_RENEWAL_EMAIL) !== 'off';

/** Whether the renewal reminder is sent to the account this person owns. */
export const renewalEmailFor = (userId: string | null, env: Env = process.env): boolean =>
  onFor(stateOf(env.V2_YEARLY_RENEWAL_EMAIL), userId, env);
