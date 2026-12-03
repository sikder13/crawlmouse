/**
 * What the sign-in POST does after Supabase has verified the link and set the session, when the v2
 * door is on: the first-login hook, then the claim a Keep asked for, then where to land.
 *
 * A failure here never fails the sign-in: the session is already set, so the person lands on the
 * dashboard and the failure goes to Sentry (account id only).
 */
import { claimCheck, type ClaimDeps } from './claim';
import {
  bindingMatches,
  bindingMismatch,
  claimFromNext,
  claimRefusedDest,
  SITES_FULL_DEST,
  DASHBOARD,
  type SignupCarry,
} from './continue-intent';
import type { FirstTouch } from '../analytics/first-touch';
import type { Report } from './door-store';
import { runFirstLogin, type DoorEvent, type FirstLoginDeps } from './first-login';

export interface SignedInUser {
  id: string;
  email?: string;
  email_confirmed_at?: string | null;
  last_sign_in_at?: string | null;
}

export interface LandingInput {
  user: SignedInUser;
  /** The `post_login_next` cookie, unvalidated. */
  next: string | undefined;
  /** The `cm_auth_for` cookie: whom this browser's last magic-link request, which set `next` and `signup`, was for. */
  boundTo: string | undefined;
  signup: SignupCarry | null;
  device: string | null;
  ip: string;
  /** The browser's `cm_ft` record, re-checked, when consent allows reading it; else null. */
  firstTouch: FirstTouch | null;
}

export interface Landing {
  /** A same-origin path, or null for "the v1 rule decides" (the validated `next`, else /dashboard). */
  dest: string | null;
  events: DoorEvent[];
}

export async function afterSignIn(
  deps: { firstLogin: FirstLoginDeps; claim: ClaimDeps; report: Report },
  input: LandingInput,
): Promise<Landing> {
  const events: DoorEvent[] = [];
  const { user } = input;
  let siteFull = false;
  // The named site and a Keep's claim were asked for by one address; they count only when the link
  // signed that address in (not someone else's link opened in the same browser).
  const bound = bindingMatches(input.boundTo, user.email);
  // Another address's link opened in a browser that asked for one: this browser's device id is the
  // victim's, and recording it under the other account would refuse the victim's own trial later.
  // Its first touch is the victim's too, so it is not recorded for the other account either.
  const foreign = bindingMismatch(input.boundTo, user.email);
  const device = foreign ? null : input.device;
  if (user.email) {
    try {
      const r = await runFirstLogin(deps.firstLogin, {
        userId: user.id,
        email: user.email,
        emailConfirmedAt: user.email_confirmed_at ?? null,
        lastSignInAt: user.last_sign_in_at ?? null,
        device,
        ip: input.ip,
        signup: bound ? input.signup : null,
        firstTouch: foreign ? null : input.firstTouch,
      });
      events.push(...r.events);
      siteFull = r.siteFull === true;
    } catch {
      deps.report('first-login-failed', { userId: user.id });
    }
  }

  const checkId = bound ? claimFromNext(input.next) : null;
  // A site named on sign-up that the plan had no room for is said, not dropped in silence.
  if (checkId === null) return { dest: siteFull ? SITES_FULL_DEST : null, events };
  try {
    const claimed = await claimCheck(deps.claim, { checkId, userId: user.id });
    return { dest: claimed.ok ? DASHBOARD : claimRefusedDest(claimed.code), events };
  } catch {
    deps.report('claim-failed', { userId: user.id });
    return { dest: claimRefusedDest('failed'), events };
  }
}
