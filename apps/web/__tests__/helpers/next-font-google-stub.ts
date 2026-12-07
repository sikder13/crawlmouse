/**
 * `next/font/google` under vitest. Next's compiler replaces each font call at build time; the
 * package's own module is empty, so a test that renders a route which loads a font would call
 * undefined. Each loader here returns a font with no class and no variable. vitest.config.ts maps
 * the import here; the build is unaffected.
 */
interface FontStub {
  className: string;
  variable: string;
  style: { fontFamily: string };
}

const font = (): FontStub => ({ className: '', variable: '', style: { fontFamily: '' } });

export const Fraunces = font;
export const Geist = font;
export const Geist_Mono = font;
export const IBM_Plex_Sans = font;
export const IBM_Plex_Sans_Condensed = font;
export const IBM_Plex_Mono = font;
