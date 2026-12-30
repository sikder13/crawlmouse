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
 * V2_AGENCY_TODAY (issue #647): the Today board and per-client alert routing. Its `preview` is matched
 * against the caller's own user id (`agencyTodayOn`, screen-flags.ts), not their account's.
 */
export function agencyToday(env: Env = process.env): SprintSwitch {
  return read(env.V2_AGENCY_TODAY);
}

/** The user ids `preview` is on for; none when the variable is unset. */
export function sprintPreviewUsers(env: Env = process.env): string[] {
  return (env.V2_SPRINT_PREVIEW_USERS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
}

/**
 * V2_RUNNING_FIRST_RESULTS: the first results card and the email request on the running audit
 * (issue #643), for this reader. `preview` matches the reader's user id alone.
 */
export function runningFirstResultsFor(userId: string | null, env: Env = process.env): boolean {
  const mode = read(env.V2_RUNNING_FIRST_RESULTS);
  if (mode !== 'preview') return mode === 'on';
  return userId !== null && sprintPreviewUsers(env).includes(userId);
}
