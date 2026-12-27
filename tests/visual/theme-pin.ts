/**
 * The client-page previews are read by a seat whose saved theme is Dark. A page wears this browser's
 * stored theme, else the seat's (ThemeControl), and only then the device's, so their light captures
 * drew the dark page. visual.spec.ts stores the theme under test for these two before they load
 * (`pinTheme` and `expectTheme`, pages.ts).
 */
const THEME_PINNED: readonly string[] = [
  '/v2-preview/screens/agency/client',
  '/v2-preview/screens/agency/client/clean',
];

export const isThemePinned = (path: string) => THEME_PINNED.includes(path);

/** `--v2-bg` of each theme (apps/web/styles/v2/tokens.css). */
export const CANVAS = { light: '#f2f5fa', dark: '#0b1322' } as const;
