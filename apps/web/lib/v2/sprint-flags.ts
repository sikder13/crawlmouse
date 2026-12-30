/**
 * The sprint's switches (issue #641), each off unless set. A switch reads `1` as on for everyone and
 * `preview` as on for the lab accounts only: those with an active seat held by a user named in
 * `V2_SPRINT_PREVIEW_USERS`, a comma-separated list of user ids. Any other value is off, whitespace
 * ignored, like CRAWL_PAUSED. Neither is a NEXT_PUBLIC_ variable; Vercel applies a change on the next
 * deployment.
 */
import 'server-only';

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
 * V2_AGENCY_TODAY (issue #647): the Today board and per-client alert routing. Its `preview` is matched
 * against the caller's own user id (`agencyTodayOn`, screen-flags.ts), not their account's.
 */
export function agencyToday(env: Env = process.env): SprintSwitch {
  return read(env.V2_AGENCY_TODAY);
}

/**
 * V2_WEBHOOKS_AND_DEPLOY_HOOKS: outgoing webhooks (issue #659). Off, no webhook is sent. The incident
 * sender asks it for the account, beside its own two switches (issue #754).
 */
export function webhooksAndDeployHooks(env: Env = process.env): SprintSwitch {
  return read(env.V2_WEBHOOKS_AND_DEPLOY_HOOKS);
}

/** The user ids `preview` is on for; none when the variable is unset. */
export function sprintPreviewUsers(env: Env = process.env): string[] {
  return (env.V2_SPRINT_PREVIEW_USERS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
}
