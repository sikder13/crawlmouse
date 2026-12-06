// @vitest-environment jsdom
/**
 * The page of a deferred check (R1) has the Cancel control the running page has: the same words in
 * the page's header, the same route, and the same answer when a cancel does not go through.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CANCEL_FAILED } from '../../../../lib/v2/view/crawl';
import { DeferredNotice } from './DeferredNotice';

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
  act(() =>
    root!.render(
      <DeferredNotice
        checkId={CHECK}
        domain="shop.example"
        title="This audit is partly done"
        lines={['The rest resumes at about 14:20 UTC.', 'Crawl: not finished, 120 of 300 pages']}
      />,
    ),
  );
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const cancelButton = () =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === 'Cancel this audit');
const settle = () => act(async () => void (await Promise.resolve()));
const respond = (status: number) => {
  answer = Promise.resolve(new Response('{}', { status }));
};

describe('DeferredNotice (R1)', () => {
  it('draws the notice and a Cancel control in the page header', () => {
    expect(host.textContent).toContain('shop.example');
    expect(host.textContent).toContain('This audit is partly done');
    expect(host.textContent).toContain('The rest resumes at about 14:20 UTC.');
    expect(host.textContent).toContain('Crawl: not finished, 120 of 300 pages');
    const cancel = cancelButton();
    expect(cancel).toBeDefined();
    expect(cancel!.closest('header')).not.toBeNull();
    expect(host.textContent).not.toContain(CANCEL_FAILED);
  });

  it('Cancel posts to the cancel route, is held while it goes, then asks the page again', async () => {
    let release!: (r: Response) => void;
    answer = new Promise((r) => (release = r));
    act(() => cancelButton()!.click());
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
    act(() => cancelButton()!.click());
    await settle();
    await settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(host.textContent).not.toContain(CANCEL_FAILED);
  });

  it('says when a cancel did not go through, and asks nothing', async () => {
    respond(500);
    act(() => cancelButton()!.click());
    await settle();
    await settle();
    const status = host.querySelector('[role="status"]');
    expect(status?.textContent).toBe(CANCEL_FAILED);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('says so when the request itself fails', async () => {
    answer = Promise.reject(new Error('offline'));
    act(() => cancelButton()!.click());
    await settle();
    await settle();
    expect(host.querySelector('[role="status"]')?.textContent).toBe(CANCEL_FAILED);
    expect(refresh).not.toHaveBeenCalled();
  });
});
