// @vitest-environment jsdom
/**
 * The fix page's Mark done and the line after it (journey 6c; Q1's walk, note 023). The press answers
 * at once, the line comes from the fix's own state route (not the whole page drawn again, which took
 * 23 s on a 2,000-page site), and while a re-check runs an open page asks for the state again, so it
 * moves to the outcome without a reload.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { action } from '../../../../lib/v2/view/account-actions';
import type { FixState } from '../../../../lib/v2/view/fix';
import { LiveActions } from '../account/LiveActions';
import { MARK_REFUSED } from '../site/MarkDone';

vi.mock('posthog-js', () => ({
  default: { __loaded: false, has_opted_out_capturing: () => true, capture: vi.fn() },
}));

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const { FixStateLive, STATE_POLL_MS } = await import('./FixStateLive');
const { PageRefresh } = await import('./PageRefresh');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FIX = '0f8fad5b-d9cb-469f-a165-70867728950e';
const STATE = `/api/fixes/${FIX}/state?check=c1`;
const mark = action('markDone', 'Mark done', { id: FIX }, { context: 'fix 1' });
const LIVE = {
  stateHref: STATE,
  marking: 'Marking done…',
  mark: { action: mark, fixType: 'orphan_pages' },
};
const RUNNING: FixState = {
  line: 'Marked done. Re-check running: it takes about 23 minutes, as long as this check took.',
  link: { label: 'Watch the re-check', href: '/audit/r1' },
  running: true,
};
const REOPENED: FixState = {
  line: 'Still open: the re-check of 2 Dec, 14:26 UTC found it again.',
  link: null,
  running: false,
};

let root: Root;
let host: HTMLDivElement;
const reload = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  reload.mockClear();
  refresh.mockClear();
  vi.stubGlobal('location', { ...window.location, reload });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const json = (status: number, body: unknown) =>
  ({ ok: status < 300, status, json: async () => body }) as Response;

/** A fetch that answers each call with the next of `answers`, and records what was asked. */
function server(...answers: (Response | Promise<Response>)[]) {
  const fetch = vi.fn(async () => {
    const next = answers.shift();
    if (!next) throw new Error('no answer left');
    return next;
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

function draw(initial: FixState | null, markable: boolean) {
  act(() =>
    root.render(
      <PageRefresh>
        <LiveActions>
          <FixStateLive initial={initial} markable={markable} live={LIVE} />
        </LiveActions>
      </PageRefresh>,
    ),
  );
}

const line = () => host.querySelector('[role="status"]')?.textContent?.trim() ?? null;
const button = () => host.querySelector('button');
const settle = () => act(async () => vi.advanceTimersByTimeAsync(0));
/** What was asked, as paths: a form's action reads back absolute. */
const urls = (f: ReturnType<typeof server>) =>
  f.mock.calls.map((c) => {
    const u = new URL((c as unknown as [string])[0], 'http://localhost:3000');
    return u.pathname + u.search;
  });

describe('Mark done on the fix page answers at once, then reads the fix’s own state', () => {
  it('says "Marking done…" the moment it is pressed, before the route answers, with no second press', async () => {
    let answer!: (r: Response) => void;
    const fetch = server(new Promise<Response>((r) => (answer = r)));
    draw(null, true);
    await act(async () => button()!.click());
    expect(line()).toBe('Marking done…');
    expect(button()).toBeNull();
    expect(urls(fetch)).toEqual([`/api/fixes/${FIX}/done`]);
    answer(json(503, {}));
    await settle();
  });

  it('once the mark stands, draws the line the state route gives, with no reload', async () => {
    const fetch = server(
      json(200, { status: 'marked_done' }),
      json(200, { state: RUNNING, markable: false }),
    );
    draw(null, true);
    await act(async () => button()!.click());
    await settle();
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(urls(fetch)[0]).toBe(`/api/fixes/${FIX}/done`);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(urls(fetch)[1]).toBe(STATE);
    expect(line()).toBe(`${RUNNING.line} Watch the re-check`);
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/audit/r1');
    expect(button()).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('while the re-check runs, asks again every 15 s, and on its end draws the outcome and the button back', async () => {
    const fetch = server(
      json(200, { state: RUNNING, markable: false }),
      json(200, { state: REOPENED, markable: true }),
    );
    draw(RUNNING, false);
    expect(urls(fetch)).toEqual([]);
    await act(async () => vi.advanceTimersByTimeAsync(STATE_POLL_MS));
    expect(urls(fetch)).toEqual([STATE]);
    expect(line()).toBe(`${RUNNING.line} Watch the re-check`);
    await act(async () => vi.advanceTimersByTimeAsync(STATE_POLL_MS));
    expect(urls(fetch)).toEqual([STATE, STATE]);
    expect(line()).toBe(REOPENED.line);
    expect(button()).not.toBeNull();
    // Nothing is running any more, so nothing is asked again.
    await act(async () => vi.advanceTimersByTimeAsync(STATE_POLL_MS * 3));
    expect(urls(fetch)).toEqual([STATE, STATE]);
  });

  it('asks for the proof card again once, when the answer is the result (issue #617)', async () => {
    server(
      json(200, { state: RUNNING, markable: false }),
      json(200, { state: REOPENED, markable: true }),
    );
    draw(RUNNING, false);
    await act(async () => vi.advanceTimersByTimeAsync(STATE_POLL_MS));
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(STATE_POLL_MS));
    expect(line()).toBe(REOPENED.line);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it('asks nothing while no re-check runs', async () => {
    const fetch = server();
    draw(REOPENED, true);
    await act(async () => vi.advanceTimersByTimeAsync(STATE_POLL_MS * 3));
    expect(urls(fetch)).toEqual([]);
    expect(line()).toBe(REOPENED.line);
  });

  it('a state read that fails keeps the line it had and asks again', async () => {
    const fetch = server(json(500, {}), json(200, { state: REOPENED, markable: true }));
    draw(RUNNING, false);
    await act(async () => vi.advanceTimersByTimeAsync(STATE_POLL_MS));
    expect(line()).toBe(`${RUNNING.line} Watch the re-check`);
    await act(async () => vi.advanceTimersByTimeAsync(STATE_POLL_MS));
    expect(urls(fetch)).toEqual([STATE, STATE]);
    expect(line()).toBe(REOPENED.line);
  });

  it.each([401, 402, 409, 503])(
    'on %i says why, puts the button and the line it had back, and reads no state',
    async (s) => {
      const fetch = server(json(s, {}));
      draw(REOPENED, true);
      await act(async () => button()!.click());
      await settle();
      expect(host.querySelector('[role="alert"]')?.textContent?.trim()).toBe(MARK_REFUSED[s]);
      expect(button()).not.toBeNull();
      expect(line()).toBe(REOPENED.line);
      expect(urls(fetch)).toEqual([`/api/fixes/${FIX}/done`]);
    },
  );

  it('on an unknown failure says it could not be marked', async () => {
    server(json(500, {}));
    draw(null, true);
    await act(async () => button()!.click());
    await settle();
    expect(host.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      'It could not be marked done. Try again.',
    );
    expect(line()).toBeNull();
  });

  it('a mark that stands whose state cannot be read draws the page again instead', async () => {
    server(json(200, { status: 'marked_done' }), json(500, {}));
    draw(null, true);
    await act(async () => button()!.click());
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
