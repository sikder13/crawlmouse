/**
 * The steps of a replay (inngest/check-replay.ts): a check that failed `persist_failed`, saved from
 * the built file its build step stored. Its site and account are read from the database, so a check
 * of a site no account keeps is replayed as any other. The persist and finalize steps are the check
 * function's own (finish.ts).
 */
import type { CheckFinished, CheckOwner } from '../../../../../../inngest/check-events';
import type { ReplaySteps } from '../../../../../../inngest/check-replay';
import { openReplay } from '../persist';
import type { PersistInput, ReplayState } from '../types';
import type { StepDeps } from './deps';
import { finishSteps, storedPersistInput } from './finish';
import { failCheck } from './lifecycle';
import { progressOf } from './progress';
import { iso, pathOf } from './stored';

const NOTHING_YET = { pagesCrawled: 0, linksFound: 0, discovered: null, waitingSince: null };

const saveFailed = (s: ReplayState) =>
  s.status === 'failed' && s.failure_reason === 'persist_failed';
/** Put back to running by a replay that has not ended: this run's, as there is one run per check. */
const opened = (s: ReplayState) => s.status === 'running' && s.persist_replay;

/** The check's stored built file; an error that names it when it is not there or cannot be read. */
async function storedOrThrow(deps: StepDeps, check: CheckOwner): Promise<PersistInput> {
  try {
    return await storedPersistInput(deps.evidence, check);
  } catch (cause) {
    const why = cause instanceof Error ? cause.message : String(cause);
    throw new Error(
      `replay: check ${check.checkId} is left as it is: its stored built file ${pathOf(check, 'built')} could not be read (${why})`,
      { cause },
    );
  }
}

export function replaySteps(deps: StepDeps): ReplaySteps {
  const { persist, finalize } = finishSteps(deps);
  return {
    persist,
    finalize,
    async open(checkId) {
      const state = await deps.persistDb.replayState(checkId);
      const siteId = state && (await deps.store.siteOf(checkId));
      if (state === null || siteId === null) return { opened: false, refused: 'not_found' };
      if (!saveFailed(state) && !opened(state)) {
        return { opened: false, refused: 'not_persist_failed' };
      }
      const { account_id: accountId } = await deps.store.requestSite(siteId);
      const check: CheckOwner = { checkId, siteId, accountId };
      const input = await storedOrThrow(deps, check);
      if (!opened(state)) {
        const out = await openReplay(deps.persistDb, input);
        if (!out.opened) return out;
      }
      // The database opened it with an empty progress, which the check's page cannot show.
      await deps.store.progress(checkId, progressOf('grading', NOTHING_YET, 0), iso(deps.now()));
      return { opened: true, check, status: input.built.check.status as CheckFinished['status'] };
    },
  };
}

/**
 * A failed replay's check failed `persist_failed` again, with what was staged for it deleted. A check
 * that is neither open for a replay nor failed so (a run of its own has it, say) is left alone.
 */
export async function failReplay(
  deps: Pick<StepDeps, 'store' | 'persistDb'>,
  checkId: string,
): Promise<{ failed: boolean }> {
  const state = await deps.persistDb.replayState(checkId);
  if (state === null || !(opened(state) || saveFailed(state))) return { failed: false };
  const { failed } = await failCheck(deps.store, checkId, 'persist_failed');
  return { failed };
}
