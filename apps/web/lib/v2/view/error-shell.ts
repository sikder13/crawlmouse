/**
 * The account frame around a page that failed. The error boundary runs in the browser and holds no
 * account, so it draws the menu from the rail's own list until `GET /api/me/shell` answers with the
 * reader's frame, and keeps that menu if the answer never comes: a broken page can still be left.
 */
import {
  ACCOUNT_NAV,
  AGENCY_NAV,
  EVERY_CLIENT_HREF,
  TODAY_PATH,
  action,
  type RailEntry,
} from './account-actions';
import type { NavItemView, ShellView } from './account-shell';

/** Entries some seats are not shown (`railView`): left out until the reader's role is known. */
const BY_ROLE = new Set(['Integrations', 'Plan & billing']);

/** Pages that sit under an entry whose address does not begin theirs, the longest address first. */
const UNDER: readonly [address: string, labels: readonly string[]][] = [
  ['/agency/reports', ['Reports']],
  ['/dashboard', ['Sites', 'Clients']],
  ['/account', ['Settings']],
  ['/agency', ['Clients', 'Sites']],
  ['/sites', ['Sites', 'Clients']],
  // One entry, by either name: /changes leads to the Timeline where the switch is on, and the menu
  // drawn before the reader's own is read has the entry as Changes.
  ['/timeline', ['Timeline', 'Changes']],
  ['/changes', ['Timeline', 'Changes']],
];

const within = (path: string, address: string) =>
  path === address || path.startsWith(`${address}/`);

/**
 * The label of the entry a page is, or sits under; null for a page the rail does not hold. Where
 * Today is a link, the agency's home is Today, and Clients only at its own address.
 */
function entryFor(nav: readonly NavItemView[], path: string, address: string): string | null {
  const today = nav.find((n) => n.label === 'Today' && n.href !== null);
  if (today && path === TODAY_PATH && address !== EVERY_CLIENT_HREF) return today.label;
  const under = UNDER.find(([top]) => within(path, top));
  if (under) return nav.find((n) => under[1].includes(n.label))?.label ?? null;
  const holding = nav
    .filter((n) => n.href !== null && within(path, n.href))
    .sort((a, b) => b.href!.length - a.href!.length);
  return holding[0]?.label ?? null;
}

/**
 * A frame with the entry of the page at `path` marked, and whether the page is that entry itself.
 * `view` is the address's `?view=`, which tells the agency's client list from its Today board.
 */
export function markedFor(
  shell: ShellView,
  path: string,
  view: string | null = null,
): { shell: ShellView; currentIs: 'page' | 'location' } {
  const address = view === null ? path : `${path}?view=${view}`;
  const label = entryFor(shell.nav, path, address);
  const nav = shell.nav.map((n) => ({ ...n, current: n.label === label }));
  return {
    shell: { ...shell, nav },
    currentIs: nav.some((n) => n.current && (n.href === path || n.href === address))
      ? 'page'
      : 'location',
  };
}

/** The frame before the reader's own is read: the menu, and nothing that names an account. */
export function menuOnlyShell(path: string): ShellView {
  const entries: readonly RailEntry[] = within(path, '/agency') ? AGENCY_NAV : ACCOUNT_NAV;
  return {
    nav: entries
      .filter((n) => !BY_ROLE.has(n.label))
      .map((n) => ({
        label: n.label,
        href: n.href,
        group: n.group ?? null,
        count: null,
        current: false,
        urgent: false,
        tag: null,
      })),
    badge: null,
    trial: null,
    plan: null,
    switcher: null,
    me: { account: '', line: '', email: null },
    planLine: null,
    theme: 'system',
    themeAction: action('theme', 'Theme'),
  };
}
