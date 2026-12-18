/**
 * `next/font/local` under vitest. Next's compiler replaces each font call at build time; the
 * package's own module throws outside Next, so a test that renders a route which loads a font would
 * fail. The default loader here returns a font with no class and no variable. vitest.config.ts maps
 * the import here; the build is unaffected.
 */
interface FontStub {
  className: string;
  variable: string;
  style: { fontFamily: string };
}

const localFont = (): FontStub => ({ className: '', variable: '', style: { fontFamily: '' } });

export default localFont;
