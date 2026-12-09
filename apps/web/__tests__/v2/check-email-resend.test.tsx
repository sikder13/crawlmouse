// @vitest-environment jsdom
/**
 * Lane e2, the design's Check-email 21 and 22: while a resend is on its way the button reads
 * "Sending…" behind D2's turning ring (`.spin`), and once it is sent the page says when, in the
 * browser's zone, and that the earlier link no longer works, in D2's boxed info notice (`.note.info`:
 * a check mark, the time in bold). No Turnstile here (no site key), so the send goes at once.
 * Q2's FAIL on #334 (note 155): the ring and the box were missing.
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
/** The turning ring inside a button: an empty, hidden span before its words. */
const ring = (button: Element) =>
  button.querySelector(':scope > span[aria-hidden="true"]:first-child');
/** The sent-again notice: the live region's box, its mark and its bold first sentence. */
function notice(root: ParentNode) {
  const box = root.querySelector('[role="status"][data-v2-note="info"]');
  return {
    box,
    mark: box?.querySelector('svg[aria-hidden="true"]') ?? null,
    bold: box?.querySelector('b')?.textContent ?? null,
  };
}

describe('Check-email: resending', () => {
  it('reads "Sending…" and is disabled while the link is on its way', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    let answer!: (r: Response) => void;
    vi.stubGlobal('fetch', () => new Promise<Response>((r) => (answer = r)));
    const host = mount();
    expect(resend(host).textContent).toBe('Send the link again');
    expect(ring(resend(host))).toBeNull();
    act(() => resend(host).click());
    expect(resend(host).textContent).toBe('Sending…');
    expect(resend(host).disabled).toBe(true);
    expect(ring(resend(host))).not.toBeNull();
    expect(ring(resend(host))!.textContent).toBe('');
    await act(async () => {
      answer(new Response('{"ok":true}'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(resend(host).textContent).toBe('Send the link again');
    expect(ring(resend(host))).toBeNull();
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
    const n = notice(host);
    expect(n.box).not.toBeNull();
    expect(n.mark).not.toBeNull();
    expect(n.bold).toBe('Sent again at 22:40 EDT.');
  });

  it('draws no notice box before anything is sent again', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.stubGlobal('fetch', async () => new Response('{"ok":true}'));
    const host = mount();
    expect(notice(host).box).toBeNull();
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
    expect(html).toMatch(
      /data-resend-row=""[\s\S]*?<button[^>]*><span[^>]*aria-hidden="true"[^>]*><\/span>Sending…</,
    );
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
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('[role="status"]')!.textContent).toBe(
      'Sent again at 22:40 EDT. The earlier link no longer works; use the newest email.',
    );
    expect(notice(doc).bold).toBe('Sent again at 22:40 EDT.');
    expect(notice(doc).mark).not.toBeNull();
  });
});
