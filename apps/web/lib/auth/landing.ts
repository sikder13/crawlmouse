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
import type { Tier } from '../entitlement-v2';
import {
  runFirstLogin,
  type DoorEvent,
  type FirstLoginDeps,
  type FirstLoginResult,
} from './first-login';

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
  /** What the Continue page says before going on; absent when the sign-in decided nothing to say. */
  said?: LandingSaid;
}

/**
 * The sign-in's outcome for the Continue page (lane e2, screens 27-29). Only what was decided is here:
 * a trial the ledger refused is `started: false`; a trial not offered, or one that failed, is absent,
 * so the page names no cause it does not have.
 */
export interface LandingSaid {
  trial?: { started: true; endsAt: string; zone: string } | { started: false };
  site?:
    | { host: string; added: true; checkStarted: boolean }
    | { host: string; added: false; limit: number; tier: Tier };
}

function saidOf(r: FirstLoginResult): LandingSaid | undefined {
  const said: LandingSaid = {};
  if (r.trial === 'started' && r.trialEndsAt !== undefined && r.zone !== undefined)
    said.trial = { started: true, endsAt: r.trialEndsAt, zone: r.zone };
  else if (r.trial === 'denied') said.trial = { started: false };
  if (r.site?.added === true)
    said.site = { host: r.site.host, added: true, checkStarted: r.site.firstCheck === 'requested' };
  else if (r.site?.added === false) said.site = r.site;
  return said.trial === undefined && said.site === undefined ? undefined : said;
}

export async function afterSignIn(
  deps: { firstLogin: FirstLoginDeps; claim: ClaimDeps; report: Report },
  input: LandingInput,
): Promise<Landing> {
  const events: DoorEvent[] = [];
  const { user } = input;
  let siteFull = false;
  let said: LandingSaid | undefined;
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
      said = saidOf(r);
    } catch {
      deps.report('first-login-failed', { userId: user.id });
    }
  }

  const checkId = bound ? claimFromNext(input.next) : null;
  // A site named on sign-up that the plan had no room for is said, not dropped in silence.
  const withSaid = (dest: string | null): Landing =>
    said === undefined ? { dest, events } : { dest, events, said };
  if (checkId === null) return withSaid(siteFull ? SITES_FULL_DEST : null);
  try {
    const claimed = await claimCheck(deps.claim, { checkId, userId: user.id });
    return withSaid(claimed.ok ? DASHBOARD : claimRefusedDest(claimed.code));
  } catch {
    deps.report('claim-failed', { userId: user.id });
    return withSaid(claimRefusedDest('failed'));
  }
}
