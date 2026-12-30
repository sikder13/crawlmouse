/**
 * Whether a person may see and change stored incidents (issue #663). The two switches are read by
 * `incidentSwitches` (sprint-flags.ts) and asked for an account by `incidentsOn` (incidents-store.ts),
 * as the senders ask them. One check is added here: while either switch is in preview, the signed-in
 * user's own id has to be in `V2_SPRINT_PREVIEW_USERS` too.
 *
 * The environment is read at each call, so a switch changed while a request runs is seen by the check
 * before its write.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { incidentSwitches, sprintPreviewUsers } from '../sprint-flags';
import { incidentsOn } from './incidents-store';
import { engineOn } from './look-wiring';

type Env = Readonly<Record<string, string | undefined>>;

/** Whether the switches let this signed-in user in, before their account is known. */
export function incidentsOpenTo(env: Env, userId: string): boolean {
  const both = incidentSwitches(env);
  return both === 'on' || (both === 'preview' && sprintPreviewUsers(env).includes(userId));
}

/** Whether both switches are on for the account, and for this user of it. */
export async function incidentsOnFor(
  env: Env,
  sb: SupabaseClient,
  who: { accountId: string; userId: string },
): Promise<boolean> {
  return (
    incidentsOpenTo(env, who.userId) && (await incidentsOn({ env, engineOn }, sb, who.accountId))
  );
}
