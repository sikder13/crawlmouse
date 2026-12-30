// @vitest-environment jsdom
/**
 * The controls of the incidents screens whose routes are not built (issue #646): a press is announced
 * in a live region that was there before it, says that nothing was saved or sent, and calls nothing.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TestAlert, UnsavedControls } from '../../components/v2/screens/alerts/AlertParts';
import {
  alertsTabPreview,
  incidentPreview,
} from '../../app/(v2-preview)/v2-preview/_preview/screens';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
const fetched = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  fetched.mockReset();
  vi.unstubAllGlobals();
});

const button = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === name)!;
const said = () => host.querySelector('[role="status"]')!.textContent;

it('"I’m on it" and "This is intended" are announced, one at a time, and can be taken back', () => {
  act(() => root.render(<UnsavedControls controls={incidentPreview().controls} />));
  expect(said()).toBe('');
  act(() => button('I’m on it').click());
  expect(button('I’m on it').getAttribute('aria-pressed')).toBe('true');
  expect(said()).toBe('Marked on this screen only. Your answer is not saved yet.');
  act(() => button('This is intended').click());
  expect(button('I’m on it').getAttribute('aria-pressed')).toBe('false');
  expect(button('This is intended').getAttribute('aria-pressed')).toBe('true');
  expect(said()).toBe('Marked as intended on this screen only. It is not saved yet.');
  act(() => button('This is intended').click());
  expect(said()).toBe('');
  expect(fetched).not.toHaveBeenCalled();
});

it('"Send a test alert" says that nothing was sent', () => {
  act(() => root.render(<TestAlert test={alertsTabPreview('incidents').test!} />));
  expect(said()).toBe('');
  act(() => button('Send a test alert').click());
  expect(said()).toBe('Nothing was sent. Test alerts are not connected yet.');
  expect(fetched).not.toHaveBeenCalled();
});
