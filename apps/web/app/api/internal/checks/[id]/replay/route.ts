import { pipelineEnabled } from '@/lib/auth/flags';
import { supabaseServer } from '@/lib/supabase/server';
import { isId, notFound, refuse, serviceRefusal } from '@/lib/v2/account/route';
import { consoleAdmin, requireOperator } from '@/lib/v2/ops/operator';
import { replayRefusal, requestReplay } from '@/lib/v2/ops/replay';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Asks for a check that failed `persist_failed` to be saved from its stored built file (issue #492):
 * nothing is crawled, rendered or built again. Anyone but an operator gets 404, before anything is
 * read. The check may be of a site no account keeps. 202 once the replay is asked for; 409 with the
 * reason when the check did not fail so, its site has a check running, or a newer check of the site
 * has finished; 503 while the pipeline is off, when nothing would run it. The replay asks the
 * database the same again when it runs.
 *
 * `operator_actions` takes no action of this name, so the request is a log line with the operator's
 * id and the check's, and no record line.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const proof = await requireOperator(await supabaseServer());
  if (!proof) return notFound();
  const { id } = await params;
  if (!isId(id)) return notFound();
  const refusal = await replayRefusal(consoleAdmin(proof), id);
  if (refusal === 'not_found') return notFound();
  if (!pipelineEnabled()) return serviceRefusal('unavailable');
  if (refusal !== null) return refuse(409, refusal);
  await requestReplay(id);
  console.info(
    JSON.stringify({ event: 'ops.check_replay_requested', operatorId: proof.userId, checkId: id }),
  );
  return Response.json({ code: 'replay_requested' }, { status: 202 });
}
