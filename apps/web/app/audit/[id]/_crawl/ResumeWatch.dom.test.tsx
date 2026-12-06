// @vitest-environment jsdom
/**
 * The page of a deferred check asks for itself again from the time the rest resumes, so the running
 * view returns once the continuation has started (R1, owner choice d). Before that time it asks
 * nothing: the check is waiting by design, and the stream has nothing to say.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RESUME_POLL_MS, ResumeWatch } from './ResumeWatch';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse('2026-11-06T13:00:00Z');
const MINUTE = 60_000;

let root: Root | null = null;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  refresh.mockClear();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.useRealTimers();
});

function mount(until: string | null) {
  const host = document.createElement('div');
  root = createRoot(host);
  act(() => root!.render(<ResumeWatch until={until} />));
}

describe('ResumeWatch', () => {
  it('asks nothing before the resume time, then asks at it and every RESUME_POLL_MS after', () => {
    mount('2026-11-06T14:20:00Z');
    act(() => vi.advanceTimersByTime(80 * MINUTE - 1));
    expect(refresh).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(RESUME_POLL_MS * 3));
    expect(refresh).toHaveBeenCalledTimes(4);
  });

  it('a resume time that has passed, or none, asks straight away and keeps asking', () => {
    for (const until of ['2026-11-06T12:00:00Z', null]) {
      refresh.mockClear();
      mount(until);
      act(() => vi.advanceTimersByTime(0));
      expect(refresh).toHaveBeenCalledTimes(1);
      act(() => vi.advanceTimersByTime(RESUME_POLL_MS));
      expect(refresh).toHaveBeenCalledTimes(2);
      act(() => root!.unmount());
      root = null;
    }
  });

  it('stops asking once the page has gone', () => {
    mount('2026-11-06T13:01:00Z');
    act(() => root!.unmount());
    root = null;
    act(() => vi.advanceTimersByTime(10 * MINUTE));
    expect(refresh).not.toHaveBeenCalled();
  });

  it('draws nothing', () => {
    const host = document.createElement('div');
    root = createRoot(host);
    act(() => root!.render(<ResumeWatch until="2026-11-06T14:20:00Z" />));
    expect(host.innerHTML).toBe('');
  });
});
