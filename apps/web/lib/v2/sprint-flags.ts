/**
 * The sprint's switches, read per request on the server; a client component gets the value as a prop.
 * Each is off unless set: `1` turns it on for everyone, `preview` for the lab accounts alone, whose
 * user ids `V2_SPRINT_PREVIEW_USERS` lists, separated by commas. Whitespace is ignored, and any other
 * value is off.
 */
import 'server-only';

type Env = Readonly<Record<string, string | undefined>>;

function openTo(value: string | undefined, userId: string | null, env: Env): boolean {
  const mode = value?.trim();
  if (mode === '1') return true;
  if (mode !== 'preview' || !userId) return false;
  const users = (env.V2_SPRINT_PREVIEW_USERS ?? '').split(',').map((u) => u.trim());
  return users.includes(userId);
}

/** V2_RUNNING_FIRST_RESULTS: the first results card and the email request on the running audit. */
export function runningFirstResultsFor(userId: string | null, env: Env = process.env): boolean {
  return openTo(env.V2_RUNNING_FIRST_RESULTS, userId, env);
}
