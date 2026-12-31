// @vitest-environment jsdom
/**
 * The signed-in segments' loading states (U-1): each `loading.tsx` draws the one shared v2 skeleton,
 * in the frame its page is drawn in, as a polite live region marked busy and read as "Loading …",
 * with the bars hidden from screen readers and no motion in its stylesheet.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNT_RAIL_ID, SIGN_OUT, SKIP_TO_PAGE } from '../../components/v2/AccountShell';
import { REPORT_BACK } from '../../lib/v2/copy/proof';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const APP = join(__dirname, '..', '..', 'app');
const CSS = join(
  __dirname,
  '..',
  '..',
  'components',
  'v2',
  'screens',
  'support',
  'RouteSkeleton.module.css',
);

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

function mount(Loading: ComponentType) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<Loading />));
  return host;
}

type Load = () => Promise<{ default: ComponentType }>;

/** Segment, the skeleton's shape, what it says is loading, and the module. */
const SEGMENTS: [string, string, string, Load][] = [
  ['dashboard/v2', 'list', 'the dashboard', () => import('../../app/dashboard/v2/loading')],
  ['sites/[id]', 'detail', 'the site', () => import('../../app/sites/[id]/loading')],
  ['reports/(list)', 'list', 'reports', () => import('../../app/reports/(list)/loading')],
  ['reports/[id]', 'document', 'the report', () => import('../../app/reports/[id]/loading')],
  ['agency/(list)', 'list', 'clients', () => import('../../app/agency/(list)/loading')],
  [
    'agency/clients/[siteId]',
    'detail',
    'the client',
    () => import('../../app/agency/clients/[siteId]/loading'),
  ],
  ['agency/reports', 'list', 'client reports', () => import('../../app/agency/reports/loading')],
  ['alerts/(list)', 'list', 'alerts', () => import('../../app/alerts/(list)/loading')],
  ['changes', 'list', 'changes', () => import('../../app/changes/loading')],
  ['timeline', 'list', 'timeline', () => import('../../app/timeline/loading')],
  ['competitors', 'list', 'competitors', () => import('../../app/competitors/loading')],
  ['seats', 'list', 'seats', () => import('../../app/seats/loading')],
  [
    '(account)/settings',
    'settings',
    'settings',
    () => import('../../app/(account)/settings/loading'),
  ],
];

describe.each(SEGMENTS)('app/%s/loading.tsx', (segment, shape, label, load) => {
  it('is on disk', () => {
    expect(existsSync(join(APP, segment, 'loading.tsx'))).toBe(true);
  });

  it('draws the shared skeleton in its page’s shape, announced politely as busy', async () => {
    const { default: Loading } = await load();
    const host = mount(Loading);
    const status = host.querySelector('[role="status"]')!;
    expect(status).not.toBeNull();
    expect(status.getAttribute('data-v2-skeleton')).toBe(shape);
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.getAttribute('aria-busy')).toBe('true');
    expect(status.querySelector('[data-v2-sr-only]')!.textContent).toBe(`Loading ${label}`);
    // The bars are not read; the one sentence above is.
    expect(status.querySelector('[aria-hidden="true"] [data-v2-skeleton-bar]')).not.toBeNull();
    expect(host.querySelector('[data-v2-skeleton-header]')).not.toBeNull();
    // Nothing in the placeholder is a control or a heading that the page would replace.
    expect(status.querySelectorAll('a, button, input, h1, h2')).toHaveLength(0);
    expect(host.querySelectorAll('h1, h2, input')).toHaveLength(0);
  });

  it('stands in the frame its page is drawn in', async () => {
    const { default: Loading } = await load();
    const host = mount(Loading);
    const frame = host.querySelector('[data-v2-shell]')!;
    expect(frame).not.toBeNull();
    // A report's page has no rail; every other page is in the account frame, with the rail.
    expect(frame.hasAttribute('data-v2-account-shell')).toBe(shape !== 'document');
    expect(host.querySelectorAll('aside').length).toBe(shape === 'document' ? 0 : 1);
    expect(host.querySelectorAll('main')).toHaveLength(1);
  });

  it('keeps the real shell’s brand and controls, so the reader can move on while it loads', async () => {
    const { default: Loading } = await load();
    const host = mount(Loading);
    const links = [...host.querySelectorAll('a')].map((a) => [
      a.getAttribute('href'),
      a.getAttribute('aria-label') ?? a.textContent,
    ]);
    if (shape === 'document') {
      // The proof page, as `/reports/<id>` draws it: no Crawlmouse brand, and its way back.
      expect(host.querySelector('[data-v2-shell]')!.hasAttribute('data-v2-proof')).toBe(true);
      expect(host.querySelector('[data-v2-wordmark]')).toBeNull();
      expect(links).toEqual([[REPORT_BACK.href, REPORT_BACK.label]]);
      expect(
        host.querySelector('nav[aria-label="Breadcrumb"] [data-v2-proof-back] a'),
      ).not.toBeNull();
      return;
    }
    // AccountShell's skip link, the rail's brand link, the top bar's repeat of it, and the menu.
    expect(links).toEqual([
      ['#account-main', SKIP_TO_PAGE],
      ['/dashboard', 'Crawlmouse dashboard'],
      ['/dashboard', 'Crawlmouse dashboard'],
      [`#${ACCOUNT_RAIL_ID}`, 'Open the menu'],
    ]);
    const rail = host.querySelector('aside')!;
    expect(rail.id).toBe(ACCOUNT_RAIL_ID);
    expect(rail.getAttribute('aria-hidden')).toBeNull();
    expect(
      rail.querySelector('a[aria-label="Crawlmouse dashboard"] [data-v2-wordmark]'),
    ).not.toBeNull();
    // The rail's links depend on the account, so they are bars, hidden from screen readers.
    expect(rail.querySelector('[aria-hidden="true"] [data-v2-skeleton-rail]')).not.toBeNull();
    expect(
      [...host.querySelectorAll('button')].map((b) => [b.getAttribute('type'), b.textContent]),
    ).toEqual([
      ['submit', 'Feedback'],
      ['submit', SIGN_OUT],
    ]);
    expect(host.querySelector('main')!.id).toBe('account-main');
  });
});

describe('the skeleton’s shapes', () => {
  it('a list draws table rows, a detail two summary cards, settings form fields', async () => {
    const list = mount((await import('../../app/reports/(list)/loading')).default);
    expect(list.querySelectorAll('[data-v2-skeleton-row]').length).toBeGreaterThan(0);
    expect(list.querySelectorAll('[data-v2-skeleton-field]')).toHaveLength(0);
    act(() => root?.unmount());
    const settings = mount((await import('../../app/(account)/settings/loading')).default);
    expect(settings.querySelectorAll('[data-v2-skeleton-field]').length).toBeGreaterThan(0);
    expect(settings.querySelectorAll('[data-v2-skeleton-row]')).toHaveLength(0);
  });

  it('a report draws in the proof page’s own column, breadcrumb, header and cards, so nothing jumps', async () => {
    const proof = (await import('../../components/v2/screens/proof/ProofScreen.module.css'))
      .default as Record<string, string>;
    const host = mount((await import('../../app/reports/[id]/loading')).default);
    // The column: ProofScreen's `.main`, with its 28px and 48px padding and 16px gaps.
    const main = host.querySelector('main')!;
    expect(proof.main).toBeTruthy();
    expect(main.classList.contains(proof.main!)).toBe(true);
    const css = readFileSync(
      join(__dirname, '..', '..', 'components', 'v2', 'screens', 'proof', 'ProofScreen.module.css'),
      'utf8',
    );
    expect(css).toMatch(/\.main \{[^}]*gap: 16px;[^}]*padding-top: 28px;\s*padding-bottom: 48px;/);
    expect(readFileSync(CSS, 'utf8')).toMatch(/\.documentBody \{\s*gap: 16px;/);
    // The breadcrumb's row stands first, then the placeholder: the header, then the cards, each in
    // the page's class.
    const [crumb, status] = [...main.children];
    expect(crumb!.hasAttribute('data-v2-skeleton-crumb')).toBe(true);
    expect(crumb!.classList.contains(proof.crumb!)).toBe(true);
    expect(status!.getAttribute('role')).toBe('status');
    const body = status!.querySelector(':scope > [aria-hidden="true"]')!;
    const [header, ...cards] = [...body.children];
    expect(header!.hasAttribute('data-v2-skeleton-header')).toBe(true);
    expect(header!.classList.contains(proof.head!)).toBe(true);
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) expect(card.classList.contains(proof.card!)).toBe(true);
  });

  it('keeps the phone top bar on one row: brand, a flexible title, then the menu', async () => {
    const skeleton = (await import('../../components/v2/screens/support/RouteSkeleton.module.css'))
      .default as Record<string, string>;
    const frame = (await import('../../components/v2/AccountShell.module.css')).default as Record<
      string,
      string
    >;
    const shapes = [
      ['list', () => import('../../app/reports/(list)/loading')],
      ['detail', () => import('../../app/sites/[id]/loading')],
      ['settings', () => import('../../app/(account)/settings/loading')],
    ] as const;
    for (const [shape, load] of shapes) {
      const host = mount((await load()).default);
      expect(host.querySelector('[data-v2-skeleton]')!.getAttribute('data-v2-skeleton')).toBe(
        shape,
      );
      const bar = host.querySelector('[data-v2-top-bar]')!;
      const [brand, title, menu] = [...bar.children];
      expect(brand!.classList.contains(frame.barBrand!)).toBe(true);
      expect(title!.classList.contains(skeleton.barTitle!)).toBe(true);
      expect(menu).toBeTruthy();
      act(() => root?.unmount());
      root = null;
    }
    // At 760px and below the title shares the room left by the brand and the menu, as AccountShell's
    // `.title` does there, instead of a fixed basis that wraps the menu onto a second row at 390px.
    const css = readFileSync(CSS, 'utf8');
    const phone = css.slice(css.indexOf('@media (max-width: 760px)'));
    expect(phone).toMatch(/\.barTitle \{\s*flex: 1 1 0;\s*min-width: 0;\s*\}/);
    const frameCss = readFileSync(
      join(__dirname, '..', '..', 'components', 'v2', 'AccountShell.module.css'),
      'utf8',
    );
    const framePhone = frameCss.slice(frameCss.indexOf('@media (max-width: 760px)'));
    expect(framePhone).toMatch(/\.title \{\s*flex: 1 1 0;/);
  });

  it('insets its rows as the dashboard’s table rows are inset, so nothing moves sideways', () => {
    const v2 = join(__dirname, '..', '..', 'components', 'v2');
    const PHONE = '@media (max-width: 760px)';
    /** A stylesheet's rules outside its phone block, and the ones from it on. */
    const parts = (file: string) => {
      const css = readFileSync(file, 'utf8');
      const at = css.indexOf(PHONE);
      expect(at, `${file} has a phone block`).toBeGreaterThan(0);
      return { wide: css.slice(0, at), phone: css.slice(at) };
    };
    /** The left and right padding of the rule whose selector ends in `selector`. */
    const inset = (css: string, selector: string) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const found = new RegExp(`${escaped} \\{[^}]*?padding: \\S+ (\\S+);`).exec(css);
      expect(found, `${selector} sets a padding`).not.toBeNull();
      return found![1];
    };
    const skeleton = parts(CSS);
    const account = parts(join(v2, 'AccountShell.module.css'));
    const dashboard = parts(join(v2, 'screens', 'dashboard', 'DashboardScreen.module.css'));

    // The cells hold the inset on a wide screen; on a phone each row is a block that holds it.
    expect(inset(skeleton.wide, '.card .row')).toBe(inset(account.wide, '.main table th'));
    for (const table of ['.changedTable', '.sitesTable'])
      expect(inset(skeleton.phone, '.card .row')).toBe(
        inset(dashboard.phone, `${table} table tbody tr`),
      );
    // tests/visual/loading-error-controls.spec.ts measures both in a browser.
  });

  it('has no motion and no shadow of its own (rules 2, 10 and 13)', () => {
    const css = readFileSync(CSS, 'utf8');
    expect(css).not.toMatch(/animation|transition|box-shadow|gradient/);
  });
});
