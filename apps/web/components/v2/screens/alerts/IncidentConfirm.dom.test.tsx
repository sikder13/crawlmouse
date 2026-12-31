// @vitest-environment jsdom
/**
 * The confirmation an incident email's link leads to (issue #663): nothing happens until the press.
 * A saved answer has the page read again, once (issue #783); one that was not saved does not.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

import { LiveActions } from '../account/LiveActions';
import { IncidentConfirm } from './IncidentConfirm';
import { CONFIRM_COPY, type ConfirmAction } from './incident-confirm';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = '0b9f0a52-6f2c-4a51-9b1e-3f5f0c2f7a10';
let root: Root;
let host: HTMLDivElement;
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  fetchMock.mockReset();
  refresh.mockReset();
  vi.unstubAllGlobals();
});

const live = (action: ConfirmAction | null) => (
  <LiveActions>
    <IncidentConfirm incidentId={ID} action={action} />
  </LiveActions>
);
const render = (action: ConfirmAction | null) => act(() => root.render(live(action)));
const button = () => host.querySelector('button');
const status = () => host.querySelector<HTMLElement>('[role="status"]')!;
const press = () => act(async () => button()!.click());

describe('IncidentConfirm', () => {
  it.each([
    ['acknowledge', 'I’m on it'],
    ['accept', 'This is intended'],
  ] as const)('%s: drawing it sends nothing; the press posts it once', async (action, label) => {
    renderToStaticMarkup(live(action));
    render(action);
    expect(button()!.textContent).toBe(label);
    expect(host.textContent).toContain(CONFIRM_COPY[action].title);
    expect(host.textContent).toContain('Nothing is saved until you confirm.');
    const line = status();
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(Response.json({ changed: true }));
    await press();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`/api/incidents/${ID}/state`);
    expect(init!.method).toBe('POST');
    expect(JSON.parse(String(init!.body))).toEqual({ action });
    // Only what was saved is left: the question is answered, so it is not asked, or named, again.
    expect(status()).toBe(line);
    expect(host.textContent).toBe(CONFIRM_COPY[action].done);
    expect(host.querySelector('[aria-label]')).toBeNull();
    expect(button()).toBeNull();
    expect(document.activeElement).toBe(status());
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each(['acknowledge', 'accept'] as const)(
    '%s: the refreshed page asks for nothing, and what was said and its focus stay',
    async (action) => {
      // The page read again: the answer is stored, so no action is pending.
      refresh.mockImplementation(() => root.render(live(null)));
      render(action);
      fetchMock.mockResolvedValue(Response.json({ changed: true }));
      await press();
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(host.textContent).toBe(CONFIRM_COPY[action].done);
      expect(document.activeElement).toBe(status());
      expect(button()).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it('two presses before the button is drawn disabled post once', async () => {
    render('acknowledge');
    fetchMock.mockImplementation(async () => Response.json({ changed: true }));
    await act(async () => {
      const pressed = button()!;
      pressed.click();
      pressed.click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('draws nothing when nothing is asked for', () => {
    render(null);
    expect(host.innerHTML).toBe('');
  });

  it('is inert outside a live page', async () => {
    act(() => root.render(<IncidentConfirm incidentId={ID} action="accept" />));
    expect(button()!.disabled).toBe(true);
    await press();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('says so when it was already saved, and has the page read again', async () => {
    render('acknowledge');
    fetchMock.mockResolvedValue(Response.json({ changed: false }));
    await press();
    expect(host.textContent).toBe(CONFIRM_COPY.already);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [401, CONFIRM_COPY.signedOut],
    [402, CONFIRM_COPY.plan],
    [403, CONFIRM_COPY.role],
    [404, CONFIRM_COPY.gone],
    [409, CONFIRM_COPY.closed],
    [500, CONFIRM_COPY.failed],
  ])('a %i says why, keeps the button, and refreshes nothing', async (code, words) => {
    render('accept');
    fetchMock.mockResolvedValue(Response.json({}, { status: code }));
    await press();
    expect(status().textContent).toBe(words);
    expect(host.textContent).toContain(CONFIRM_COPY.accept.title);
    expect(button()!.disabled).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('no connection says it was not saved, and a second press tries again', async () => {
    render('accept');
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    await press();
    expect(status().textContent).toBe(CONFIRM_COPY.failed);
    expect(refresh).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(Response.json({ changed: true }));
    await press();
    expect(status().textContent).toBe(CONFIRM_COPY.accept.done);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
