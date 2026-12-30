/**
 * Whether a sprint switch is on for an account, for work no signed-in user asks for: on for every
 * account, or in preview for one with an active seat held by a listed user id.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { sprintPreviewUsers, type SprintSwitch } from './sprint-flags';

type Env = Readonly<Record<string, string | undefined>>;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function onForAccount(
  state: SprintSwitch,
  env: Env,
  sb: SupabaseClient,
  accountId: string,
): Promise<boolean> {
  if (state !== 'preview') return state === 'on';
  // The column is a uuid: one entry that is not would fail the read for every listed user.
  const users = sprintPreviewUsers(env).filter((id) => UUID.test(id));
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
