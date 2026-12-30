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

/** V2_MONITORING_UI: the menu's entry for /changes reads Timeline rather than Changes. */
export const monitoringUiOn = (userId: string | null, env: Env = process.env): boolean =>
  onFor(env.V2_MONITORING_UI, userId, env);

/** V2_AGENCY_TODAY: Today in the Agency menu is a link rather than marked coming. */
export const agencyTodayOn = (userId: string | null, env: Env = process.env): boolean =>
  onFor(env.V2_AGENCY_TODAY, userId, env);
