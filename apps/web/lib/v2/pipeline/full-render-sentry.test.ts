/**
 * Row 17's Sentry adapter (notes 103, 116): a full render that rendered none of its planned pages,
 * and one whose function failed, each reach Sentry as an error event under one signal, told apart by
 * the message and the `failed` tag; the failed one carries the error it failed on.
 */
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

import { REPORT_FLUSH_MS } from './check-failure-sentry';
import { sentryFullRenderReporter } from './full-render-sentry';

const CHECK = '7c1f0a52-5f0b-4b53-9c0e-0d4a3a1f2c11';

describe('sentryFullRenderReporter', () => {
  beforeEach(() => {
    calls.length = 0;
    captureMessage.mockClear();
    flush.mockClear();
  });

  it('a full render whose function failed sends full_render.failed, tagged failed, with its error', async () => {
    const error = 'Error: chunk-0 threw: browser closed';
    await sentryFullRenderReporter({
      checkId: CHECK,
      summary: {
        planned: 12,
        rendered: 0,
        not_rendered: [{ reason: 'phase_threw', pages: 12 }],
        failed: true,
      },
      error,
    });
    expect(captureMessage).toHaveBeenCalledTimes(1);
    const [msg, opts] = captureMessage.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toBe('full_render.failed');
    expect(opts).toEqual({
      level: 'error',
      tags: { signal: 'full-render-nothing-rendered', reason: 'phase_threw', failed: 'true' },
      extra: {
        checkId: CHECK,
        planned: 12,
        rendered: 0,
        not_rendered: [{ reason: 'phase_threw', pages: 12 }],
        failed: true,
        error,
      },
    });
    expect(flush).toHaveBeenCalledWith(REPORT_FLUSH_MS);
    expect(calls).toEqual(['capture', 'flush']);
  });

  it('a full render that rendered none of its plan sends full_render.nothing_rendered, not failed, with no error', async () => {
    await sentryFullRenderReporter({
      checkId: CHECK,
      summary: {
        planned: 8,
        rendered: 0,
        not_rendered: [{ reason: 'timed_out', pages: 8 }],
      },
    });
    expect(captureMessage).toHaveBeenCalledTimes(1);
    const [msg, opts] = captureMessage.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toBe('full_render.nothing_rendered');
    expect(opts).toEqual({
      level: 'error',
      tags: { signal: 'full-render-nothing-rendered', reason: 'timed_out', failed: 'false' },
      extra: {
        checkId: CHECK,
        planned: 8,
        rendered: 0,
        not_rendered: [{ reason: 'timed_out', pages: 8 }],
      },
    });
    expect(calls).toEqual(['capture', 'flush']);
  });

  it('a failed render that had no plan tags its reason none', async () => {
    await sentryFullRenderReporter({
      checkId: CHECK,
      summary: { planned: 0, rendered: 0, not_rendered: [], failed: true },
      error: 'Error: plan threw',
    });
    const [msg, opts] = captureMessage.mock.calls[0] as [string, { tags: Record<string, string> }];
    expect(msg).toBe('full_render.failed');
    expect(opts.tags).toEqual({
      signal: 'full-render-nothing-rendered',
      reason: 'none',
      failed: 'true',
    });
  });
});
