// @vitest-environment jsdom
/**
 * A deferred check's Cancel control (R1) is the running page's: the same words, the same route, and
 * the same answer when a cancel does not go through. Where the page draws it is stopped.test.tsx's.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CANCEL_FAILED } from '../../../../lib/v2/view/crawl';
import { DeferredCancel } from './DeferredCancel';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CHECK = '0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11';

let root: Root | null = null;
let host: HTMLElement;
const fetched: { url: string; init: RequestInit }[] = [];
let answer: Promise<Response> | null = null;

beforeEach(() => {
  fetched.length = 0;
  answer = null;
  refresh.mockClear();
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    fetched.push({ url, init });
    return answer ?? Promise.resolve(new Response('{}', { status: 200 }));
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<DeferredCancel checkId={CHECK} />));
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const cancelButton = () =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === 'Cancel this audit');
const press = (label: string) =>
  act(() => [...host.querySelectorAll('button')].find((b) => b.textContent === label)!.click());
const cancelAndConfirm = () => {
  press('Cancel this audit');
  press('Yes, cancel');
};
const settle = () => act(async () => void (await Promise.resolve()));
const respond = (status: number) => {
  answer = Promise.resolve(new Response('{}', { status }));
};

describe('DeferredCancel (R1)', () => {
  it('draws the Cancel control, and no failure sentence before a cancel', () => {
    expect(cancelButton()).toBeDefined();
    expect(host.querySelector('[role="status"]')?.textContent).toBe('');
    expect(host.textContent).not.toContain(CANCEL_FAILED);
  });

  it('Cancel asks first, and "Keep the audit" cancels nothing', async () => {
    press('Cancel this audit');
    expect(host.querySelector('[role="group"]')?.textContent).toContain('Cancel this audit?');
    expect(fetched).toEqual([]);
    press('Keep the audit');
    await settle();
    expect(host.querySelector('[role="group"]')).toBeNull();
    expect(cancelButton()!.disabled).toBe(false);
    expect(fetched).toEqual([]);
  });

  it('confirmed, it posts to the cancel route, is held while it goes, then asks the page again', async () => {
    let release!: (r: Response) => void;
    answer = new Promise((r) => (release = r));
    cancelAndConfirm();
    expect(fetched).toEqual([{ url: `/api/checks/${CHECK}/cancel`, init: { method: 'POST' } }]);
    expect(cancelButton()!.disabled).toBe(true);
    await act(async () => release(new Response('{}', { status: 200 })));
    await settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(cancelButton()!.disabled).toBe(false);
    expect(host.textContent).not.toContain(CANCEL_FAILED);
  });

  it('a check that ended before the cancel arrived (409) asks the page again too', async () => {
    respond(409);
    cancelAndConfirm();
    await settle();
    await settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(host.textContent).not.toContain(CANCEL_FAILED);
  });

  it('says when a cancel did not go through, and asks nothing', async () => {
    respond(500);
    cancelAndConfirm();
    await settle();
    await settle();
    const status = host.querySelector('[role="status"]');
    expect(status?.textContent).toBe(CANCEL_FAILED);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('says so when the request itself fails', async () => {
    answer = Promise.reject(new Error('offline'));
    cancelAndConfirm();
    await settle();
    await settle();
    expect(host.querySelector('[role="status"]')?.textContent).toBe(CANCEL_FAILED);
    expect(refresh).not.toHaveBeenCalled();
  });
});
