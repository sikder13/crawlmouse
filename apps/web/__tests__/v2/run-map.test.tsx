// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { RunMap, STILL_STEP_MS } from '../../components/v2/map/RunMap';
import { stateAt } from '../../lib/v2/progress';
import { recording } from '../../lib/v2/recordings';
import { runLayoutInput } from '../../lib/v2/view/run-map';

/**
 * The running map draws in every state that has pages (note 031, fix 1) and, with reduced motion,
 * paints the map as it is with nothing mid-way (fix 2). What is counted is the pages the last paint
 * drew, which the canvas carries as data-v2-drawn-nodes: pages, not glow. jsdom has no Worker, so
 * the product's layout runs on the page (layout-scheduler.ts), and no canvas, so a 2D context that
 * draws nothing stands in.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let host: HTMLDivElement;
let reduce = false;
let hidden = false;

const noop = () => {};
/** Paints of the pages' canvas: each paint clears it once. */
let paints = 0;
function fakeContext(canvas: HTMLCanvasElement) {
  const clearRect = () => {
    if (canvas.hasAttribute('data-v2-drawn-nodes')) paints++;
  };
  return new Proxy(
    {
      canvas,
      clearRect,
      createRadialGradient: () => ({ addColorStop: noop }),
      measureText: (t: string) => ({ width: t.length * 7 }),
    },
    {
      get: (t, k) => (k in t ? t[k as keyof typeof t] : noop),
      set: () => true,
    },
  ) as unknown as CanvasRenderingContext2D;
}

beforeEach(() => {
  reduce = false;
  hidden = false;
  window.matchMedia = ((q: string) => ({
    matches: q.includes('reduce') ? reduce : false,
    media: q,
    addEventListener: noop,
    removeEventListener: noop,
  })) as unknown as typeof window.matchMedia;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    return fakeContext(this);
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;
  if (typeof globalThis.Path2D === 'undefined') {
    globalThis.Path2D = class {
      moveTo() {}
      lineTo() {}
    } as unknown as typeof Path2D;
  }
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

const drawn = () =>
  Number(host.querySelector<HTMLCanvasElement>('[data-v2-drawn-nodes]')!.dataset.v2DrawnNodes);
const midway = () =>
  Number(host.querySelector<HTMLCanvasElement>('[data-v2-midway]')!.dataset.v2Midway);
/** The most pages any paint seen while waiting drew mid-motion. */
let mostMidway = 0;

/** Waits, in real time, until the layout has landed and been painted. */
async function painted(min: number, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    mostMidway = Math.max(mostMidway, midway());
    if (drawn() >= min) return drawn();
  }
  return drawn();
}

const bad = recording('bad-site').events;
const render = (t: number, final = false) =>
  act(() =>
    root!.render(<RunMap state={stateAt(bad, t)} final={final} label="The site’s link map" />),
  );
const known = (t: number) => runLayoutInput(stateAt(bad, t)).input.length;

describe('the running map, in every state that has pages', { timeout: 20_000 }, () => {
  it('opened mid-check (or reloaded), draws every page so far at once', async () => {
    await render(47_000);
    expect(await painted(known(47_000))).toBe(known(47_000));
  });

  it('brought back to the foreground, draws the pages that arrived while it was hidden', async () => {
    await render(30_000);
    await painted(known(30_000));
    hidden = true;
    await render(60_000);
    hidden = false;
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await painted(known(60_000))).toBe(known(60_000));
  });

  it('finished, draws the whole map', async () => {
    const end = bad[bad.length - 1]!.at_ms;
    await render(end, true);
    expect(await painted(known(end))).toBe(known(end));
  });

  it('says "settled" only once the final layout is painted, and "pending" before', async () => {
    const end = bad[bad.length - 1]!.at_ms;
    await render(end, true);
    const box = document.querySelector('[data-v2-map]')!;
    expect(box.getAttribute('data-v2-layout')).toBe('pending');
    await painted(known(end));
    for (let i = 0; i < 80 && box.getAttribute('data-v2-layout') !== 'settled'; i++) {
      await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    }
    expect(box.getAttribute('data-v2-layout')).toBe('settled');
    expect(drawn()).toBe(known(end));
  });

  // A handful more pages (5, under the batch a reload draws settled) after the first paint.
  const arrive = async () => {
    await render(40_000);
    await painted(known(40_000));
    mostMidway = 0;
    await render(44_000);
    expect(known(44_000) - known(40_000)).toBeGreaterThan(0);
    expect(await painted(known(44_000))).toBe(known(44_000));
    // Long enough that a page landing (420 ms) is seen mid-way, if it is drawn mid-way at all.
    await painted(Infinity, 600);
  };

  it('with motion, pages that arrive land: some paints draw them mid-way', async () => {
    await arrive();
    expect(mostMidway).toBeGreaterThan(0);
  });

  it('with reduced motion, pages that arrive are painted in place, none mid-way (fix 2)', async () => {
    reduce = true;
    await arrive();
    expect(mostMidway).toBe(0);
  });

  it('with reduced motion, the still map fills in steps, at most one a second (fix 2)', async () => {
    reduce = true;
    await render(40_000);
    await painted(known(40_000));
    // Wait out the step the first paint began, then ten updates in half a second.
    await painted(Infinity, STILL_STEP_MS);
    paints = 0;
    const start = Date.now();
    for (let i = 1; i <= 10; i++) {
      await render(40_000 + i * 200);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });
    }
    expect(Date.now() - start).toBeLessThan(STILL_STEP_MS);
    expect(paints).toBeLessThanOrEqual(1);
  });

  it('draws nothing before the check has a page', async () => {
    await render(0);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(drawn()).toBe(0);
  });
});
