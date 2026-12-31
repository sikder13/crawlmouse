/**
 * The watched pages previews (issue #696): an owner's pages, an owner with none, and a seat that may
 * only read. The rows are made up here, in the shape the page's read answers, and go through the
 * page's own view model. No live page reads this file.
 */
import type { WatchedPageRow } from '../../../../lib/v2/account/watched-pages';
import { TIMELINE_LABEL } from '../../../../lib/v2/view/account-actions';
import { watchedPagesView, type WatchedPagesView } from '../../../../lib/v2/view/watched-pages';

export const WATCHED_PAGES_PREVIEWS = {
  '/v2-preview/screens/timeline/watched-pages': 'pages',
  '/v2-preview/screens/timeline/watched-pages/empty': 'empty',
  '/v2-preview/screens/timeline/watched-pages/read-only': 'read-only',
} as const;
export type WatchedPagesPreview =
  (typeof WATCHED_PAGES_PREVIEWS)[keyof typeof WATCHED_PAGES_PREVIEWS];

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HOST = 'example-outfitter.com';
const SITE = { id: id(900), host: HOST, staging: false, addedAt: '2026-12-01T09:00:00.000Z' };
const CHECKED = '2026-12-27T11:04:00.000Z';

const LET_IN = {
  'Claude-SearchBot': 'allowed',
  ClaudeBot: 'allowed',
  GPTBot: 'allowed',
  'OAI-SearchBot': 'allowed',
  PerplexityBot: 'allowed',
} as const;

const row = (n: number, path: string, over: Partial<WatchedPageRow> = {}): WatchedPageRow => ({
  id: id(n),
  url: `https://${HOST}${path}`,
  path,
  label: null,
  last_status: 200,
  last_checked_at: CHECKED,
  last_changed_at: null,
  last_state: { status: 200, crawlers: LET_IN },
  created_at: '2026-12-01T09:00:00.000Z',
  ...over,
});

const PAGES: WatchedPageRow[] = [
  row(1, '/', { label: 'Home' }),
  row(2, '/collections/tents', {
    last_status: 404,
    last_state: { status: 404, crawlers: LET_IN },
    last_changed_at: '2026-12-24T11:04:00.000Z',
  }),
  row(3, '/pricing', {
    label: 'Prices',
    last_state: { status: 200, crawlers: { ...LET_IN, GPTBot: 'blocked' } },
    last_changed_at: CHECKED,
  }),
  row(4, '/products/lantern?colour=storm-green', {
    last_status: null,
    last_checked_at: null,
    last_state: null,
  }),
];

export function watchedPagesPreview(state: WatchedPagesPreview): WatchedPagesView {
  const view = watchedPagesView(
    {
      userId: 'preview',
      email: `you@${HOST}`,
      seat: { role: state === 'read-only' ? 'developer' : 'owner', theme: 'system' },
      account: {
        id: id(950),
        kind: 'personal',
        name: 'Example Outfitter',
        state: 'pro',
        timezone: 'America/New_York',
      },
      tier: 'pro',
      limits: { sites: 5 },
      accounts: [],
    },
    // The page that answers 404 answered 200 before, so its address is not in doubt.
    { sites: [SITE], site: SITE, pages: state === 'empty' ? [] : PAGES, never: new Set() },
    25,
  );
  // The menu as a reader with the switch on has it, whatever the deployment's switch.
  const nav = view.shell.nav.map((n) => (n.current ? { ...n, label: TIMELINE_LABEL } : n));
  return { ...view, shell: { ...view.shell, nav } };
}
