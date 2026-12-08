import {
  Fraunces,
  Geist,
  Geist_Mono,
  IBM_Plex_Mono,
  IBM_Plex_Sans,
  IBM_Plex_Sans_Condensed,
} from 'next/font/google';

export const fraunces = Fraunces({
  subsets: ['latin'],
  variable: '--font-fraunces',
  display: 'swap',
  axes: ['SOFT', 'WONK', 'opsz'],
});

export const geist = Geist({
  subsets: ['latin'],
  variable: '--font-geist',
  display: 'swap',
});

export const geistMono = Geist_Mono({
  subsets: ['latin'],
  variable: '--font-geist-mono',
  display: 'swap',
});

/*
 * The v2 pages' one face (note 121): IBM Plex, condensed for headings, Sans for text, Mono for
 * figures. The root layout sets these variables on <html>, so the v2 tokens (styles/v2/tokens.css)
 * resolve them at :root on every page. `preload: false` keeps them off the v1 pages, which never
 * use them: a face that no element uses is not downloaded, so a v1 page pays only for the
 * @font-face rules. Home, Pricing and Product still preload the same families through
 * lib/marketing-fonts.ts, as before.
 */
export const plexDisplay = IBM_Plex_Sans_Condensed({
  subsets: ['latin'],
  weight: ['500', '600'],
  variable: '--font-v2-display',
  display: 'swap',
  preload: false,
});

export const plexText = IBM_Plex_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-v2-text',
  display: 'swap',
  preload: false,
});

export const plexNum = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-v2-num',
  display: 'swap',
  preload: false,
});
