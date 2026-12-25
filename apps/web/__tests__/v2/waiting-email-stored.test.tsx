/**
 * The waiting screen's email ask, from its button to `checks.notify_email` (issue #504): the live
 * crawl screen is mounted and submitted, and its request goes through the middleware's guard, the
 * notify route and the route's production dependencies (`checkRouteDeps`) into the migrated schema
 * as `service_role`, over a PostgREST stand-in on PGlite. Replaced: the session (a visitor has
 * none), the service-role client's transport and Inngest.
 *
 * The file runs in the node environment with a JSDOM window put in place by hand: under vitest's
 * jsdom environment a module's `import.meta.url` is not a file URL, and the migration harness reads
 * files by it.
 */
import type { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const h = await vi.hoisted(async () => {
  const { JSDOM } = await import('jsdom');
  const { window } = new JSDOM('<!doctype html><body></body>', {
    url: 'https://crawlmouse.test/',
    pretendToBeVisual: true,
  });
  // jsdom has no matchMedia, no EventSource and does not lay out SVG; the crawl screen's map asks.
  const quiet = {
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  Object.assign(window, { matchMedia: () => quiet });
  (window.SVGElement.prototype as unknown as { getScreenCTM: () => null }).getScreenCTM = () =>
    null;
  (window.HTMLCanvasElement.prototype as unknown as { getContext: () => null }).getContext = () =>
    null;
  class SilentEventSource {
    static CLOSED = 2;
    readyState = 0;
    addEventListener() {}
    close() {}
  }
  const globals: Record<string, unknown> = {
    window,
    document: window.document,
    location: window.location,
    navigator: window.navigator,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement,
    Node: window.Node,
    matchMedia: () => quiet,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    CSS: { escape: (v: string) => v },
    EventSource: SilentEventSource,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  return { admin: null as unknown, sent: [] as unknown[] };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => h.admin }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));
vi.mock('../../../../inngest/client', () => ({
  inngest: { send: async (event: unknown) => void h.sent.push(event) },
}));

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { POST as notifyRoute } from '../../app/api/checks/[id]/notify/route';
import { LiveCrawl } from '../../app/audit/[id]/_crawl/LiveCrawl';
import { guardApi } from '../../middleware';
import { postgrestOver } from '../helpers/postgrest-pglite';
import { checkRow } from './_lib/check-routes-harness';
import { anonymousCheck, doorDb } from './_lib/door-pglite';

const ORIGIN = 'https://crawlmouse.test';
const EMAIL = 'visitor@example.com';

let db: PGlite;
let root: Root | null = null;
beforeAll(async () => {
  db = await doorDb();
  h.admin = postgrestOver(db);
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
}, 120_000);
afterAll(async () => {
  act(() => root?.unmount());
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await db?.close();
});

/** The browser's request for `url`, as the middleware and then the route receive it. */
const serve = (checkId: string) => async (url: string, init: RequestInit) => {
  expect(url).toBe(`/api/checks/${checkId}/notify`);
  const req = new NextRequest(`${ORIGIN}${url}`, {
    method: init.method,
    body: init.body as string,
    headers: {
      ...(init.headers as Record<string, string>),
      origin: ORIGIN,
      'sec-fetch-site': 'same-origin',
      'x-forwarded-for': '203.0.113.7',
    },
  });
  const guarded = guardApi(req, () => undefined);
  if (guarded.headers.get('x-middleware-next') !== '1') return guarded;
  return notifyRoute(req, { params: Promise.resolve({ id: checkId }) });
};

describe('the waiting screen’s email ask', () => {
  it('stores the submitted address in the check’s notify_email, then says so', async () => {
    const { checkId } = await anonymousCheck(
      db,
      'waiting.example',
      new Date(Date.now() + 60 * 60_000),
    );
    vi.stubGlobal('fetch', serve(checkId));
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<LiveCrawl checkId={checkId} host="waiting.example" />));
    expect((await checkRow(db, checkId)).notify_email).toBeNull();

    host.querySelector<HTMLInputElement>('input[name="email"]')!.value = EMAIL;
    const submit = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === 'Email me the result',
    )!;
    await act(async () => {
      submit.click();
      await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 10_000 });
    });

    expect((await checkRow(db, checkId)).notify_email).toBe(EMAIL);
    expect(host.textContent).toContain('address noted');
    expect(host.textContent).toContain(EMAIL);
  }, 30_000);
});
