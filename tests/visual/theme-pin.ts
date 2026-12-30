/**
 * The client-page, before-and-after and segment error previews, and the dashboard with its rest
 * loading, are read by a seat whose saved theme is Dark. A page wears this browser's stored theme, else the seat's (ThemeControl), and only then
 * the device's, so their light captures drew the dark page. visual.spec.ts stores the theme under
 * test for these before they load (`pinTheme` and `expectTheme`, pages.ts).
 */
const THEME_PINNED: readonly string[] = [
  '/v2-preview/screens/agency/client',
  '/v2-preview/screens/agency/client/clean',
  '/v2-preview/screens/agency/client/before-after',
  '/v2-preview/screens/agency/client/before-after/one-check',
  '/v2-preview/screens/agency/client/before-after/paged',
  '/v2-preview/screens/error/segment',
  '/v2-preview/screens/dashboard/rest-loading',
];

/** `path` may carry a moment's query (`?page=2`), which does not change the page's theme. */
export const isThemePinned = (path: string) => THEME_PINNED.includes(path.split('?')[0]!);

/** `--v2-bg` of each theme (apps/web/styles/v2/tokens.css). */
export const CANVAS = { light: '#f2f5fa', dark: '#0b1322' } as const;
