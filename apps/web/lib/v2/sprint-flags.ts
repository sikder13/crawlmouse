/**
 * The sprint's switches (issues #641 and #644), each off unless set. A switch reads `1` as on for
 * everyone and `preview` as on for the lab accounts only: those with an active seat held by a user
 * named in `V2_SPRINT_PREVIEW_USERS`, a comma-separated list of user ids. The two of issue #644 read
 * `preview` as on for the named users themselves. Any other value is off, whitespace ignored, like
 * CRAWL_PAUSED. None is a NEXT_PUBLIC_ variable; Vercel applies a change on the next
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
