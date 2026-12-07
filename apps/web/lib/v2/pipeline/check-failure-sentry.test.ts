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

import {
  MAX_MESSAGE_BYTES,
  REPORT_FLUSH_MS,
  sentryCheckFailureReporter,
} from './check-failure-sentry';

describe('sentryCheckFailureReporter', () => {
  beforeEach(() => {
    calls.length = 0;
    captureMessage.mockClear();
    flush.mockClear();
  });

  it('sends an error event tagged check-failed and the reason, then waits for it to leave', async () => {
    await sentryCheckFailureReporter({
      checkId: 'cc39c3dd',
      runId: 'run-cc39',
      reason: 'internal',
      error: { name: 'Error', message: 'HTTP 504 FUNCTION_INVOCATION_TIMEOUT' },
    });
    expect(captureMessage).toHaveBeenCalledTimes(1);
    const [msg, opts] = captureMessage.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toBe('check.failed');
    expect(opts).toEqual({
      level: 'error',
      tags: { signal: 'check-failed', reason: 'internal' },
      extra: {
        checkId: 'cc39c3dd',
        runId: 'run-cc39',
        error: { name: 'Error', message: 'HTTP 504 FUNCTION_INVOCATION_TIMEOUT' },
      },
    });
    expect(flush).toHaveBeenCalledWith(REPORT_FLUSH_MS);
    expect(calls).toEqual(['capture', 'flush']);
  });

  it('cuts the message, which can carry a crawled URL, to its byte budget without splitting a pair', async () => {
    await sentryCheckFailureReporter({
      checkId: 'c',
      runId: null,
      reason: 'build_failed',
      error: { name: 'Error', message: `${'x'.repeat(MAX_MESSAGE_BYTES - 1)}😀 and more` },
    });
    const [, opts] = captureMessage.mock.calls[0] as [
      string,
      { extra: { error: { message: string } } },
    ];
    const message = opts.extra.error.message;
    expect(new TextEncoder().encode(message).length).toBeLessThanOrEqual(MAX_MESSAGE_BYTES);
    expect(message).toBe('x'.repeat(MAX_MESSAGE_BYTES - 1));
  });
});
