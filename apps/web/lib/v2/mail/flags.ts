/**
 * The switches of two customer messages (issue #537), each off unless its variable is `1`, so a deploy
 * that carries the code sends neither until the owner sets it. Read when a function runs.
 */
type Env = Readonly<Record<string, string | undefined>>;

/** Whether an alert rule also sends when a problem it alerted on is resolved (monitor/alert-rules.ts). */
export function recoveryNoticesOn(env: Env = process.env): boolean {
  return env.V2_RECOVERY_NOTICES?.trim() === '1';
}

/** Whether the check-notify email says a score was withheld (templates/check-notify.ts). */
export function withheldEmailOn(env: Env = process.env): boolean {
  return env.V2_WITHHELD_EMAIL?.trim() === '1';
}
