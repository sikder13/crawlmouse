/**
 * The sprint's switches (issue #641), each off unless set. A switch reads `1` as on for everyone and
 * `preview` as on for the lab accounts only: those with an active seat held by a user named in
 * `V2_SPRINT_PREVIEW_USERS`, a comma-separated list of user ids. Any other value is off, whitespace
 * ignored, like CRAWL_PAUSED. Neither is a NEXT_PUBLIC_ variable; Vercel applies a change on the next
 * deployment.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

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

/** Reads a sprint switch's value, for a switch whose reader is in another file. */
export { read as sprintSwitch };

/**
 * Whether a switch is on for the person looking, by the verified user id of their session. Give null
 * for a signed-out visitor and for a page, metadata or sitemap built for no one: on at `1` only.
 */
export function sprintOnForUser(
  state: SprintSwitch,
  userId: string | null | undefined,
  env: Env = process.env,
): boolean {
  if (state !== 'preview') return state === 'on';
  return userId != null && sprintPreviewUsers(env).includes(userId);
}

/**
 * Whether a switch is on for an account, for work with no one signed in: in preview, the account
 * needs an active seat held by a listed user. `sb` is the service-role client.
 */
export async function sprintOnForAccount(
  state: SprintSwitch,
  sb: SupabaseClient,
  accountId: string,
  env: Env = process.env,
): Promise<boolean> {
  if (state !== 'preview') return state === 'on';
  const users = sprintPreviewUsers(env);
  if (users.length === 0) return false;
  const { data, error } = await sb
    .from('seats')
    .select('id')
    .eq('account_id', accountId)
    .eq('status', 'active')
    .in('user_id', users)
    .limit(1);
  if (error) throw new Error(`sprint preview: reading seats: ${error.code ?? 'error'}`);
  return (data ?? []).length > 0;
}
