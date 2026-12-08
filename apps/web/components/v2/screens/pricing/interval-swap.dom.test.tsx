// @vitest-environment jsdom
/**
 * The Monthly / Yearly switch (note 091, the approved `pricing-hifi.html`): prices and lines swap in
 * place, with no page load. The server renders the page for both intervals and the switch shows one;
 * its links keep their hrefs, so without the script each is still an ordinary link.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IntervalSwap, SWAP_MS } from './IntervalSwap';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const body = (interval: 'month' | 'year') => (
  <>
    <nav>
      <a
        href="/pricing"
        data-v2-interval="month"
        aria-current={interval === 'month' ? 'page' : undefined}
      >
        Monthly
      </a>
      <a
        href="/pricing?interval=year"
        data-v2-interval="year"
        aria-current={interval === 'year' ? 'page' : undefined}
      >
        Yearly
      </a>
    </nav>
    <span data-v2-bill="" className="amt">
      {interval === 'month' ? '$19' : '$190'}
    </span>
    <form action="/api/billing/checkout" method="post">
      <input type="hidden" name="interval" value={interval} />
    </form>
  </>
);

let host: HTMLDivElement;
let root: Root;
let reduce = false;

beforeEach(() => {
  vi.useFakeTimers();
  reduce = false;
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') && reduce }));
  window.history.replaceState(null, '', '/pricing');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const render = () =>
  act(() =>
    root.render(
      <IntervalSwap initial="month" month={body('month')} year={body('year')} fading="fading" />,
    ),
  );
const yearly = () => host.querySelector<HTMLAnchorElement>('a[data-v2-interval="year"]')!;
const click = (a: HTMLAnchorElement) => {
  const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  act(() => {
    a.dispatchEvent(e);
  });
  return e;
};
const shown = () => ({
  price: host.querySelector('.amt')!.textContent,
  interval: host.querySelector<HTMLInputElement>('input[name="interval"]')!.value,
  current: host.querySelector('a[aria-current="page"]')!.textContent,
});

describe('the Monthly / Yearly switch', () => {
  it('renders the interval the request asked for, and only that one', () => {
    render();
    expect(shown()).toEqual({ price: '$19', interval: 'month', current: 'Monthly' });
    expect(host.querySelectorAll('.amt')).toHaveLength(1);
  });

  it('keeps each link an ordinary link with its href, for a page without the script', () => {
    render();
    expect(yearly().getAttribute('href')).toBe('/pricing?interval=year');
  });

  it('swaps prices, the plan forms and the current link in place, after the fade, with no page load', () => {
    render();
    const e = click(yearly());
    expect(e.defaultPrevented).toBe(true);
    // Fading out: the old figures still show, under the fade class.
    expect(shown().price).toBe('$19');
    expect(host.firstElementChild!.className).toContain('fading');
    act(() => vi.advanceTimersByTime(SWAP_MS));
    expect(shown()).toEqual({ price: '$190', interval: 'year', current: 'Yearly' });
    expect(host.firstElementChild!.className).not.toContain('fading');
    expect(window.location.pathname + window.location.search).toBe('/pricing?interval=year');
  });

  it('fades for 160 ms, as the approved file does', () => {
    expect(SWAP_MS).toBe(160);
  });

  it('swaps at once under reduced motion', () => {
    reduce = true;
    render();
    click(yearly());
    expect(shown().price).toBe('$190');
    expect(host.firstElementChild!.className).not.toContain('fading');
  });

  it('leaves a click with a modifier key to the browser (a new tab)', () => {
    render();
    const e = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 0,
      metaKey: true,
    });
    act(() => {
      yearly().dispatchEvent(e);
    });
    expect(e.defaultPrevented).toBe(false);
    act(() => vi.advanceTimersByTime(SWAP_MS));
    expect(shown().price).toBe('$19');
  });

  it('does nothing on the interval already shown', () => {
    render();
    const e = click(host.querySelector<HTMLAnchorElement>('a[data-v2-interval="month"]')!);
    expect(e.defaultPrevented).toBe(true);
    act(() => vi.advanceTimersByTime(SWAP_MS));
    expect(shown().price).toBe('$19');
    expect(host.firstElementChild!.className).not.toContain('fading');
  });
});
