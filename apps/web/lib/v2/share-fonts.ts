/**
 * IBM Plex for the generated share cards (rule 4): satori draws only the faces it is handed, so each
 * card passes these to `ImageResponse`. Sans Condensed SemiBold sets the headings, Sans Regular the
 * text, and Mono Regular the numbers.
 *
 * The files are the client-report PDF's (`lib/v2/reports/fonts/`, IBM's own TrueType files; that
 * folder's README says where they come from). satori reads TrueType, OpenType and WOFF, not WOFF2, so
 * the WOFF2 files the pages load cannot be used here. They are read from disk through
 * `process.cwd()` (the app's directory), once per process; `next.config.mjs` names them in
 * `outputFileTracingIncludes` for the card routes.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

/** Where the font files are, from the app's directory. */
export const SHARE_FONT_DIR = path.join('lib', 'v2', 'reports', 'fonts');

/** The family each kind of text is set in, as `fontFamily` names it. */
export const SHARE_FAMILY = {
  heading: 'IBM Plex Sans Condensed',
  text: 'IBM Plex Sans',
  data: 'IBM Plex Mono',
} as const;

/** The face each family is drawn with. */
export const SHARE_FONT_FILES = [
  { name: SHARE_FAMILY.heading, file: 'IBMPlexSansCondensed-SemiBold.ttf', weight: 600 },
  { name: SHARE_FAMILY.text, file: 'IBMPlexSans-Regular.ttf', weight: 400 },
  { name: SHARE_FAMILY.data, file: 'IBMPlexMono-Regular.ttf', weight: 400 },
] as const;

export interface ShareFont {
  name: string;
  data: ArrayBuffer;
  weight: 400 | 600;
  style: 'normal';
}

let loaded: ShareFont[] | null = null;

/** The three faces, as `ImageResponse`'s `fonts` option takes them. */
export function shareFonts(): ShareFont[] {
  loaded ??= SHARE_FONT_FILES.map(({ name, file, weight }) => {
    const bytes = readFileSync(path.join(process.cwd(), SHARE_FONT_DIR, file));
    const data = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(data).set(bytes);
    return { name, data, weight, style: 'normal' as const };
  });
  return loaded;
}
