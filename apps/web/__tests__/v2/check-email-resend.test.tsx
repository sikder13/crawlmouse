// @vitest-environment jsdom
/**
 * Lane e2, the design's Check-email 21 and 22: while a resend is on its way the button reads
 * "Sending…", and once it is sent the page says when, in the browser's zone, and that the earlier
 * link no longer works. No Turnstile here (no site key), so the send goes at once.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('@/lib/turnstile-client', () => ({
  turnstileEnabled: () => false,
  TURNSTILE_SITE_KEY: '',
}));
vi.mock('../../components/v2/screens/signup/send-link', async (orig) => ({
  ...(await orig<typeof import('../../components/v2/screens/signup/send-link')>()),
  browserZone: () => 'America/New_York',
}));

import { CheckEmailScreen } from '../../components/v2/screens/check-email/CheckEmailScreen';
import { RESEND_HINT_MINUTES } from '../../lib/auth/constants';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function mount() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <CheckEmailScreen kind="signin" site={null} checksPublic={false} email="a@b.co" />,
    ),
  );
  act(() => {
    vi.advanceTimersByTime(RESEND_HINT_MINUTES * 60_000);
  });
  return host;
}
const resend = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>('[data-resend-row] button')!;
const status = (host: HTMLElement) => host.querySelector('[role="status"]')!.textContent;

describe('Check-email: resending', () => {
  it('reads "Sending…" and is disabled while the link is on its way', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    let answer!: (r: Response) => void;
    vi.stubGlobal('fetch', () => new Promise<Response>((r) => (answer = r)));
    const host = mount();
    expect(resend(host).textContent).toBe('Send the link again');
    act(() => resend(host).click());
    expect(resend(host).textContent).toBe('Sending…');
    expect(resend(host).disabled).toBe(true);
    await act(async () => {
      answer(new Response('{"ok":true}'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(resend(host).textContent).toBe('Send the link again');
  });

  it('once sent, says when, in the browser’s zone, and that the earlier link no longer works', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    // 02:40Z on 15 Oct is 22:40 EDT on the 14th.
    vi.setSystemTime(new Date('2026-10-15T02:39:00Z'));
    vi.stubGlobal('fetch', async () => new Response('{"ok":true}'));
    const host = mount();
    await act(async () => {
      resend(host).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(status(host)).toBe(
      'Sent again at 22:40 EDT. The earlier link no longer works; use the newest email.',
    );
  });
});

describe('the previews draw the two states without sending', () => {
  it('resending', () => {
    const html = renderToStaticMarkup(
      <CheckEmailScreen
        kind="signin"
        site={null}
        checksPublic={false}
        email="a@b.co"
        resend="sending"
      />,
    );
    expect(html).toMatch(/data-resend-row=""[\s\S]*?<button[^>]*>Sending…</);
  });

  it('sent again', () => {
    const html = renderToStaticMarkup(
      <CheckEmailScreen
        kind="signin"
        site={null}
        checksPublic={false}
        email="a@b.co"
        resend={{ sentAt: '2026-10-15T02:40:00.000Z', zone: 'America/New_York' }}
      />,
    );
    expect(html).toContain(
      'Sent again at 22:40 EDT. The earlier link no longer works; use the newest email.',
    );
  });
});
