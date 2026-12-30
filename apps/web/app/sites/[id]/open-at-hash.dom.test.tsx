// @vitest-environment jsdom
/** The site page goes to the part its link names, once the part is there (#653). */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SITE_SETTINGS_ANCHOR } from '@/lib/v2/view/account-actions';
import { OpenAtHash } from './OpenAtHash';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('a link to a part of the site page', () => {
  const went = vi.fn();
  let root: Root;

  beforeEach(() => {
    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    // jsdom lays nothing out, so it has no scrollIntoView of its own.
    Element.prototype.scrollIntoView = function (this: Element) {
      went(this.id);
    };
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = '';
    window.history.replaceState(null, '', '/');
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    went.mockReset();
  });

  const open = (hash: string) => {
    window.history.replaceState(null, '', `/sites/1${hash}`);
    act(() =>
      root.render(
        <>
          <OpenAtHash />
          <section id={SITE_SETTINGS_ANCHOR}>Settings for this site</section>
        </>,
      ),
    );
  };

  it('goes to the settings card for #settings', () => {
    open(`#${SITE_SETTINGS_ANCHOR}`);
    expect(went.mock.calls).toEqual([[SITE_SETTINGS_ANCHOR]]);
  });

  it('stays where it is with no anchor, or one the page does not have', () => {
    open('');
    open('#gone');
    expect(went).not.toHaveBeenCalled();
  });

  it('does not move a page that has already scrolled', () => {
    Object.defineProperty(window, 'scrollY', { value: 400, configurable: true });
    open(`#${SITE_SETTINGS_ANCHOR}`);
    expect(went).not.toHaveBeenCalled();
  });
});
