/**
 * The sprint's feature switches (issue #642), read here and nowhere else. A switch is off unless it
 * is set: `1` turns it on for every reader, `preview` for the user ids `V2_SPRINT_PREVIEW_USERS`
 * lists (comma-separated, as `V2_BILLING_ONLY_USER` names one), whitespace ignored. Any other value
 * is off. None is a NEXT_PUBLIC_ variable, so a client bundle that imported this would read
 * undefined and see every switch off.
 */
type Env = Readonly<Record<string, string | undefined>>;

/** Whether a switch set to `value` is on for `userId`; null, a preview or an unknown reader, is no one. */
function onFor(value: string | undefined, userId: string | null, env: Env): boolean {
  const set = value?.trim();
  if (set === '1') return true;
  if (set !== 'preview' || !userId) return false;
  return (env.V2_SPRINT_PREVIEW_USERS ?? '')
    .split(',')
    .map((id) => id.trim())
    .includes(userId);
}

/**
 * V2_MONITORING_UI: the monitoring screens. The menu's entry for /changes reads Timeline rather than
 * Changes, /alerts is the incidents, the rules and the sent log, /alerts/[id] is served, and the Today
 * board links its incidents and offers "Check now".
 */
export const monitoringUiOn = (userId: string | null, env: Env = process.env): boolean =>
  onFor(env.V2_MONITORING_UI, userId, env);

/** Whether `monitoringUiOn` depends on who asks. Where it does not, a page need not read the user. */
export const monitoringUiPerUser = (env: Env = process.env): boolean =>
  env.V2_MONITORING_UI?.trim() === 'preview';

/**
 * V2_INCIDENT_ALERTS, with V2_MONITORING_ENGINE, which it sends nothing without: what
 * `incidentsOpenTo` (monitor/incident-state-switch.ts) answers, for a view that may not import that
 * server-only file.
 */
export const incidentAlertsOn = (userId: string | null, env: Env = process.env): boolean =>
  onFor(env.V2_MONITORING_ENGINE, userId, env) && onFor(env.V2_INCIDENT_ALERTS, userId, env);

/**
 * V2_WEBHOOKS_AND_DEPLOY_HOOKS: outgoing webhooks. What `onForUser(webhooksAndDeployHooks(), userId)`
 * (sprint-flags.ts) answers the webhook routes, for a view that may not import that server-only file.
 */
export const webhooksOn = (userId: string | null, env: Env = process.env): boolean =>
  onFor(env.V2_WEBHOOKS_AND_DEPLOY_HOOKS, userId, env);

/** V2_AGENCY_TODAY: Today in the Agency menu is a link rather than marked coming. */
export const agencyTodayOn = (userId: string | null, env: Env = process.env): boolean =>
  onFor(env.V2_AGENCY_TODAY, userId, env);
