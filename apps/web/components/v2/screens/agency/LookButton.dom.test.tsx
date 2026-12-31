// @vitest-environment jsdom
/** Issue #710: "Check now" on the Today board, press by press, against a fake manual-look route. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TODAY_CLIENTS, TODAY_NOW } from '../../../../lib/fixtures/v2/today';
import { agencyTodayView, type TodayClient } from '../../../../lib/v2/view/agency-today';
import type { ShellView } from '../../../../lib/v2/view/account-shell';

const { refresh, router } = vi.hoisted(() => {
  const refresh = vi.fn();
  return { refresh, router: { refresh } };
});
vi.mock('next/navigation', () => ({ useRouter: () => router }));
// The page's frame is not under test, and needs an account's shell.
vi.mock('../account/AccountFrame', () => ({
  AccountFrame: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

import { LOOK_REFRESHES_MS } from './LookButton';
import { TodayBoard } from './TodayBoard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SITE = '6f1c2a8e-0000-4000-8000-000000000001';
const roofing = TODAY_CLIENTS.find((c) => c.host === 'example-roofing.com')!;
const TIMELINE = { label: 'Open the timeline', href: `/changes?site=${SITE}` };
const unread: TodayClient = { ...roofing, id: SITE, action: TIMELINE, mayLook: true };

let root: Root;
let host: HTMLDivElement;
const fetcher = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetcher);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  fetcher.mockReset();
  refresh.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const draw = (client: TodayClient) =>
  act(async () =>
    root.render(
      <TodayBoard
        data={agencyTodayView([client], {} as ShellView, {
          now: TODAY_NOW,
          zone: 'America/Indiana/Indianapolis',
        })}
      />,
    ),
  );
const button = () =>
  [...host.querySelectorAll('button')].find((b) => b.textContent!.startsWith('Check now')) ?? null;
const status = () => host.querySelector<HTMLElement>('[aria-live="polite"]')!;
const press = () => act(async () => button()!.click());
const answer = (code: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: code });

describe('where it is drawn', () => {
  it('on a row not checked that the reader may look at, beside the row’s other control', async () => {
    await draw(unread);
    expect(button()!.textContent).toBe('Check now for example-roofing.com');
    expect(button()!.type).toBe('button');
    // Not the screen's orange element, and the full 44px height (no small size).
    expect(button()!.dataset.v2Button).toBe('default');
    expect(button()!.className).not.toMatch(/\bsm\b|_sm_/);
    expect(host.querySelector(`a[href="${TIMELINE.href}"]`)).not.toBeNull();
    expect(status().textContent).toBe('');
  });

  it('is drawn where the row has no other control', async () => {
    await draw({ ...unread, action: null });
    expect(button()).not.toBeNull();
  });

  it.each([
    ['the reader may not ask', { ...unread, mayLook: false }],
    ['nothing says they may', { ...unread, mayLook: undefined }],
    ['the site was read', { ...unread, look: { outcome: 'read', at: TODAY_NOW } }],
  ] as [string, TodayClient][])('is not drawn where %s', async (_, client) => {
    await draw(client);
    expect(button()).toBeNull();
    expect(host.querySelector('[aria-live]')).toBeNull();
    expect(host.querySelector(`a[href="${TIMELINE.href}"]`)).not.toBeNull();
  });
});

describe('a press', () => {
  it('posts to the site’s route with no body, says the look started, and reads the board again', async () => {
    fetcher.mockResolvedValue(answer(200, { started: true, lookId: 'l1' }));
    await draw(unread);
    button()!.focus();
    await press();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(`/api/sites/${SITE}/manual-look`);
    expect(init!.method).toBe('POST');
    expect(init!.body).toBeUndefined();
    expect(status().textContent).toBe(
      'Looking now. If this look finds a change, this row shows it.',
    );
    expect(button()).toBeNull();
    expect(document.activeElement).toBe(status());
    await act(async () => vi.advanceTimersByTime(LOOK_REFRESHES_MS[0]! - 1));
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(1));
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTime(600_000));
    expect(refresh).toHaveBeenCalledTimes(LOOK_REFRESHES_MS.length);
  });

  it('leaves focus where the reader has moved it', async () => {
    fetcher.mockResolvedValue(answer(200, { started: true, lookId: 'l1' }));
    await draw(unread);
    const link = host.querySelector<HTMLElement>(`a[href="${TIMELINE.href}"]`)!;
    link.focus();
    await press();
    expect(document.activeElement).toBe(link);
  });

  it('is disabled and busy while it waits, and a second press asks for nothing more', async () => {
    let settle!: (r: Response) => void;
    fetcher.mockReturnValue(new Promise((done) => (settle = done)));
    await draw(unread);
    expect(button()!.hasAttribute('aria-busy')).toBe(false);
    // Both in one task: the button is not yet drawn disabled at the second.
    await act(async () => {
      button()!.click();
      button()!.click();
    });
    expect(button()!.disabled).toBe(true);
    expect(button()!.getAttribute('aria-busy')).toBe('true');
    await press();
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => settle(answer(429, { started: false, message: 'No more today.' })));
    expect(button()!.disabled).toBe(false);
    expect(button()!.hasAttribute('aria-busy')).toBe(false);
  });

  it.each([
    [401, 'auth_required'],
    [402, 'plan'],
    [403, 'cross_origin'],
    [404, 'not_found'],
    [409, 'not_watched'],
    [429, 'daily_limit'],
    [503, 'capacity'],
    // Not started is not started, whatever the status says.
    [200, 'crawl_paused'],
  ])(
    'refused with %i, says the route’s own message and can be pressed again',
    async (code, why) => {
      const message = `The route’s words for ${why}.`;
      fetcher.mockResolvedValueOnce(answer(code, { started: false, why, message }));
      await draw(unread);
      await press();
      expect(status().textContent).toBe(message);
      expect(button()!.disabled).toBe(false);
      await act(async () => vi.advanceTimersByTime(60_000));
      expect(refresh).not.toHaveBeenCalled();

      fetcher.mockResolvedValueOnce(answer(200, { started: true, lookId: 'l2' }));
      await press();
      expect(status().textContent).toMatch(/^Looking now\./);
    },
  );

  it.each([
    ['no message', { started: false }],
    ['a page in place of an answer', '<!doctype html>'],
  ])('answered with %s, says the look did not start', async (_, body) => {
    fetcher.mockResolvedValue(answer(500, body));
    await draw(unread);
    await press();
    expect(status().textContent).toBe('The look did not start. Try again in a minute.');
    expect(button()!.disabled).toBe(false);
  });

  it('with no answer at all, asks for another try', async () => {
    fetcher.mockRejectedValue(new TypeError('Failed to fetch'));
    await draw(unread);
    await press();
    expect(status().textContent).toBe('We got no answer. Check your connection, then try again.');
    expect(button()!.disabled).toBe(false);
  });
});
