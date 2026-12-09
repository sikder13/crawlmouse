// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { THEME_BOOT, THEME_STORE } from './theme-boot';
import { THEME_STORE as APPLY_STORE } from '../components/v2/theme-apply';

/** The script as the browser runs it: the string itself, not a copy of its logic. */
const boot = () => new Function(THEME_BOOT)();

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

describe('THEME_BOOT, the pre-paint theme script', () => {
  it.each(['light', 'dark'] as const)('applies a stored %s', (t) => {
    window.localStorage.setItem(THEME_STORE, t);
    boot();
    expect(document.documentElement.getAttribute('data-theme')).toBe(t);
  });

  it.each([
    ['system', 'system'],
    ['nothing stored', null],
    ['an unknown value', 'sepia'],
    ['a different case', 'Dark'],
  ])('leaves the device in charge for %s', (_name, value) => {
    if (value !== null) window.localStorage.setItem(THEME_STORE, value);
    boot();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('reads the key the theme controls write (theme-apply.ts)', () => {
    expect(APPLY_STORE).toBe(THEME_STORE);
    expect(THEME_BOOT).toContain(JSON.stringify(THEME_STORE));
    expect(THEME_STORE).toBe('crawlmouse-theme');
  });

  it('does not throw when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(boot).not.toThrow();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});
