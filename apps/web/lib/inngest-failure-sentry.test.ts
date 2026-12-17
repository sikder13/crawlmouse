import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
const captureMessage = vi.fn((..._: unknown[]) => void calls.push('capture'));
const flush = vi.fn(async (_ms: number) => {
  calls.push('flush');
  return true;
});
vi.mock('@sentry/nextjs', () => ({
  captureMessage: (...args: unknown[]) => captureMessage(...args),
  flush: (ms: number) => flush(ms),
}));

import { REPORT_FLUSH_MS, sentryInngestFailureReporter } from './inngest-failure-sentry';

describe('sentryInngestFailureReporter (S-02)', () => {
  beforeEach(() => {
    calls.length = 0;
    captureMessage.mockClear();
    flush.mockClear();
  });

  it('a failed step: an error event tagged with the function id, the run id and the step, then a flush', async () => {
    await sentryInngestFailureReporter({
      functionId: 'crawlmouse.alert.dispatch',
      runId: '01JRUN',
      step: { id: 'slack', name: 'slack' },
      attempt: 4,
      error: { name: 'Error', message: 'slack 500' },
    });
    expect(captureMessage).toHaveBeenCalledTimes(1);
    const [msg, opts] = captureMessage.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toBe('inngest.failed: crawlmouse.alert.dispatch › slack');
    expect(opts).toEqual({
      level: 'error',
      tags: {
        signal: 'inngest-failed',
        'inngest.function_id': 'crawlmouse.alert.dispatch',
        'inngest.run_id': '01JRUN',
        'inngest.step': 'slack',
      },
      fingerprint: ['inngest-failed', 'crawlmouse.alert.dispatch', 'slack'],
      extra: {
        functionId: 'crawlmouse.alert.dispatch',
        runId: '01JRUN',
        step: { id: 'slack', name: 'slack' },
        attempt: 4,
        error: { name: 'Error', message: 'slack 500' },
      },
    });
    expect(flush).toHaveBeenCalledWith(REPORT_FLUSH_MS);
    expect(calls).toEqual(['capture', 'flush']);
  });

  it('a run that failed outside a step: no step tag, grouped by the function', async () => {
    await sentryInngestFailureReporter({
      functionId: 'crawlmouse-founder-sweep',
      runId: '01JRUN2',
      step: null,
      attempt: 1,
      error: { name: 'TypeError', message: 'x is undefined' },
    });
    const [msg, opts] = captureMessage.mock.calls[0] as [
      string,
      { tags: Record<string, string>; fingerprint: string[] },
    ];
    expect(msg).toBe('inngest.failed: crawlmouse-founder-sweep');
    expect(opts.tags).toEqual({
      signal: 'inngest-failed',
      'inngest.function_id': 'crawlmouse-founder-sweep',
      'inngest.run_id': '01JRUN2',
    });
    expect(opts.fingerprint).toEqual(['inngest-failed', 'crawlmouse-founder-sweep', '(run)']);
  });
});

describe('the Inngest serve route registers it', () => {
  it('calls setInngestFailureReporter(sentryInngestFailureReporter) at module load', () => {
    const src = readFileSync(resolve(__dirname, '../app/api/webhooks/inngest/route.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(src).toMatch(/^setInngestFailureReporter\(\s*sentryInngestFailureReporter\s*\);?$/m);
  });
});
