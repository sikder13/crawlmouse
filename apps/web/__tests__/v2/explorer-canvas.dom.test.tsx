// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mapPreview } from '../../app/(v2-preview)/v2-preview/_preview/maps';
import ExplorerCanvas from '../../components/v2/screens/map/ExplorerCanvas';
import { viewport } from '../../components/v2/screens/map/viewport';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Issue #526: where the browser gives no drawing context, the stage says so and is not blank. */
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({ addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('says why no map is drawn when the browser cannot draw one', () => {
  const { nodes, initial } = mapPreview('all');
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() =>
    root.render(
      <ExplorerCanvas
        nodes={nodes}
        selected={initial}
        highlight={null}
        view={viewport(1, nodes[0]!)}
        onSelect={() => {}}
      />,
    ),
  );
  act(() => void vi.advanceTimersByTime(100));
  expect(host.querySelector('canvas')).toBeNull();
  expect(host.textContent).toBe(
    'This browser could not draw the link map. List view shows every page on it.',
  );
});
