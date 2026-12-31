/**
 * The sprint's switches (issues #641 and #644), each off unless set. A switch reads `1` as on for
 * everyone and `preview` as on for the lab accounts only: those with an active seat held by a user
 * named in `V2_SPRINT_PREVIEW_USERS`, a comma-separated list of user ids. The two of issue #644 read
 * `preview` as on for the named users themselves. Any other value is off, whitespace ignored, like
 * CRAWL_PAUSED. None is a NEXT_PUBLIC_ variable; Vercel applies a change on the next
 * deployment.
 */
import 'server-only';
import type { SprintPublic } from './sprint-public';

type Env = Readonly<Record<string, string | undefined>>;

export type SprintSwitch = 'off' | 'preview' | 'on';

const read = (value: string | undefined): SprintSwitch => {
  const v = value?.trim();
  return v === '1' ? 'on' : v === 'preview' ? 'preview' : 'off';
};

/**
 * V2_MONITORING_ENGINE: monitoring looks (the hourly robots.txt read, the stored daily look, the
 * manual look and the watched pages). Off, no look function is registered and no look is stored.
 */
export function monitoringEngine(env: Env = process.env): SprintSwitch {
  return read(env.V2_MONITORING_ENGINE);
}

/**
 * V2_INCIDENT_ALERTS (issue #662): incidents and their deliveries. It turns nothing on by itself;
 * `incidentSwitches` is what the incident code asks.
 */
export function incidentAlerts(env: Env = process.env): SprintSwitch {
  return read(env.V2_INCIDENT_ALERTS);
}

/**
 * V2_MONITORING_ENGINE and V2_INCIDENT_ALERTS together: off while either is off, on for everyone when
 * both are, and otherwise on for the preview accounts, which are the ones both are on for.
 */
export function incidentSwitches(env: Env = process.env): SprintSwitch {
  const both = [monitoringEngine(env), incidentAlerts(env)];
  if (both.includes('off')) return 'off';
  return both.includes('preview') ? 'preview' : 'on';
}

/**
 * V2_WEBHOOKS_AND_DEPLOY_HOOKS: outgoing webhooks (issue #659), their settings route and their sender.
 * Off, the route answers 404, no retry function is registered and nothing is sent. The incident sender
 * asks it for the account, beside its own two switches (issue #754). Also a kept site's deploy hook
 * (issue #763): off, its settings route answers 404 and its address opens nothing. A staging site's
 * hook does not ask this switch.
 */
export function webhooksAndDeployHooks(env: Env = process.env): SprintSwitch {
  return read(env.V2_WEBHOOKS_AND_DEPLOY_HOOKS);
}

/** Whether a switch is on for a signed-in user: in preview, only one listed by id. */
export function onForUser(state: SprintSwitch, userId: string, env: Env = process.env): boolean {
  return state === 'preview' ? sprintPreviewUsers(env).includes(userId) : state === 'on';
}

/**
 * V2_AGENCY_TODAY (issue #647): the Today board and per-client alert routing. Its `preview` is matched
 * against the caller's own user id (`agencyTodayOn`, screen-flags.ts), not their account's.
 */
export function agencyToday(env: Env = process.env): SprintSwitch {
  return read(env.V2_AGENCY_TODAY);
}

/**
 * V2_ACCOUNT_FRAME_FN: the viewer and the account loaders read the caller's own rows in one call
 * (`account_frame`, account/frame.ts) rather than a table at a time. The rows are the same, so there is
 * no `preview`: `1` is on, anything else is off. Leave it off where migration 20261230000002 is not
 * applied: the call fails there.
 */
export const accountFrameFn = (env: Env = process.env): boolean =>
  read(env.V2_ACCOUNT_FRAME_FN) === 'on';

/** The user ids `preview` is on for; none when the variable is unset. */
export function sprintPreviewUsers(env: Env = process.env): string[] {
  return (env.V2_SPRINT_PREVIEW_USERS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
}

function onFor(state: SprintSwitch, userId: string | null, env: Env): boolean {
  if (state !== 'preview') return state === 'on';
  return userId !== null && sprintPreviewUsers(env).includes(userId);
}

/**
 * V2_DIRECT_BUY: buy buttons beside the trials on Pricing and Home, and Pricing's link to /refunds.
 * Whether they are shown to this person; null is a visitor with no session.
 */
export const directBuyFor = (userId: string | null, env: Env = process.env): boolean =>
  onFor(read(env.V2_DIRECT_BUY), userId, env);

/** Whether they are shown to everyone: what a static page, which has no person, follows. */
export const directBuyPublic = (env: Env = process.env): boolean =>
  read(env.V2_DIRECT_BUY) === 'on';

/**
 * V2_PRO_TO_AGENCY_UPGRADE: an account on paid Pro moves its own subscription to Agency, on Stripe's
 * confirmation page (lib/billing/upgrade-v2.ts). Whether it is offered to this person, on Pricing and
 * on Plan & billing, and whether its route answers them; off, the route is a 404.
 */
export const proToAgencyUpgradeFor = (userId: string | null, env: Env = process.env): boolean =>
  onFor(read(env.V2_PRO_TO_AGENCY_UPGRADE), userId, env);

/**
 * Which sprint features the public pages may name: each on for everyone (`1`), never at `preview`.
 * - `dailyWatch` and `watchedPages`: V2_MONITORING_ENGINE, which reads the site, and V2_MONITORING_UI,
 *   which shows what was read and picks the pages.
 * - `timeline`: V2_MONITORING_UI.
 * - `incidents`: `incidentSwitches`, so V2_INCIDENT_ALERTS and the engine it turns nothing on without.
 * - `clientRouting`: `incidents` and V2_AGENCY_TODAY.
 */
export function sprintPublic(env: Env = process.env): SprintPublic {
  const ui = read(env.V2_MONITORING_UI) === 'on';
  const watched = ui && monitoringEngine(env) === 'on';
  const incidents = incidentSwitches(env) === 'on';
  const today = agencyToday(env) === 'on';
  return {
    dailyWatch: watched,
    watchedPages: watched,
    timeline: ui,
    incidents,
    webhooks: webhooksAndDeployHooks(env) === 'on',
    today,
    clientRouting: incidents && today,
    proofReports: read(env.V2_PROOF_REPORTS_V1) === 'on',
    directBuy: directBuyPublic(env),
    renewalEmail: read(env.V2_YEARLY_RENEWAL_EMAIL) === 'on',
  };
}

/**
 * V2_YEARLY_RENEWAL_EMAIL: the reminder 30 days before a yearly plan renews. Whether its job is
 * registered: on, or on for the preview users.
 */
export const renewalEmailRegistered = (env: Env = process.env): boolean =>
  read(env.V2_YEARLY_RENEWAL_EMAIL) !== 'off';

/** Whether the renewal reminder is sent to the account this person owns. */
export const renewalEmailFor = (userId: string | null, env: Env = process.env): boolean =>
  onFor(read(env.V2_YEARLY_RENEWAL_EMAIL), userId, env);

/**
 * V2_RUNNING_FIRST_RESULTS: the first results card and the email request on the running audit
 * (issue #643), for this reader. `preview` matches the reader's user id alone.
 */
export function runningFirstResultsFor(userId: string | null, env: Env = process.env): boolean {
  const mode = read(env.V2_RUNNING_FIRST_RESULTS);
  if (mode !== 'preview') return mode === 'on';
  return userId !== null && sprintPreviewUsers(env).includes(userId);
}
