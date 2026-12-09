// @vitest-environment jsdom
/** The public header's slot (note 087): Log in with no session, Sites with one, one box for both. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HeaderSlot } from './HeaderSlot';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

const COOKIE = 'sb-127-auth-token';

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

  it('offers Sites to a reader with a session cookie, and hides Log in and the sign-up', () => {
    document.cookie = `${COOKIE}=base64-e30; path=/`;
    mount(<HeaderSlot signup={<a href="/signup">Start free</a>} />);
    expect(shown()).toEqual([['Sites', '/dashboard']]);
  });

  it('takes the server answer where the page has one (Pricing), without a cookie', () => {
    mount(<HeaderSlot signedIn />);
    expect(shown()).toEqual([['Sites', '/dashboard']]);
    expect(renderToStaticMarkup(<HeaderSlot signedIn />)).not.toContain('/login');
  });

  it('ignores a cookie that is not a session (the PKCE verifier)', () => {
    document.cookie = `${COOKIE}-code-verifier=x; path=/`;
    mount(<HeaderSlot />);
    expect(shown()).toEqual([['Log in', '/login']]);
    document.cookie = `${COOKIE}-code-verifier=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  });
});
