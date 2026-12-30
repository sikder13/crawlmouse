// @vitest-environment jsdom
/**
 * The signed-in segments' error boundaries (CC-33 D5): each reports the error to Sentry, shows the
 * error screen with the event's id, retries by refreshing the route from the server and then
 * resetting the boundary inside one transition, and links support with the mailto the builder makes
 * from the page's path, the ids in it, the event id and the error's digest.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shellPreview, switcherPreview } from '../../app/(v2-preview)/v2-preview/_preview/accounts';
import { SUPPORT_COPY } from '../../lib/v2/copy/support';
import { supportMailto } from '../../lib/v2/support/mailto';
import type { SegmentErrorProps } from '../../components/v2/screens/support/SegmentError';

const sentry = vi.hoisted(() => ({ id: '' }));
const nav = vi.hoisted(() => ({ path: '/' }));
const captureException = vi.hoisted(() => vi.fn((_error: unknown) => sentry.id));
const calls = vi.hoisted(() => [] as string[]);
const refresh = vi.hoisted(() => vi.fn(() => void calls.push('refresh')));
// The boundary reports through the lazy client (F-045; lib/sentry-lazy.dom.test.ts runs it).
vi.mock('../../lib/sentry-lazy', () => ({
  reportToSentry: async (error: unknown) => captureException(error),
}));
// React's own startTransition, with a mark in `calls` before and after the callback runs.
vi.mock('react', async (importOriginal) => {
  const real = await importOriginal<typeof import('react')>();
  return {
    ...real,
    startTransition: (scope: () => void) => {
      calls.push('transition:start');
      real.startTransition(scope);
      calls.push('transition:end');
    },
  };
});
vi.mock('next/navigation', () => ({ usePathname: () => nav.path, useRouter: () => ({ refresh }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SITE = '0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11';
const EVENT = '4f0b6c1d2e3a4b5c6d7e8f9a0b1c2d3e';
const DIGEST = '2384917703';
const APP = join(__dirname, '..', '..', 'app');

/** `GET /api/me/shell`, which gives no frame unless a test says otherwise. */
const shellAnswer = vi.fn<(url: string) => Promise<Response>>();
beforeEach(() => {
  shellAnswer.mockReset().mockImplementation(async () => new Response('{}', { status: 404 }));
  vi.stubGlobal('fetch', shellAnswer);
});

let root: Root | null = null;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.history.replaceState(null, '', '/');
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  captureException.mockClear();
  refresh.mockClear();
  calls.length = 0;
});

async function mount(Boundary: ComponentType<SegmentErrorProps>, props: SegmentErrorProps) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  // Async, so the report's id, which arrives after the SDK has loaded, is on the screen.
  await act(async () => root!.render(<Boundary {...props} />));
  return host;
}

const BOUNDARIES: [string, string, () => Promise<{ default: ComponentType<SegmentErrorProps> }>][] =
  [
    ['(account)', '/settings', () => import('../../app/(account)/error')],
    ['sites', `/sites/${SITE}`, () => import('../../app/sites/error')],
    ['dashboard/v2', '/dashboard', () => import('../../app/dashboard/v2/error')],
    ['alerts', '/alerts', () => import('../../app/alerts/error')],
    ['changes', '/changes', () => import('../../app/changes/error')],
    ['timeline', '/timeline', () => import('../../app/timeline/error')],
    // U-1: the segments that had none.
    ['reports', '/reports', () => import('../../app/reports/error')],
    ['reports/[id]', `/reports/${SITE}`, () => import('../../app/reports/[id]/error')],
    ['agency', '/agency', () => import('../../app/agency/error')],
    [
      'agency/clients/[siteId]',
      `/agency/clients/${SITE}`,
      () => import('../../app/agency/clients/[siteId]/error'),
    ],
    ['agency/reports', '/agency/reports', () => import('../../app/agency/reports/error')],
    ['competitors', '/competitors', () => import('../../app/competitors/error')],
    ['seats', '/seats', () => import('../../app/seats/error')],
  ];

describe('the error boundaries on disk', () => {
  it('each signed-in v2 segment U-1 names has one, and each is in the list above', () => {
    const named = BOUNDARIES.map(([segment]) => segment);
    for (const segment of [
      'dashboard/v2',
      'sites',
      'reports',
      'reports/[id]',
      'agency',
      'agency/clients/[siteId]',
      'agency/reports',
      'alerts',
      'changes',
      'competitors',
      'seats',
      '(account)',
    ]) {
      expect(existsSync(join(APP, segment, 'error.tsx')), segment).toBe(true);
      expect(named, segment).toContain(segment);
    }
  });

  it('the error is announced when the boundary replaces the page', async () => {
    const { default: Boundary } = await import('../../app/reports/error');
    nav.path = '/reports';
    const host = await mount(Boundary, { error: new Error('boom'), reset: vi.fn() });
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(SUPPORT_COPY.error.what);
    const retry = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === SUPPORT_COPY.error.retry,
    )!;
    expect(retry.tabIndex).toBe(0);
  });
});

describe('the frame around a page that failed (issue #642)', () => {
  const alertsError = async () => {
    const { default: Boundary } = await import('../../app/alerts/error');
    nav.path = '/alerts';
    return mount(Boundary, { error: new Error('boom'), reset: vi.fn() });
  };
  const menu = (host: HTMLElement) =>
    [...host.querySelectorAll('aside nav a')].map((a) => a.textContent);
  const current = (host: HTMLElement) =>
    host.querySelector('aside [aria-current="page"]')!.textContent;

  it.each([
    ['a 404', async () => new Response('{}', { status: 404 })],
    ['no answer', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])(
    'keeps the menu, with this page marked, when the reader’s frame gives %s',
    async (_n, answer) => {
      shellAnswer.mockImplementation(answer);
      const host = await alertsError();
      expect(shellAnswer).toHaveBeenCalledWith('/api/me/shell');
      expect(menu(host)).toEqual([
        'Sites',
        'Changes',
        'Alerts',
        'Competitors',
        'Reports',
        'Seats',
        'Settings',
      ]);
      expect(current(host)).toBe('Alerts');
      expect(host.querySelector('form[action="/api/auth/logout"]')).not.toBeNull();
      // Nothing is said of an account that was not read.
      expect(host.querySelector('[data-v2-account-block], [aria-label="Theme"]')).toBeNull();
      expect(host.querySelector('h1')!.textContent).toBe(SUPPORT_COPY.error.title);
    },
  );

  it.each([
    ['', 'Today'],
    ['?view=clients', 'Clients'],
  ])(
    'at /agency%s marks %s once the frame of a reader with the Today board answers',
    async (q, label) => {
      vi.stubEnv('V2_AGENCY_TODAY', '1');
      const own = shellPreview('withheld');
      shellAnswer.mockImplementation(async () => Response.json(own));
      const { default: Boundary } = await import('../../app/agency/error');
      nav.path = '/agency';
      window.history.replaceState(null, '', `/agency${q}`);
      const host = await mount(Boundary, { error: new Error('boom'), reset: vi.fn() });
      expect(
        [...host.querySelectorAll('aside nav [aria-current="page"] > span:first-child')].map(
          (e) => e.textContent,
        ),
      ).toEqual([label]);
    },
  );

  it('has the reader’s own menu and a switcher that posts, once their frame answers', async () => {
    const own = switcherPreview('two');
    shellAnswer.mockImplementation(async () => Response.json(own));
    const host = await alertsError();
    expect(menu(host)).toContain('Integrations');
    expect(current(host)).toBe('Alerts');
    const form = host.querySelector<HTMLFormElement>('aside form[action="/api/seats/switch"]')!;
    expect(form.querySelector<HTMLInputElement>('input[name="accountId"]')!.value).toBe(
      own.switcher!.others[0]!.fields.accountId,
    );
    const submit = new Event('submit', { bubbles: true, cancelable: true });
    act(() => void form.dispatchEvent(submit));
    // A preview stops its forms; the error page's go through.
    expect(submit.defaultPrevented).toBe(false);
  });
});

describe.each(BOUNDARIES)('app/%s/error.tsx', (_segment, path, load) => {
  it('reports the error, shows its reference, and links support with the builder’s mailto', async () => {
    const { default: Boundary } = await load();
    sentry.id = EVENT;
    nav.path = path;
    const error = Object.assign(new Error('boom'), { digest: DIGEST });
    const host = await mount(Boundary, { error, reset: vi.fn() });
    expect(captureException).toHaveBeenCalledWith(error);
    expect(host.querySelectorAll('h1')).toHaveLength(1);
    expect(host.querySelector('h1')!.textContent).toBe('This page stopped with an error.');
    expect(host.textContent).toContain(SUPPORT_COPY.error.what);
    expect(host.textContent).toContain(`Reference: ${EVENT}`);
    const link = [...host.querySelectorAll('a')].find(
      (a) => a.textContent === SUPPORT_COPY.error.support,
    )!;
    const expected = supportMailto({
      topic: 'error',
      path,
      ...(path.startsWith('/sites/') ? { siteId: SITE } : {}),
      eventId: EVENT,
      digest: DIGEST,
    });
    expect(link.getAttribute('href')).toBe(expected);
    expect(decodeURIComponent(expected)).toContain(`Reference: ${EVENT}`);
    expect(decodeURIComponent(expected)).toContain(`Server reference: ${DIGEST}`);
  });

  // Next 15's `reset` only clears the boundary's state (next/dist/client/components/
  // error-boundary.js, `this.reset`), so a server component that threw would throw again from the
  // payload the client holds; `router.refresh()` asks the server for the route again first. Both
  // run inside one startTransition: outside it, `reset` is an update of the click's own lane and
  // commits before the refreshed payload does.
  it('retries by refreshing the route from the server, then resetting the boundary, in one transition', async () => {
    const { default: Boundary } = await load();
    sentry.id = EVENT;
    nav.path = path;
    const reset = vi.fn(() => void calls.push('reset'));
    const host = await mount(Boundary, { error: new Error('boom'), reset });
    const retry = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === SUPPORT_COPY.error.retry,
    )!;
    expect(calls).toEqual([]);
    act(() => retry.click());
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['transition:start', 'refresh', 'reset', 'transition:end']);
  });

  it('an id that arrives after the error has changed is not shown for the new one', async () => {
    const { default: Boundary } = await load();
    nav.path = path;
    const answers: ((id: string) => void)[] = [];
    captureException.mockImplementationOnce(
      () => new Promise<string>((r) => answers.push(r)) as unknown as string,
    );
    sentry.id = 'second-event-id';
    const reset = vi.fn();
    const host = await mount(Boundary, { error: new Error('first'), reset });
    await act(async () => root!.render(<Boundary error={new Error('second')} reset={reset} />));
    expect(host.textContent).toContain('Reference: second-event-id');
    await act(async () => answers[0]!('first-event-id'));
    expect(host.textContent).toContain('Reference: second-event-id');
    expect(host.textContent).not.toContain('first-event-id');
  });

  it('shows no reference while Sentry has given none', async () => {
    const { default: Boundary } = await load();
    sentry.id = '';
    nav.path = path;
    const host = await mount(Boundary, { error: new Error('boom'), reset: vi.fn() });
    expect(host.textContent).not.toContain('Reference:');
    // D2's v2-404.html, screen 6.
    expect(host.textContent).toContain(
      'The reference appears here once the report reaches us; the support email works without it.',
    );
  });

  // The card says what the support email carries, from the values the mailto is built from.
  it('lists what the support email will include, and only that', async () => {
    const { default: Boundary } = await load();
    nav.path = path;
    for (const id of [EVENT, '']) {
      sentry.id = id;
      const host = await mount(Boundary, { error: new Error('boom'), reset: vi.fn() });
      const card = host.querySelector('section[aria-labelledby]')!;
      expect(card.querySelector('h2')!.textContent).toBe('What your email to support will include');
      const rows = [...card.querySelectorAll('dt')].map((d) => [
        d.textContent,
        d.nextElementSibling!.textContent,
      ]);
      expect(rows).toEqual([
        ['Page', path],
        ...(path.startsWith('/sites/') ? [['Site', SITE]] : []),
        ...(id ? [['Reference', 'The one above, so we can find the error’s report.']] : []),
        ['Add one line of your own', 'What were you doing when it happened?'],
      ]);
      const mail = decodeURIComponent(
        [...host.querySelectorAll('a')]
          .find((a) => a.textContent === 'Email support')!
          .getAttribute('href')!,
      );
      expect(mail).toContain(`Page: ${path}`);
      expect(mail.includes(`Site: ${SITE}`)).toBe(path.startsWith('/sites/'));
      expect(mail.includes('Reference: ')).toBe(id !== '');
      act(() => root?.unmount());
      root = null;
      document.body.innerHTML = '';
    }
  });
});
