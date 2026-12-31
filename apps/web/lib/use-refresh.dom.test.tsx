// @vitest-environment jsdom
/**
 * A page read again is drawn even where React was not told that it has come. `lost` stands in for such
 * a page: a promise whose value is there and which calls nobody back.
 */
import { act, use, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const { REDRAW_MS, useRefresh } = await import('./use-refresh');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Page = Promise<string> & { status?: 'pending' | 'fulfilled'; value?: string };
const lost = (): Page =>
  Object.assign(new Promise<string>(() => {}), { status: 'pending' as const });
const drawn: Page = Object.assign(Promise.resolve('old'), {
  status: 'fulfilled' as const,
  value: 'old',
});

let root: Root;
let host: HTMLDivElement;
let again: () => void;
let next: Page;
let draws = 0;

function Reader() {
  const [refreshing, refresh] = useRefresh();
  again = refresh;
  draws += 1;
  return <i>{refreshing ? 'reading' : 'idle'}</i>;
}
function App() {
  const [page, setPage] = useState(drawn);
  router.refresh.mockImplementation(() => setPage(next));
  return (
    <>
      <Reader />
      <b>{use(page as Promise<string>)}</b>
    </>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  root = createRoot(host);
  act(() => root.render(<App />));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

it('draws a page that came without React being told, and then stops', async () => {
  next = lost();
  await act(async () => again());
  expect(host.textContent).toBe('readingold');
  Object.assign(next, { status: 'fulfilled', value: 'new' });
  await pass(REDRAW_MS - 1);
  expect(host.textContent).toBe('readingold');
  await pass(1);
  expect(host.textContent).toBe('idlenew');
  expect(router.refresh).toHaveBeenCalledTimes(1);
  const before = draws;
  await pass(REDRAW_MS * 10);
  expect(draws).toBe(before);
});
