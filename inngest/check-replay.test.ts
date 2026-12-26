import { describe, expect, it, vi } from 'vitest';
import {
  CHECK_REPLAY_FN_ID,
  REPLAY_FINISH_S,
  createCheckReplayFn,
  runReplay,
  type ReplayOpenOutput,
  type ReplaySteps,
} from './check-replay';
import { SAVE_WAITS_MAX } from './check';
import { inngest } from './client';

const CHECK = { checkId: 'c1', siteId: 's1', accountId: null };
const PERSISTED = { written: true, counts: {}, next: null } as never;

function rig(open: ReplayOpenOutput, persisted: unknown[] = [PERSISTED]) {
  const ids: string[] = [];
  const sent: unknown[] = [];
  const persist = vi.fn(async () => persisted.shift());
  const steps = {
    open: vi.fn(async () => open),
    persist,
    finalize: vi.fn(async () => ({})),
  } as unknown as ReplaySteps & { persist: typeof persist };
  const step = {
    run: async <T>(id: string, fn: () => Promise<T>) => {
      ids.push(id);
      return fn();
    },
    sleep: async (id: string) => {
      ids.push(id);
    },
    sendEvent: async (id: string, payload: unknown) => {
      ids.push(id);
      sent.push(payload);
    },
  };
  const run = () => runReplay({ event: { data: { checkId: 'c1' } }, step }, steps);
  return { ids, sent, steps, run };
}

type Config = Record<string, unknown> & { id: string };
const configOf = (fn: unknown): Config[] =>
  (fn as { getConfig(o: { baseUrl: URL; appPrefix: string }): Config[] }).getConfig({
    baseUrl: new URL('https://example.com/api/inngest'),
    appPrefix: inngest.id,
  });

describe('runReplay (issue #492)', () => {
  it('opens the check, persists it, sends check.finished as its own run would, then finalizes', async () => {
    const { ids, sent, steps, run } = rig({ opened: true, check: CHECK, status: 'partial' });
    expect(await run()).toEqual({ status: 'partial' });
    expect(ids).toEqual(['open', 'persist', 'emit', 'finalize']);
    expect(sent).toEqual([
      {
        id: 'check-finished:c1',
        name: 'check.finished',
        data: { ...CHECK, status: 'partial' },
      },
    ]);
    expect(steps.persist).toHaveBeenCalledWith(CHECK);
    expect(steps.finalize).toHaveBeenCalledWith(CHECK);
  });

  it.each(['not_found', 'not_persist_failed', 'site_busy', 'newer_result'] as const)(
    'a refusal (%s) ends the run: nothing is saved or sent',
    async (refused) => {
      const { ids, sent, steps, run } = rig({ opened: false, refused });
      expect(await run()).toEqual({ status: 'refused', reason: refused });
      expect(ids).toEqual(['open']);
      expect(sent).toEqual([]);
      expect(steps.persist).not.toHaveBeenCalled();
    },
  );

  // Issue #574: one big save is written at a time.
  it('an `open` that finds another big save writing sleeps and is asked again, then saves', async () => {
    const { ids, steps, run } = rig({ opened: true, check: CHECK, status: 'finished' });
    vi.mocked(steps.open)
      .mockResolvedValueOnce({ opened: false, refused: 'save_busy' })
      .mockResolvedValueOnce({ opened: false, refused: 'save_busy' });
    expect(await run()).toEqual({ status: 'finished' });
    expect(ids).toEqual([
      ...['open', 'open-wait-1', 'open-1', 'open-wait-2', 'open-2'],
      ...['persist', 'emit', 'finalize'],
    ]);
  });

  it('an `open` still refused save_busy after every wait ends the run, nothing saved', async () => {
    const { ids, steps, run } = rig({ opened: false, refused: 'save_busy' });
    expect(await run()).toEqual({ status: 'refused', reason: 'save_busy' });
    expect(ids.filter((id) => id.startsWith('open-wait-'))).toHaveLength(SAVE_WAITS_MAX);
    expect(steps.persist).not.toHaveBeenCalled();
  });

  it('a save that throws ends the run before the event and the built file’s removal', async () => {
    const { ids, sent, steps, run } = rig({ opened: true, check: CHECK, status: 'finished' });
    steps.persist.mockRejectedValue(new Error('flush_check_chunk: 57014 timeout'));
    await expect(run()).rejects.toThrow();
    expect(ids).toEqual(['open', 'persist']);
    expect(sent).toEqual([]);
    expect(steps.finalize).not.toHaveBeenCalled();
  });
});

describe('createCheckReplayFn', () => {
  it('runs on check.replay.requested, one run per check, inside its time, with a failure handler', () => {
    const [config, failure] = configOf(
      createCheckReplayFn(
        () => ({}) as ReplaySteps,
        async () => ({ failed: true }),
      ),
    );
    expect(config).toMatchObject({
      id: `${inngest.id}-${CHECK_REPLAY_FN_ID}`,
      triggers: [{ event: 'check.replay.requested' }],
      singleton: { key: 'event.data.checkId', mode: 'skip' },
      timeouts: { finish: `${REPLAY_FINISH_S}s` },
    });
    expect(failure!.id).toBe(`${inngest.id}-${CHECK_REPLAY_FN_ID}-failure`);
  });

  it('its failure handler fails the check it was for, in a step', async () => {
    const fail = vi.fn(async () => ({ failed: true }));
    const fn = createCheckReplayFn(() => ({}) as ReplaySteps, fail) as unknown as {
      opts: { onFailure: (ctx: unknown) => Promise<unknown> };
    };
    const ids: string[] = [];
    await fn.opts.onFailure({
      event: { data: { event: { data: { checkId: 'c9' } } } },
      step: {
        run: async (id: string, f: () => Promise<unknown>) => {
          ids.push(id);
          return f();
        },
      },
    });
    expect(ids).toEqual(['fail']);
    expect(fail).toHaveBeenCalledWith('c9');
  });
});
