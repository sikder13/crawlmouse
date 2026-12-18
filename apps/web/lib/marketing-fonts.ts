import localFont from 'next/font/local';

/**
 * The three families of the approved Home, Pricing and Product design (type 3): Plex Sans Condensed for
 * headings, Plex Sans for text, Plex Mono for figures and labels. Each sets a CSS variable that the
 * screens' stylesheets read as `--display`, `--text` and `--num`. They are also every v2 page's
 * faces: lib/fonts.ts re-exports them for the root layout, which sets the same variables on <html>
 * and so preloads them on every route.
 *
 * Loaded locally via `next/font/local` so builds and CI never fetch from Google Fonts (S-06). Each
 * call declares the exact unhashed `font-family` name so `--v2-m2-*` root tokens and fallback
 * metrics match Google Fonts identically.
 *
 * Routes apply them (`MarketingFonts`), not the screens: `next/font` is loaded by Next's compiler
 * only, so a screen a test renders must not import it (the root layout's fonts work the same way).
 */
export const plexCondensed = localFont({
  src: [
    { path: './font-files/ibm-plex-sans-condensed-500.woff2', weight: '500', style: 'normal' },
    { path: './font-files/ibm-plex-sans-condensed-600.woff2', weight: '600', style: 'normal' },
  ],
  variable: '--font-plex-condensed',
  display: 'swap',
  declarations: [{ prop: 'font-family', value: "'IBM Plex Sans Condensed'" }],
});

export const plexSans = localFont({
  src: './font-files/ibm-plex-sans.woff2',
  weight: '400 600',
  style: 'normal',
  variable: '--font-plex-sans',
  display: 'swap',
  declarations: [
    { prop: 'font-family', value: "'IBM Plex Sans'" },
    { prop: 'font-stretch', value: '100%' },
  ],
});

export const plexMono = localFont({
  src: [
    { path: './font-files/ibm-plex-mono-400.woff2', weight: '400', style: 'normal' },
    { path: './font-files/ibm-plex-mono-500.woff2', weight: '500', style: 'normal' },
    { path: './font-files/ibm-plex-mono-600.woff2', weight: '600', style: 'normal' },
  ],
  variable: '--font-plex-mono',
  display: 'swap',
  declarations: [{ prop: 'font-family', value: "'IBM Plex Mono'" }],
});

/** The class names that set the three variables. */
export const MARKETING_FONT_VARIABLES = [plexCondensed, plexSans, plexMono]
  .map((f) => f.variable)
  .join(' ');
