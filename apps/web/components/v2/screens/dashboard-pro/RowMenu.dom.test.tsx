// @vitest-environment jsdom
/** A watched site's row actions: one button that opens all six, by mouse or keyboard. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixture } from '../../../../lib/v2/fixtures';
import { proDashboardView } from '../../../../lib/v2/view/dashboard-pro';
import { ProDashboardScreen } from './ProDashboardScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no layout, so no scrollIntoView, which ActionControl calls on keyboard focus.
Element.prototype.scrollIntoView = () => undefined;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const d = fixture('bad-site');
  const data = proDashboardView(d, {
    accountId: 'a0000000-0000-4000-8000-000000000001',
    now: d.as_of,
  });
  act(() => root.render(<ProDashboardScreen data={data} />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const menus = () => [...host.querySelectorAll<HTMLElement>('[data-v2-row-actions]')];
const parts = (menu: HTMLElement) => ({
  button: menu.querySelector<HTMLButtonElement>(':scope > button')!,
  panel: menu.querySelector<HTMLElement>('ul')!,
});
const escape = () =>
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });

describe('a site row’s Actions menu', () => {
  it('is one closed button a row, named with its site, holding all six actions', () => {
    // The first table is Sites; the Monitoring table below it has no menus.
    expect(menus()).toHaveLength(host.querySelector('table')!.querySelectorAll('tbody tr').length);
    const { button, panel } = parts(menus()[0]!);
    expect(button.textContent).toBe('Actions for example-outfitter.com');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);
    expect([...panel.querySelectorAll('a, button')].map((e) => e.textContent)).toEqual(
      ['Open latest audit', 'Link map', 'Fixes', 'Report', 'Run check', 'Monitoring'].map(
        (l) => `${l} for example-outfitter.com`,
      ),
    );
  });

  it('opens on a click and closes on Escape, with focus back on the button', () => {
    const { button, panel } = parts(menus()[0]!);
    act(() => button.click());
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.hidden).toBe(false);
    act(() => panel.querySelector('a')!.focus());
    escape();
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('closes on a press outside, and when focus moves to another row', () => {
    const first = parts(menus()[0]!);
    act(() => first.button.click());
    act(() => {
      host.querySelector('h1')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(first.panel.hidden).toBe(true);

    act(() => first.button.click());
    act(() => first.panel.querySelector('a')!.focus());
    expect(first.panel.hidden).toBe(false);
    act(() => parts(menus()[1]!).button.focus());
    expect(first.panel.hidden).toBe(true);
  });
});
