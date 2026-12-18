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
  ['sites', 'detail', 'the site', () => import('../../app/sites/loading')],
  ['sites/[id]', 'detail', 'the site', () => import('../../app/sites/[id]/loading')],
  ['reports', 'list', 'reports', () => import('../../app/reports/loading')],
  ['reports/[id]', 'document', 'the report', () => import('../../app/reports/[id]/loading')],
  ['agency', 'list', 'clients', () => import('../../app/agency/loading')],
  [
    'agency/clients/[siteId]',
    'detail',
    'the client',
    () => import('../../app/agency/clients/[siteId]/loading'),
  ],
  ['agency/reports', 'list', 'client reports', () => import('../../app/agency/reports/loading')],
  ['alerts', 'list', 'alerts', () => import('../../app/alerts/loading')],
  ['changes', 'list', 'changes', () => import('../../app/changes/loading')],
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
    // Nothing on it is a control or a heading that the page would replace.
    expect(host.querySelectorAll('a, button, input, h1, h2')).toHaveLength(0);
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
});

describe('the skeleton’s shapes', () => {
  it('a list draws table rows, a detail two summary cards, settings form fields', async () => {
    const list = mount((await import('../../app/reports/loading')).default);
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
    // The breadcrumb's row stands first, then the header, then the cards, each in the page's class.
    const body = host.querySelector('[role="status"] > [aria-hidden="true"]')!;
    const [crumb, header, ...cards] = [...body.children];
    expect(crumb!.hasAttribute('data-v2-skeleton-crumb')).toBe(true);
    expect(crumb!.classList.contains(proof.crumb!)).toBe(true);
    expect(header!.hasAttribute('data-v2-skeleton-header')).toBe(true);
    expect(header!.classList.contains(proof.head!)).toBe(true);
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) expect(card.classList.contains(proof.card!)).toBe(true);
  });

  it('has no motion and no shadow of its own (rules 2, 10 and 13)', () => {
    const css = readFileSync(CSS, 'utf8');
    expect(css).not.toMatch(/animation|transition|box-shadow|gradient/);
  });
});
