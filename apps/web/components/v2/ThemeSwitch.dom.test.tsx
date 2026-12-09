// @vitest-environment jsdom
/**
 * Note 092: Home's footer switch is the site's one public theme control. Three icon buttons, System,
 * Light and Dark, each named and marked pressed; a click applies the choice and stores it under the
 * key the root layout reads before a page paints (`lib/theme-boot.ts`).
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ThemeSwitch } from './ThemeSwitch';
import { THEME_STORE } from './theme-apply';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

beforeEach(() => {
  document.documentElement.removeAttribute('data-theme');
  window.localStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.documentElement.removeAttribute('data-theme');
  window.localStorage.clear();
});

const mount = () => {
  root = createRoot(host);
  act(() => root!.render(<ThemeSwitch />));
};
const buttons = () => [...host.querySelectorAll('button')];
const pressed = () =>
  buttons()
    .filter((b) => b.getAttribute('aria-pressed') === 'true')
    .map((b) => b.getAttribute('aria-label'));
const press = (label: string) =>
  act(() => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());

describe('ThemeSwitch', () => {
  it('is a group named Theme of three named buttons: System, Light, Dark', () => {
    mount();
    const group = host.querySelector('[role="group"]');
    expect(group?.getAttribute('aria-label')).toBe('Theme');
    expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual(['System', 'Light', 'Dark']);
    expect(buttons().every((b) => b.type === 'button')).toBe(true);
    // Icons only: the name is the label, and the drawing is hidden from assistive tech.
    expect(
      buttons().every((b) => b.querySelector('svg')?.getAttribute('aria-hidden') === 'true'),
    ).toBe(true);
  });

  it('shows System pressed when nothing is stored', () => {
    mount();
    expect(pressed()).toEqual(['System']);
  });

  it.each(['light', 'dark'] as const)('shows the stored %s pressed', (t) => {
    window.localStorage.setItem(THEME_STORE, t);
    mount();
    expect(pressed()).toEqual([t === 'light' ? 'Light' : 'Dark']);
  });

  it.each([
    ['Dark', 'dark'],
    ['Light', 'light'],
  ] as const)('%s applies and stores the choice', (label, value) => {
    mount();
    press(label);
    expect(document.documentElement.getAttribute('data-theme')).toBe(value);
    expect(window.localStorage.getItem(THEME_STORE)).toBe(value);
    expect(pressed()).toEqual([label]);
  });

  it('System removes data-theme and stores "system", so the device decides', () => {
    window.localStorage.setItem(THEME_STORE, 'dark');
    document.documentElement.setAttribute('data-theme', 'dark');
    mount();
    press('System');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(window.localStorage.getItem(THEME_STORE)).toBe('system');
    expect(pressed()).toEqual(['System']);
  });
});
