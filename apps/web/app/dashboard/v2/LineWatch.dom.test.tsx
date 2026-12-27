// @vitest-environment jsdom
/**
 * Issue #588: the dashboard's row and top message show a queued large audit's place in line, and the
 * number moves through the status address, with no page load. `fetch` stands in for that address and
 * `refresh` for the page load; the screens are the dashboard's own, from the views the server builds.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardScreen } from '@/components/v2/screens/dashboard/DashboardScreen';
import { ProDashboardScreen } from '@/components/v2/screens/dashboard-pro/ProDashboardScreen';
import { CHECK_POLL_MS } from '@/components/v2/screens/site/site-status';
import { dashboardView } from '@/lib/v2/view/dashboard';
import { proDashboardView } from '@/lib/v2/view/dashboard-pro';
import {
  AGAIN,
  FIRST,
  LINE_ACCOUNT,
  LINE_NOW,
  lineDataset,
  placesOf,
} from '@/lib/v2/view/in-line-test-support';
import { LineWatch } from './LineWatch';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/dashboard',
  useSearchParams: () => new URLSearchParams(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NEXT = 'Next in line. It starts as soon as a running audit finishes.';
const viewer = { accountId: LINE_ACCOUNT, now: LINE_NOW };

let root: Root;
let host: HTMLElement;
let visibility: DocumentVisibilityState;
/** What the status address answers for a site: its check's place, no place, no check, or a failure. */
let status: Record<string, number | 'started' | 'ended' | 'error'>;
let asked: { url: string; at: number }[];

const checkOf = (site: string) => (site === AGAIN.id ? AGAIN : FIRST).checkId;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(LINE_NOW) });
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  router.refresh.mockReset();
  asked = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push({ url, at: Date.now() });
    const site = /^\/api\/sites\/([^/]+)\/status$/.exec(url)![1]!;
    const s = status[site]!;
    if (s === 'error') throw new TypeError('Failed to fetch');
    const check = s === 'ended' ? null : { id: checkOf(site), status: 'queued' };
    const body = {
      now: new Date().toISOString(),
      check,
      ...(typeof s === 'number' && { place: s }),
    };
    return new Response(JSON.stringify(body));
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type Screen = 'pro' | 'agency';
/** Draws the dashboard as the server builds it now. */
function draw(screen: Screen, places: ReadonlyMap<string, number>) {
  const d = lineDataset();
  const pro = proDashboardView(d, viewer, undefined, undefined, places);
  const paid = dashboardView(d, viewer, undefined, undefined, undefined, places);
  const { inLine } = screen === 'pro' ? pro : paid;
  return act(() =>
    root.render(
      <LineWatch checks={inLine} readAt={new Date().toISOString()}>
        {screen === 'pro' ? <ProDashboardScreen data={pro} /> : <DashboardScreen data={paid} />}
      </LineWatch>,
    ),
  );
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const rows = () =>
  [...host.querySelectorAll('[data-v2-in-line="row"]')].map((el) => el.textContent);
/** The top message: the Agency head's paragraph, or the Pro headline's title and lead. */
const message = (screen: Screen) => {
  if (screen === 'agency') return host.querySelector('[data-v2-in-line="message"]')!.textContent;
  const h1 = host.querySelector('h1')!;
  return `${h1.textContent} ${h1.nextElementSibling!.textContent}`;
};

describe.each(['pro', 'agency'] as const)('the %s dashboard', (screen) => {
  it('moves the row and the top message with the status address, and loads no page', async () => {
    status = { [AGAIN.id]: 2 };
    await draw(screen, placesOf(3));
    expect(rows()).toEqual(['In line, number 3']);
    expect(message(screen)).toBe(
      `Your re-check of ${AGAIN.host} is number 3 in line. It starts by itself when a place opens.`,
    );
    await pass(CHECK_POLL_MS);
    expect(asked.map((a) => a.url)).toEqual([`/api/sites/${AGAIN.id}/status`]);
    expect(rows()).toEqual(['In line, number 2']);
    expect(message(screen)).toContain('is number 2 in line.');
    status = { [AGAIN.id]: 1 };
    await pass(CHECK_POLL_MS);
    expect(rows()).toEqual([NEXT]);
    expect(message(screen)).toBe(NEXT);
    expect(host.textContent).not.toMatch(/number 1\b/);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('a first check is called a check', async () => {
    await draw(screen, placesOf(undefined, 4));
    expect(message(screen)).toContain(`Your check of ${FIRST.host} is number 4 in line.`);
  });

  it('with nothing in line shows no place and asks nothing', async () => {
    await draw(screen, placesOf());
    await pass(CHECK_POLL_MS * 5);
    expect(rows()).toEqual([]);
    expect(host.querySelector('[data-v2-in-line]')).toBeNull();
    expect(asked).toEqual([]);
  });
});

describe('LineWatch', () => {
  it.each(['started', 'ended'] as const)(
    'loads the page once when the check has left the line (%s)',
    async (left) => {
      status = { [AGAIN.id]: left };
      router.refresh.mockImplementation(() => void draw('pro', placesOf()));
      await draw('pro', placesOf(1));
      for (let i = 0; i < 5; i++) await pass(CHECK_POLL_MS);
      expect(router.refresh).toHaveBeenCalledTimes(1);
      expect(asked).toHaveLength(1);
      expect(rows()).toEqual([]);
    },
  );

  it('two sites in line: asks both together, half as often', async () => {
    status = { [AGAIN.id]: 1, [FIRST.id]: 2 };
    await draw('pro', placesOf(2, 3));
    await pass(CHECK_POLL_MS * 2 - 1);
    expect(asked).toEqual([]);
    await pass(1);
    expect(asked).toHaveLength(2);
    expect(rows().sort()).toEqual(['In line, number 2', NEXT]);
    await pass(CHECK_POLL_MS * 2);
    expect(asked).toHaveLength(4);
  });

  it('a question that fails keeps the number and is asked again', async () => {
    status = { [AGAIN.id]: 'error' };
    await draw('pro', placesOf(3));
    await pass(CHECK_POLL_MS * 2);
    expect(asked).toHaveLength(2);
    expect(rows()).toEqual(['In line, number 3']);
    expect(router.refresh).not.toHaveBeenCalled();
    status = { [AGAIN.id]: 2 };
    await pass(CHECK_POLL_MS);
    expect(rows()).toEqual(['In line, number 2']);
  });

  it('a hidden tab asks nothing until it is shown', async () => {
    status = { [AGAIN.id]: 2 };
    await draw('pro', placesOf(3));
    visibility = 'hidden';
    await pass(CHECK_POLL_MS * 5);
    expect(asked).toEqual([]);
    visibility = 'visible';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(asked).toHaveLength(1);
    expect(rows()).toEqual(['In line, number 2']);
  });

  it('a page built after the answer is shown as built', async () => {
    status = { [AGAIN.id]: 3 };
    await draw('pro', placesOf(4));
    await pass(CHECK_POLL_MS);
    expect(rows()).toEqual(['In line, number 3']);
    await pass(1_000);
    await draw('pro', placesOf(2));
    expect(rows()).toEqual(['In line, number 2']);
  });
});
