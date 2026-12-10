// @vitest-environment jsdom
/**
 * Lane e2: after Continue, the page says what the sign-in decided (a trial started or refused, the
 * named site added or not) before going on, instead of jumping to the dashboard. The sentences are
 * continue-copy.ts's, pinned in continue-copy.test.ts; this pins that the page draws them.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('posthog-js', () => ({ default: { capture: () => {}, __loaded: true, reset: () => {} } }));

import { ContinueScreen } from '../../components/v2/screens/continue/ContinueScreen';
import { landedCopy } from '../../components/v2/screens/continue/continue-copy';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

async function continueWith(answer: Record<string, unknown>) {
  const assigned: string[] = [];
  vi.stubGlobal('location', { ...window.location, assign: (u: string) => assigned.push(u) });
  vi.stubGlobal('fetch', async () => Response.json(answer));
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<ContinueScreen state="idle" />));
  await act(async () => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
  });
  return { host, assigned };
}

const primary = (host: HTMLElement) =>
  [...host.querySelectorAll('button')].find((b) => b.type !== 'submit')!;

const TRIAL = { trial: { started: true, endsAt: '2026-11-08T02:41:00.000Z', zone: 'UTC' } };
const FULL = { site: { host: 'b.example', added: false, limit: 1, tier: 'free' } };

describe('the Continue page says what the sign-in decided', () => {
  it.each([
    ['a started trial', TRIAL, '/dashboard'],
    ['a refused trial', { trial: { started: false } }, '/dashboard'],
    ['a site not added', FULL, '/dashboard?notice=upgrade_required'],
  ])('%s: its heading, pill and lines, and Go to Sites', async (_, said, next) => {
    const { host, assigned } = await continueWith({
      next,
      events: [],
      email: 'ada@example.com',
      said,
    });
    const copy = landedCopy(said as never)!;
    expect(host.querySelector('h1')!.textContent).toBe(copy.heading);
    expect(host.querySelector('[data-v2-pill]')!.textContent).toContain(copy.pill!.text);
    expect([...host.querySelectorAll('[data-landed-line]')].map((p) => p.textContent)).toEqual(
      copy.lines,
    );
    expect(host.textContent).toContain('Signed in as ada@example.com.');
    // It waits to be asked, then goes where the server said.
    expect(assigned).toEqual([]);
    const go = primary(host);
    expect(go.textContent).toBe('Go to Sites');
    act(() => go.click());
    expect(assigned).toEqual([next]);
  });

  it('a target other than the dashboard keeps "Continue"', async () => {
    const { host } = await continueWith({
      next: '/r/abc',
      events: [],
      email: 'ada@example.com',
      said: TRIAL,
    });
    expect(primary(host).textContent).toBe('Continue');
  });

  it('nothing decided: the plain signed-in page, as before', async () => {
    const { host } = await continueWith({ next: '/dashboard', events: [], email: 'a@b.com' });
    expect(host.querySelector('h1')!.textContent).toBe('You’re signed in.');
    expect(host.querySelector('[data-v2-pill]')).toBeNull();
    expect(host.querySelector('[data-landed-line]')).toBeNull();
    expect(primary(host).textContent).toBe('Continue');
  });

  it('a host is drawn as text, not markup', async () => {
    const { host } = await continueWith({
      next: '/dashboard',
      events: [],
      email: 'a@b.com',
      said: {
        site: { host: '<img src=x onerror=alert(1)>', added: false, limit: 1, tier: 'free' },
      },
    });
    expect(host.querySelector('img')).toBeNull();
    expect(host.textContent).toContain('<img src=x onerror=alert(1)> was not added');
  });
});
