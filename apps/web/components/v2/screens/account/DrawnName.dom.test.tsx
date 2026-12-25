// @vitest-environment jsdom
/**
 * The Monitoring header's drawn name (issue #525): announced where the header row is drawn, and out
 * of the accessibility tree, not out of the page, where the stacked table leaves the name to its
 * screen-reader copy. What Chromium makes of the stylesheet is tests/visual/mid-width.spec.ts's.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DrawnName, STACKED } from './DrawnName';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let narrow = false;
const listeners = new Set<() => void>();

beforeEach(() => {
  narrow = false;
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q === STACKED && narrow,
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f),
  }));
  host = document.createElement('div');
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const render = () => act(() => root.render(<DrawnName>Last alert</DrawnName>));
const name = () => host.querySelector('span')!;
const resize = (to: boolean) =>
  act(() => {
    narrow = to;
    listeners.forEach((f) => f());
  });

it('carries no mark where the header is drawn, nor in the server’s HTML', () => {
  render();
  expect(name().hasAttribute('aria-hidden')).toBe(false);
  expect(renderToString(<DrawnName>Last alert</DrawnName>)).not.toContain('aria-hidden');
});

it('is hidden from a screen reader where the table stacks, and follows the width', () => {
  narrow = true;
  render();
  expect(name().getAttribute('aria-hidden')).toBe('true');
  expect(name().textContent).toBe('Last alert');
  resize(false);
  expect(name().hasAttribute('aria-hidden')).toBe(false);
  resize(true);
  expect(name().getAttribute('aria-hidden')).toBe('true');
  act(() => root.render(null));
  expect(listeners.size).toBe(0);
});

it('stacks at the stylesheet’s own width, where the drawn name is clipped and not removed', () => {
  const css = readFileSync(join(__dirname, 'Monitoring.module.css'), 'utf8');
  const block = css.split('@media ').find((b) => b.includes('.drawnName {'))!;
  expect(block.startsWith(`${STACKED} {`)).toBe(true);
  const rule = /\.drawnName \{([^}]*)\}/.exec(block)![1]!;
  expect(rule).toContain('clip-path: inset(50%)');
  expect(rule).not.toMatch(/display|visibility/);
});
