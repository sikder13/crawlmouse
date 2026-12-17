/**
 * S-02: a step or run that fails its final attempt reaches the reporter with its function id and run
 * id. The functions below run through the SDK's own execution engine (the V1 engine the serve
 * handler uses), with the client's real middleware stack, so the attempt numbers and the error the
 * middleware sees are the SDK's.
 */
import { NonRetriableError } from 'inngest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inngest } from './client';
import {
  failureReportingMiddleware,
  setInngestFailureReporter,
  type InngestFailureReport,
} from './failure-reporting';

/** The SDK's ExecutionVersion.V1 (not exported). */
const V1 = 1;

type AnyFn = ReturnType<typeof inngest.createFunction>;

/** Runs one invocation of `fn`, as Inngest would call it on `attempt` of `maxAttempts`. */
async function invoke(
  fn: AnyFn,
  opts: {
    attempt: number;
    maxAttempts: number;
    runId?: string;
    stepState?: Record<string, unknown>;
  },
) {
  const runId = opts.runId ?? '01JRUNIDFORCEDFAILURE0000';
  const event = { name: 'audit.failed', data: { auditId: 'a', reason: 'r' }, id: 'e1', ts: 1 };
  const execution = (
    fn as unknown as {
      createExecution: (o: unknown) => { start: () => Promise<{ type: string }> };
    }
  ).createExecution({
    version: V1,
    partialOptions: {
      client: inngest,
      data: { event, events: [event], runId, attempt: opts.attempt, maxAttempts: opts.maxAttempts },
      runId,
      stepState: opts.stepState ?? {},
      stepCompletionOrder: Object.keys(opts.stepState ?? {}),
      reqArgs: [],
      headers: {},
      isFailureHandler: false,
    },
  });
  return execution.start();
}

function capture() {
  const reports: InngestFailureReport[] = [];
  setInngestFailureReporter((r) => {
    reports.push(r);
  });
  return reports;
}

afterEach(() => setInngestFailureReporter(null));

const failingStep = (id: string, retries: 0 | 1 | 2 = 2) =>
  inngest.createFunction({ id, retries }, { event: 'audit.failed' }, async ({ step }) => {
    await step.run('forced-failure', () => {
      throw new Error('forced test failure');
    });
  });

describe('the client carries the failure-reporting middleware', () => {
  it('is registered on the shared client', () => {
    const stack = (inngest as unknown as { middleware: Promise<unknown> | unknown })['middleware'];
    expect(stack).toBeDefined();
    const options = (inngest as unknown as { options: { middleware?: unknown[] } }).options;
    expect(options.middleware).toContain(failureReportingMiddleware);
  });
});

describe('a step that fails its final attempt is reported', () => {
  it('with the function id, the run id and the step id', async () => {
    const reports = capture();
    const fn = failingStep('s02-forced-step-failure', 2);
    await invoke(fn, { attempt: 2, maxAttempts: 3, runId: 'run-final' });
    expect(reports).toEqual([
      {
        functionId: 's02-forced-step-failure',
        runId: 'run-final',
        step: { id: 'forced-failure', name: 'forced-failure' },
        attempt: 2,
        error: { name: 'Error', message: 'forced test failure' },
      },
    ]);
  });

  it('is not reported on an attempt Inngest will retry', async () => {
    const reports = capture();
    const fn = failingStep('s02-forced-step-retry', 2);
    for (const attempt of [0, 1]) await invoke(fn, { attempt, maxAttempts: 3 });
    expect(reports).toEqual([]);
  });

  it('a NonRetriableError is final on its first attempt', async () => {
    const reports = capture();
    const fn = inngest.createFunction(
      { id: 's02-non-retriable-step', retries: 4 },
      { event: 'audit.failed' },
      async ({ step }) => {
        await step.run('refuse', () => {
          throw new NonRetriableError('no point retrying');
        });
      },
    );
    await invoke(fn, { attempt: 0, maxAttempts: 5 });
    expect(reports.map((r) => [r.functionId, r.step?.id, r.error.message])).toEqual([
      ['s02-non-retriable-step', 'refuse', 'no point retrying'],
    ]);
  });

  it('the run that then ends on that step’s error is not reported a second time', async () => {
    const reports = capture();
    const fn = failingStep('s02-step-then-run', 2);
    // The step failed its last attempt in an earlier invocation; Inngest gives the next one its error.
    const { createHash } = await import('node:crypto');
    const hashed = createHash('sha1').update('forced-failure').digest('hex');
    // On the run's final attempt, so only the StepError rule keeps it from a second report.
    await invoke(fn, {
      attempt: 2,
      maxAttempts: 3,
      stepState: {
        [hashed]: { id: hashed, error: { name: 'Error', message: 'forced test failure' } },
      },
    });
    expect(reports).toEqual([]);
  });
});

describe('a run that fails its final attempt outside any step is reported', () => {
  const failingRun = (id: string) =>
    inngest.createFunction({ id, retries: 1 }, { event: 'audit.failed' }, async () => {
      throw new Error('run-level failure');
    });

  it('with the function id and the run id, and no step', async () => {
    const reports = capture();
    await invoke(failingRun('s02-run-failure'), { attempt: 1, maxAttempts: 2, runId: 'run-x' });
    expect(reports).toEqual([
      {
        functionId: 's02-run-failure',
        runId: 'run-x',
        step: null,
        attempt: 1,
        error: { name: 'Error', message: 'run-level failure' },
      },
    ]);
  });

  it('is not reported before its final attempt', async () => {
    const reports = capture();
    await invoke(failingRun('s02-run-failure-early'), { attempt: 0, maxAttempts: 2 });
    expect(reports).toEqual([]);
  });
});

describe('reporting never changes a run', () => {
  it('a successful run reports nothing', async () => {
    const reports = capture();
    const fn = inngest.createFunction(
      { id: 's02-ok', retries: 0 },
      { event: 'audit.failed' },
      async ({ step }) => step.run('fine', () => 'ok'),
    );
    await invoke(fn, { attempt: 0, maxAttempts: 1 });
    expect(reports).toEqual([]);
  });

  it('a reporter that throws leaves the run’s own outcome as it was', async () => {
    setInngestFailureReporter(() => {
      throw new Error('tracker down');
    });
    const fn = failingStep('s02-reporter-throws', 0);
    const withThrowing = await invoke(fn, { attempt: 0, maxAttempts: 1 });
    setInngestFailureReporter(null);
    const without = await invoke(fn, { attempt: 0, maxAttempts: 1 });
    expect(withThrowing.type).toBe(without.type);
  });

  it('a reporter turned off is not called', async () => {
    const spy = vi.fn();
    setInngestFailureReporter(spy);
    setInngestFailureReporter(null);
    await invoke(failingStep('s02-no-reporter', 0), { attempt: 0, maxAttempts: 1 });
    expect(spy).not.toHaveBeenCalled();
  });

  it('a long error message is cut before it is reported', async () => {
    const reports = capture();
    const fn = inngest.createFunction(
      { id: 's02-long-message', retries: 0 },
      { event: 'audit.failed' },
      async ({ step }) => {
        await step.run('long', () => {
          throw new Error(`https://example.com/${'x'.repeat(700)}`);
        });
      },
    );
    await invoke(fn, { attempt: 0, maxAttempts: 1 });
    expect(reports).toHaveLength(1);
    expect(Buffer.byteLength(reports[0]!.error.message)).toBeLessThanOrEqual(500);
  });
});
