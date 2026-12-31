// @vitest-environment jsdom
/**
 * Issue #696: "Check now" on the Timeline. A look starts on a press and on nothing else, one request
 * a press; what the route answers is said; and the page is read again until the look has ended, a
 * bounded number of times.
 */
import { act, startTransition, use, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ManualLookSeen } from '../../../../lib/v2/view/timeline-screen';
import { LiveActions } from '../account/LiveActions';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const { FOLLOW_MAX_MS, ManualLookButton, REFRESH_AFTER_S } = await import('./ManualLookButton');
const { REDRAW_MS } = await import('../../../../lib/use-refresh');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SITE = '0f8fad5b-d9cb-469f-a165-70867728950e';
const LOOK = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const MANY_S = 3600;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockReset();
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
const started = () => json(200, { started: true, lookId: LOOK });

function server(answer: () => Response | Promise<Response>) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => answer());
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

function draw(looks: ManualLookSeen[] = [], live = true) {
  const button = <ManualLookButton siteId={SITE} looks={looks} />;
  act(() => root.render(live ? <LiveActions>{button}</LiveActions> : button));
}
/** The page's next reads answer `state` for the look. */
const pageReads = (state: ManualLookSeen['state']) =>
  refresh.mockImplementation(() =>
    root.render(
      <LiveActions>
        <ManualLookButton siteId={SITE} looks={[{ id: LOOK, state }]} />
      </LiveActions>,
    ),
  );
const button = () => host.querySelector('button')!;
const said = () => host.querySelector('[role="status"]')!.textContent;
const press = () => act(async () => button().click());
const pass = (seconds: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(seconds * 1000);
  });

describe('a press', () => {
  it('posts once to the shown site’s manual-look route, with no body, and refreshes the page', async () => {
    const fetch = server(started);
    pageReads('unchanged');
    draw();
    await press();
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`/api/sites/${SITE}/manual-look`);
    expect(init!.method).toBe('POST');
    expect(init!.body).toBeUndefined();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(said()).toBe('The check found no change.');
    expect(button().disabled).toBe(false);
    await pass(MANY_S);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('twice at once sends one request, and the button is disabled until it is answered', async () => {
    let answer!: (r: Response) => void;
    const fetch = server(() => new Promise<Response>((r) => (answer = r)));
    draw();
    await act(async () => {
      button().click();
      button().click();
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(button().disabled).toBe(true);
    expect(said()).toBe('Checking your site now.');
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => answer(json(503, { started: false, why: 'capacity', message: 'Full.' })));
    expect(button().disabled).toBe(false);
    await press();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['changed', 'The check found a change.'],
    ['failed', 'The check could not finish, so we cannot say whether anything changed.'],
  ] as const)('says how a look that ended %s went', async (state, sentence) => {
    server(started);
    pageReads(state);
    draw();
    await press();
    expect(said()).toBe(sentence);
  });

  it('says to reload where the page does not show the look', async () => {
    server(started);
    draw();
    await press();
    expect(said()).toBe('The check has started. Reload this page to see its result.');
    expect(button().disabled).toBe(false);
  });
});

describe('no press', () => {
  it('starts nothing, whatever the page shows', async () => {
    const fetch = server(started);
    draw([{ id: LOOK, state: 'reading' }]);
    await pass(MANY_S);
    expect(fetch).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(said()).toBe('');
  });

  it('and a press in a preview starts nothing', async () => {
    const fetch = server(started);
    draw([], false);
    await press();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('while the watched pages are being read', () => {
  it('says so, refreshes, and says how it ended once it has', async () => {
    server(started);
    pageReads('reading');
    draw();
    await press();
    expect(said()).toContain('Your watched pages are still being read.');
    expect(button().disabled).toBe(true);
    pageReads('unchanged');
    await pass(REFRESH_AFTER_S[0]! - 1);
    expect(refresh).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(said()).toBe('The check found no change.');
    expect(button().disabled).toBe(false);
  });

  it('stops refreshing after a fixed number, and says to reload', async () => {
    const fetch = server(started);
    pageReads('reading');
    draw();
    await press();
    for (const s of REFRESH_AFTER_S) await pass(s);
    await pass(MANY_S);
    expect(refresh).toHaveBeenCalledTimes(20);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(said()).toContain('Reload this page in a few minutes');
    expect(button().disabled).toBe(false);
  });

  it('ends within five seconds of a look that finishes at 24 seconds', async () => {
    server(started);
    pageReads('reading');
    draw();
    await press();
    await pass(24);
    expect(button().disabled).toBe(true);
    pageReads('changed');
    await pass(5);
    expect(said()).toBe('The check found a change.');
    expect(button().disabled).toBe(false);
    const made = refresh.mock.calls.length;
    await pass(MANY_S);
    expect(refresh).toHaveBeenCalledTimes(made);
  });

  it('waits 285 seconds for a long look before it says to reload', async () => {
    server(started);
    pageReads('reading');
    draw();
    await press();
    for (let s = 0; s < 284; s += 1) await pass(1);
    expect(button().disabled).toBe(true);
    expect(said()).not.toContain('Reload');
    await pass(1);
    expect(button().disabled).toBe(false);
    expect(said()).toContain('Reload this page in a few minutes');
  });

  it('sends nothing on a second press', async () => {
    const fetch = server(started);
    pageReads('reading');
    draw();
    await press();
    await pass(10);
    await press();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('refreshes no more once the reader has left', async () => {
    server(started);
    pageReads('reading');
    draw();
    await press();
    act(() => root.render(null));
    await pass(MANY_S);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe('a page that React is not told has come', () => {
  type Read = Promise<ManualLookSeen[]> & { status?: string; value?: ManualLookSeen[] };
  const read = (state: ManualLookSeen['state']): Read => {
    const value = [{ id: LOOK, state }];
    return Object.assign(Promise.resolve(value), { status: 'fulfilled', value });
  };
  /** The page, each read of which is a promise it waits for, as Next draws it. */
  function Page() {
    const [looks, setLooks] = useState(() => read('reading'));
    refresh.mockImplementation(() => startTransition(() => setLooks(next)));
    return <ManualLookButton siteId={SITE} looks={use(looks as Promise<ManualLookSeen[]>)} />;
  }
  let next: Read;
  /** Presses, and leaves the page's second read on its way. */
  const pressed = async () => {
    server(started);
    act(() =>
      root.render(
        <LiveActions>
          <Page />
        </LiveActions>,
      ),
    );
    next = read('reading');
    await press();
    expect(said()).toContain('Your watched pages are still being read.');
    next = Object.assign(new Promise<ManualLookSeen[]>(() => {}), { status: 'pending' });
    await pass(REFRESH_AFTER_S[0]!);
    expect(refresh).toHaveBeenCalledTimes(2);
  };

  it('is drawn, and says that a look that found no change has ended', async () => {
    await pressed();
    expect(button().disabled).toBe(true);
    Object.assign(next, read('unchanged'));
    await pass(REDRAW_MS / 1000);
    expect(said()).toBe('The check found no change.');
    expect(button().disabled).toBe(false);
  });

  it('and that never comes ends the wait, and says to reload', async () => {
    await pressed();
    await pass(FOLLOW_MAX_MS / 1000 - REFRESH_AFTER_S[0]! - 1);
    expect(button().disabled).toBe(true);
    await pass(1);
    expect(button().disabled).toBe(false);
    expect(said()).toContain('Reload this page in a few minutes');
  });
});

describe('an answer that started nothing', () => {
  it.each([
    ['crawl_paused', 409],
    ['not_watched', 409],
    ['daily_limit', 429],
    ['capacity', 503],
    ['error', 500],
  ])('%s says the route’s own sentence, and refreshes nothing', async (why, status) => {
    server(() => json(status, { started: false, why, message: `The sentence for ${why}.` }));
    draw();
    await press();
    expect(said()).toBe(`The sentence for ${why}.`);
    expect(button().disabled).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each([
    [401, { code: 'auth_required' }, /You are signed out/],
    [404, { code: 'not_found' }, /could not be found/],
    [400, { code: 'invalid' }, /no clear answer/],
    [403, null, /no clear answer/],
    [200, { started: true }, /no clear answer/],
  ])('%s with %j says a plain sentence, not the code', async (status, body, sentence) => {
    server(() => json(status, body));
    draw();
    await press();
    expect(said()).toMatch(sentence);
    expect(said()).not.toMatch(/auth_required|not_found|invalid/);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a page that is not JSON, and no answer at all, say the check may not have started', async () => {
    server(
      () =>
        ({
          ok: false,
          status: 504,
          json: async () => {
            throw new SyntaxError('<');
          },
        }) as unknown as Response,
    );
    draw();
    await press();
    expect(said()).toMatch(/may not have started/);
    server(() => Promise.reject(new TypeError('Failed to fetch')));
    await press();
    expect(said()).toMatch(/may not have started/);
    expect(button().disabled).toBe(false);
  });
});
