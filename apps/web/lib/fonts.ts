import localFont from 'next/font/local';

export const fraunces = localFont({
  src: './font-files/fraunces-variable.woff2',
  weight: '100 900',
  style: 'normal',
  variable: '--font-fraunces',
  display: 'swap',
  adjustFontFallback: 'Times New Roman',
  declarations: [{ prop: 'font-family', value: "'Fraunces'" }],
});

export const geist = localFont({
  src: './font-files/geist-variable.woff2',
  weight: '100 900',
  style: 'normal',
  variable: '--font-geist',
  display: 'swap',
  declarations: [{ prop: 'font-family', value: "'Geist'" }],
});

export const geistMono = localFont({
  src: './font-files/geist-mono-variable.woff2',
  weight: '100 900',
  style: 'normal',
  variable: '--font-geist-mono',
  display: 'swap',
  declarations: [{ prop: 'font-family', value: "'Geist Mono'" }],
});

/*
 * The v2 pages' one face (note 121): IBM Plex, condensed for headings, Sans for text, Mono for
 * figures. They are the three calls Home, Pricing and Product already load (lib/marketing-fonts.ts),
 * so a browser fetches one set of Plex files whichever page it opens. The root layout sets their
 * variables on <html>, so the v2 tokens (styles/v2/tokens.css) resolve them at :root, and Next
 * preloads them on every page: a v2 page that fetched its faces late swapped them in after the
 * first paint and moved its text (a load shift of 0.072 in tests/visual/motion.spec.ts, against a
 * budget of 0.002). A v1 page preloads them too, until its own cutover.
 */
export {
  plexCondensed as plexDisplay,
  plexSans as plexText,
  plexMono as plexNum,
} from './marketing-fonts';
