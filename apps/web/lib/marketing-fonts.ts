import { IBM_Plex_Mono, IBM_Plex_Sans, IBM_Plex_Sans_Condensed } from 'next/font/google';

/**
 * The three families of the approved Home, Pricing and Product design (type 3): Plex Sans Condensed for
 * headings, Plex Sans for text, Plex Mono for figures and labels. Each sets a CSS variable that the
 * screens' stylesheets read as `--display`, `--text` and `--num`. They are also every v2 page's
 * faces: lib/fonts.ts re-exports them for the root layout, which sets the same variables on <html>
 * and so preloads them on every route.
 *
 * Routes apply them (`MarketingFonts`), not the screens: `next/font` is loaded by Next's compiler
 * only, so a screen a test renders must not import it (the root layout's fonts work the same way).
 */
export const plexCondensed = IBM_Plex_Sans_Condensed({
  subsets: ['latin'],
  weight: ['500', '600'],
  variable: '--font-plex-condensed',
  display: 'swap',
});

export const plexSans = IBM_Plex_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-plex-sans',
  display: 'swap',
});

export const plexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-plex-mono',
  display: 'swap',
});

/** The class names that set the three variables. */
export const MARKETING_FONT_VARIABLES = [plexCondensed, plexSans, plexMono]
  .map((f) => f.variable)
  .join(' ');
