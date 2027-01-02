// @vitest-environment jsdom
/** A notice is of the reader's last action: it goes, from the page and its address, at the next one. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newAction } from '../../../../lib/v2/last-action';
import { Notice } from './Notice';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  window.history.replaceState(null, '', '/');
});

describe('Notice', () => {
  it('stays until the reader acts again, and then leaves the page and the address', () => {
    window.history.replaceState(
      null,
      '',
      '/sites/1?fixes=all&notice=invalid_host&next=2027-01-02T15:00:00.000Z#fixes',
    );
    act(() => root.render(<Notice notice={{ code: 'invalid_host', text: 'Not an address.' }} />));
    expect(host.textContent).toBe('Not an address.');
    act(() => newAction());
    expect(host.textContent).toBe('');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(
      '/sites/1?fixes=all#fixes',
    );
  });

  it('an action on a page with no notice leaves its address as it is', () => {
    window.history.replaceState(null, '', '/sites/1?fixes=all&page=2');
    newAction();
    expect(window.location.search).toBe('?fixes=all&page=2');
  });
});
