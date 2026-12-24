/**
 * `crawlmouse.check.replay` (issue #492): saves a check that failed `persist_failed` from its stored
 * built file, without crawling, rendering or building again. An operator asks for it
 * (POST /api/internal/checks/[id]/replay); it runs on `check.replay.requested`.
 *
 * THE STEPS. `open` reads the built file, stages it and puts the check back to running, or answers
 * why it did not; the persist steps are the check function's own (`persistAll`); then `check.finished`
 * is sent, the same event under the same id, and `finalize` removes the built file. An `open` that
 * throws (no built file, say) leaves the check failed as it was.
 *
 * One run per check at a time (`singleton`), and it ends well inside the reaper's bound, so a check
 * found running by a replay's retried `open` was opened by that same run. A run that fails gives the
 * check back its `persist_failed`; it was told failed when it first failed, so check.failed is not
 * sent again.
 */
import { inngest } from './client';
import { persistAll, sized, type CheckSteps } from './check';
import { checkFinishedEventId, type CheckFinished, type CheckOwner } from './check-events';

export const CHECK_REPLAY_FN_ID = 'crawlmouse.check.replay';

/** How long a replay may run. The reaper fails a check with no heartbeat for more than twice this. */
export const REPLAY_FINISH_S = 3600;

/** Why a check is not replayed: nothing of it was changed. */
export type ReplayRefused = 'not_found' | 'not_persist_failed' | 'site_busy' | 'newer_result';

export type ReplayOpenOutput =
  | { opened: false; refused: ReplayRefused }
  | { opened: true; check: CheckOwner; status: CheckFinished['status'] };

export interface ReplaySteps extends Pick<CheckSteps, 'persist' | 'finalize'> {
  open(checkId: string): Promise<ReplayOpenOutput>;
}

export interface ReplayStepTools {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>;
  sendEvent(
    id: string,
    payload: { id: string; name: 'check.finished'; data: CheckFinished },
  ): Promise<unknown>;
}

export type ReplayResult =
  | { status: 'refused'; reason: ReplayRefused }
  | { status: CheckFinished['status'] };

export async function runReplay(
  ctx: { event: { data: { checkId: string } }; step: ReplayStepTools },
  steps: ReplaySteps,
): Promise<ReplayResult> {
  const { step } = ctx;
  const run = <T>(id: string, fn: () => Promise<T>): Promise<T> =>
    step.run(id, async () => sized(id, await fn()));
  const out = await run('open', () => steps.open(ctx.event.data.checkId));
  if (!out.opened) return { status: 'refused', reason: out.refused };
  await persistAll(run, steps, out.check);
  await step.sendEvent('emit', {
    id: checkFinishedEventId(out.check.checkId),
    name: 'check.finished',
    data: { ...out.check, status: out.status },
  });
  await run('finalize', () => steps.finalize(out.check));
  return { status: out.status };
}

/** `fail` gives a check this replay opened its `persist_failed` back, and leaves any other alone. */
export function createCheckReplayFn(
  steps: () => ReplaySteps,
  fail: (checkId: string) => Promise<{ failed: boolean }>,
) {
  return inngest.createFunction(
    {
      id: CHECK_REPLAY_FN_ID,
      singleton: { key: 'event.data.checkId', mode: 'skip' },
      timeouts: { finish: `${REPLAY_FINISH_S}s` },
      retries: 2,
      onFailure: async ({ event, step }) => {
        await step.run('fail', () => fail(event.data.event.data.checkId));
      },
    },
    { event: 'check.replay.requested' },
    ({ event, step }) =>
      runReplay(
        {
          event,
          step: {
            run: <T>(id: string, fn: () => Promise<T>) => step.run(id, fn) as Promise<T>,
            sendEvent: (id, payload) => step.sendEvent(id, payload),
          },
        },
        steps(),
      ),
  );
}
