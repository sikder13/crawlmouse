// @vitest-environment jsdom
/** The public header's slot (note 087): Log in with no session, Dashboard with one, one box for both. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HeaderSlot } from './HeaderSlot';
import { ACCOUNT_NAV } from '../../lib/v2/view/account-actions';
import { sessionEmail } from '../../lib/v2/session-cookie';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

const COOKIE = 'sb-127-auth-token';

/**
 * The signed-out slot's visible state in the server HTML, captured from origin/main before the entry
 * read "Dashboard": what a reader with no session sees, and what a crawler reads, is unchanged.
 */
const SIGNED_OUT_WITH_SIGNUP =
  '<div class="_slot_f899a8" data-v2-header-slot=""><div class="_state_f899a8 "><a class="_btn_3efa70 _quiet_3efa70" href="/login" data-v2-button="quiet">Log in</a><a href="/signup">Start free</a></div>';
const SIGNED_OUT =
  '<div class="_slot_f899a8" data-v2-header-slot=""><div class="_state_f899a8 "><a class="_btn_3efa70 _quiet_3efa70" href="/login" data-v2-button="quiet">Log in</a></div>';

/** A session cookie as `@supabase/ssr` writes it: `base64-` and base64url JSON. */
const session = (email: string) =>
  `base64-${btoa(JSON.stringify({ user: { email } }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')}`;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.cookie = `${COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
});

const mount = (el: React.ReactElement) => act(() => root.render(el));
/** The links a reader can reach: those not in a state the slot has hidden. */
const shown = () =>
  [...host.querySelectorAll('a')]
    .filter((a) => !a.closest('[aria-hidden="true"]') && !a.closest('[class*="off"]'))
    .map((a) => [a.textContent, a.getAttribute('href')]);

describe('HeaderSlot', () => {
  it('serves the signed-out header: Log in and the sign-up it is given, no link to the dashboard and no "Sites" text', () => {
    const html = renderToStaticMarkup(<HeaderSlot signup={<a href="/signup">Start free</a>} />);
    expect(html).toContain('href="/login"');
    expect(html).toContain('>Start free<');
    expect(html).not.toContain('/dashboard');
    expect(html).not.toMatch(/>Sites</);
  });

  it('offers Log in to a reader with no session cookie', () => {
    mount(<HeaderSlot signup={<a href="/signup">Start free</a>} />);
    expect(shown()).toEqual([
      ['Log in', '/login'],
      ['Start free', '/signup'],
    ]);
  });

  it('offers Dashboard to a reader with a session cookie, and hides Log in and the sign-up', () => {
    document.cookie = `${COOKIE}=base64-e30; path=/`;
    mount(<HeaderSlot signup={<a href="/signup">Start free</a>} />);
    expect(shown()[0]).toEqual(['Dashboard', ACCOUNT_NAV[0].href]);
    expect(shown().map(([t]) => t)).not.toContain('Log in');
  });

  it('serves the signed-out state byte for byte as it was before the entry read Dashboard', () => {
    const withSignup = renderToStaticMarkup(
      <HeaderSlot signup={<a href="/signup">Start free</a>} />,
    );
    expect(withSignup.slice(0, SIGNED_OUT_WITH_SIGNUP.length + 5)).toBe(
      `${SIGNED_OUT_WITH_SIGNUP}<span`,
    );
    const plain = renderToStaticMarkup(<HeaderSlot />);
    expect(plain.slice(0, SIGNED_OUT.length + 5)).toBe(`${SIGNED_OUT}<span`);
  });

  it('holds the signed-in box while signed out: the entry label from CSS and the account button’s box, empty', () => {
    host.innerHTML = renderToStaticMarkup(<HeaderSlot />);
    const ghost = host.querySelector('[aria-hidden="true"]')!;
    expect(ghost.textContent).toBe('');
    expect(ghost.querySelector('[data-label]')!.getAttribute('data-label')).toBe('Dashboard');
    const box = ghost.lastElementChild!;
    expect(box.tagName).toBe('SPAN');
    expect(box.className).toMatch(/_trigger_/);
    expect(ghost.querySelector('a, button')).toBeNull();
  });

  it('takes the server answer where the page has one (Pricing), without a cookie', () => {
    mount(<HeaderSlot signedIn />);
    expect(shown()[0]).toEqual(['Dashboard', '/dashboard']);
    expect(renderToStaticMarkup(<HeaderSlot signedIn />)).not.toContain('/login');
  });

  it('ignores a cookie that is not a session (the PKCE verifier)', () => {
    document.cookie = `${COOKIE}-code-verifier=x; path=/`;
    mount(<HeaderSlot />);
    expect(shown()).toEqual([['Log in', '/login']]);
    document.cookie = `${COOKIE}-code-verifier=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  });

  describe('the account button and its menu', () => {
    const signIn = (email?: string, settings = true) => {
      document.cookie = `${COOKIE}=${email ? session(email) : 'base64-e30'}; path=/`;
      const outside = document.createElement('button');
      outside.textContent = 'outside';
      document.body.appendChild(outside);
      mount(<HeaderSlot settings={settings} />);
      const button = host.querySelector('button[aria-haspopup="menu"]') as HTMLButtonElement;
      // The panel follows the button; it is named by aria-controls only while open (axe: a hidden
      // target is not a valid one).
      const panel = () => button.nextElementSibling as HTMLElement;
      const items = () => [...panel().querySelectorAll<HTMLElement>('[role="menuitem"]')];
      return { button, panel, items, outside };
    };
    const key = (el: Element, k: string) =>
      act(() => {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
      });
    afterEach(() => document.querySelectorAll('body > button').forEach((b) => b.remove()));

    it('shows the first letter of the address read from the session cookie', () => {
      const { button } = signIn('jo@example.com');
      expect(button.textContent).toBe('J');
      expect(button.getAttribute('aria-label')).toBe('Account');
      expect(button.hasAttribute('data-v2-primary')).toBe(false);
    });

    it('shows a person icon when the address is not known in the browser', () => {
      const { button } = signIn();
      expect(button.textContent).toBe('');
      expect(button.querySelector('svg')).not.toBeNull();
    });

    it('opens to Dashboard, Settings and Log out, under the address', () => {
      const { button, panel, items } = signIn('jo@example.com');
      expect(panel().hidden).toBe(true);
      act(() => button.click());
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(panel().hidden).toBe(false);
      expect(panel().textContent).toContain('jo@example.com');
      expect(items().map((i) => [i.textContent, i.getAttribute('href')])).toEqual([
        ['Dashboard', '/dashboard'],
        ['Settings', '/settings'],
        ['Log out', null],
      ]);
      expect(host.querySelector('[target]')).toBeNull();
    });

    it('leaves Settings out where the page says /settings is not served', () => {
      const { button, items } = signIn('jo@example.com', false);
      act(() => button.click());
      expect(items().map((i) => i.textContent)).toEqual(['Dashboard', 'Log out']);
    });

    it('moves focus with ArrowDown and ArrowUp', () => {
      const { button, items } = signIn('jo@example.com');
      act(() => button.click());
      expect(document.activeElement).toBe(items()[0]);
      key(items()[0]!, 'ArrowDown');
      expect(document.activeElement).toBe(items()[1]);
      key(items()[1]!, 'ArrowDown');
      expect(document.activeElement).toBe(items()[2]);
      key(items()[2]!, 'ArrowUp');
      expect(document.activeElement).toBe(items()[1]);
    });

    it('closes on Escape and hands focus back to the button', () => {
      const { button, panel, items } = signIn('jo@example.com');
      act(() => button.click());
      key(items()[1]!, 'Escape');
      expect(panel().hidden).toBe(true);
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(button);
    });

    it('closes on a press outside it', () => {
      const { button, panel, outside } = signIn('jo@example.com');
      act(() => button.click());
      act(() => {
        outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      });
      expect(panel().hidden).toBe(true);
    });

    it('logs out with the rail’s sign-out form: a POST to /api/auth/logout', () => {
      const { button, items } = signIn('jo@example.com');
      act(() => button.click());
      const form = items()[2]!.closest('form')!;
      expect(items()[2]!.getAttribute('type')).toBe('submit');
      expect(form.getAttribute('action')).toBe('/api/auth/logout');
      expect(form.getAttribute('method')).toBe('post');
    });
  });

  describe('sessionEmail', () => {
    it('reads the address from a base64 session cookie, a chunked one, and nothing else', () => {
      const value = session('ann@example.com');
      expect(sessionEmail(`${COOKIE}=${value}`)).toBe('ann@example.com');
      const cut = 12;
      expect(
        sessionEmail(
          `${COOKIE}.1=${value.slice(cut)}; other=1; ${COOKIE}.0=${value.slice(0, cut)}`,
        ),
      ).toBe('ann@example.com');
      expect(sessionEmail(`${COOKIE}=base64-e30`)).toBeNull();
      expect(sessionEmail(`${COOKIE}-code-verifier=${value}`)).toBeNull();
      expect(sessionEmail(null)).toBeNull();
    });
  });
});
