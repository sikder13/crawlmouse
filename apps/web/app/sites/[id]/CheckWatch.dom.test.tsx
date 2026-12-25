// @vitest-environment jsdom
/**
 * Issue #519, criterion 1: after "Run a check now" the site's page asks for itself again while the
 * check is under way, and stops once the result shows. Here `refresh` stands in for the server: each
 * ask draws the page from the check's state at that moment. Which states the real page mounts the
 * watch for is page.test.tsx's.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECK_POLL_MS, CheckWatch } from './CheckWatch';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse('2026-12-24T13:00:00Z');

let root: Root;
let host: HTMLElement;
let check: 'running' | 'finished';
let visibility: DocumentVisibilityState;

const draw = (until: string | null = null) =>
  root.render(
    <>
      {check === 'running' ? <CheckWatch until={until} /> : null}
      <p>{check === 'running' ? 'Check running' : 'Technical SEO B 79'}</p>
    </>,
  );
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  check = 'running';
  router.refresh.mockReset();
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('CheckWatch', () => {
  it('running: asks again every CHECK_POLL_MS; finished: shows the result and asks no more', () => {
    router.refresh.mockImplementation(() => draw());
    act(() => draw());
    expect(host.textContent).toBe('Check running');
    pass(CHECK_POLL_MS - 1);
    expect(router.refresh).not.toHaveBeenCalled();
    pass(1);
    pass(CHECK_POLL_MS);
    expect(router.refresh).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe('Check running');

    check = 'finished';
    pass(CHECK_POLL_MS);
    expect(host.textContent).toBe('Technical SEO B 79');
    expect(router.refresh).toHaveBeenCalledTimes(3);
    pass(CHECK_POLL_MS * 10);
    expect(router.refresh).toHaveBeenCalledTimes(3);
  });

  it('a deferred check: asks nothing before it resumes', () => {
    act(() => draw(new Date(NOW + 60 * 60_000).toISOString()));
    pass(60 * 60_000 - 1);
    expect(router.refresh).not.toHaveBeenCalled();
    pass(1);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('a hidden tab asks nothing, and asks at once when it is shown', () => {
    act(() => draw());
    visibility = 'hidden';
    pass(CHECK_POLL_MS * 5);
    expect(router.refresh).not.toHaveBeenCalled();
    visibility = 'visible';
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});
