/**
 * An operator's replay of a check whose save failed (issue #492): what is read before
 * `check.replay.requested` is sent, and the event. The rule itself is the database's
 * (begin_staged_persist with `replay`), which decides in one statement when the replay runs; this read
 * answers the operator at once in the cases it can already see.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { inngest } from '../../../../../inngest/client';
import type { ReplayRefusal } from '../pipeline/types';

const CheckRow = z.object({
  site_id: z.string(),
  status: z.string(),
  failure_reason: z.string().nullable(),
  queued_at: z.string(),
});

const rowsOf = async (
  what: string,
  query: PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<unknown[]> => {
  const { data, error } = await query;
  if (error) throw new Error(`replay: ${what}: ${error.message}`);
  return z.array(z.unknown()).parse(data);
};

/** Why the check cannot be replayed now, null when it can, or 'not_found'. */
export async function replayRefusal(
  admin: SupabaseClient,
  checkId: string,
): Promise<ReplayRefusal | 'not_found' | null> {
  const [found] = await rowsOf(
    'check',
    admin.from('checks').select('site_id, status, failure_reason, queued_at').eq('id', checkId),
  );
  if (found === undefined) return 'not_found';
  const check = CheckRow.parse(found);
  if (check.status !== 'failed' || check.failure_reason !== 'persist_failed') {
    return 'not_persist_failed';
  }
  const ofSite = () =>
    admin.from('checks').select('id').eq('site_id', check.site_id).neq('id', checkId);
  if ((await rowsOf('running check', ofSite().eq('status', 'running').limit(1))).length > 0) {
    return 'site_busy';
  }
  const newer = ofSite()
    .in('status', ['finished', 'partial'])
    .gt('queued_at', check.queued_at)
    .limit(1);
  return (await rowsOf('newer result', newer)).length > 0 ? 'newer_result' : null;
}

export async function requestReplay(checkId: string): Promise<void> {
  await inngest.send({ name: 'check.replay.requested', data: { checkId } });
}
