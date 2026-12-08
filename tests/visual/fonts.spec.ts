import { test, expect } from './pw';
import { HEIGHT, PREVIEWS, SCHEMES, openPreview } from './pages';

/**
 * The redesigned public pages (palette 1, `--v2-m2-*`) set their type in IBM Plex: the condensed
 * face for headings, Plex Sans for text, Plex Mono for figures. A family token that resolves to
 * nothing falls back to the site's default face without any error, which is how Home's headings
 * shipped in the wrong face once (note 060). This checks the faces the browser actually loaded and
 * the family each part of the page computes, in both themes.
 *
 * A page is checked when it carries its redesign's marker; a page whose redesign has not landed on
 * this branch has no marker and is skipped, with the reason in the report.
 */
const REDESIGNED = '[data-v2-home], [data-v2-pricing], [data-v2-product]';
const FONT_PAGES = [
  '/v2-preview/screens/home',
  '/v2-preview/screens/pricing',
  '/v2-preview/screens/pricing/signed-in',
  '/v2-preview/screens/product?s=thin',
];
const FACES = ['IBM Plex Sans Condensed', 'IBM Plex Sans', 'IBM Plex Mono'];

for (const p of PREVIEWS.filter((x) => FONT_PAGES.includes(x.path))) {
  for (const colorScheme of SCHEMES) {
    test.describe(`marketing fonts ${colorScheme}`, () => {
      test.use({ viewport: { width: 1280, height: HEIGHT[1280] }, colorScheme });

      test(`${p.name}: headings, text and figures are set in IBM Plex, and each face loaded`, async ({
        page,
      }) => {
        await openPreview(page, p.path);
        test.skip(
          (await page.locator(REDESIGNED).count()) === 0,
          'this page is not the redesigned one on this branch',
        );
        const seen = await page.evaluate(async (selector) => {
          await document.fonts.ready;
          const first = (el: Element | null) =>
            el
              ? (getComputedStyle(el).fontFamily.split(',')[0] ?? '').replace(/["']/g, '').trim()
              : null;
          const root = document.querySelector(selector);
          const families = Array.from(root?.querySelectorAll('*') ?? []).map((el) => first(el));
          return {
            h1: first(root?.querySelector('h1') ?? null),
            text: first(root),
            mono: families.includes('IBM Plex Mono'),
            loaded: Array.from(document.fonts)
              .filter((f) => f.status === 'loaded')
              .map((f) => f.family.replace(/["']/g, '')),
          };
        }, REDESIGNED);
        expect(seen.h1).toBe('IBM Plex Sans Condensed');
        expect(seen.text).toBe('IBM Plex Sans');
        expect(seen.mono, 'some figure is set in IBM Plex Mono').toBe(true);
        for (const face of FACES) expect(seen.loaded, `${face} loaded`).toContain(face);
      });
    });
  }
}

/**
 * Every other v2 page sets the same one face (note 121): its headings in the condensed face, its text
 * in Plex Sans, and no element in Fraunces or Geist, the faces the v1 site still uses. These pages
 * read the base tokens (`--v2-font-*`), which the root layout's next/font variables fill.
 */
const V2_PAGES = [
  '/v2-preview/page-shell',
  '/v2-preview/account-shell',
  '/v2-preview/screens/result',
];
const V1_FACES = ['Fraunces', 'Geist', 'Geist Mono'];

for (const p of PREVIEWS.filter((x) => V2_PAGES.includes(x.path))) {
  for (const colorScheme of SCHEMES) {
    test.describe(`v2 fonts ${colorScheme}`, () => {
      test.use({ viewport: { width: 1280, height: HEIGHT[1280] }, colorScheme });

      test(`${p.name}: one face, IBM Plex, and nothing in Fraunces or Geist`, async ({ page }) => {
        await openPreview(page, p.path);
        const seen = await page.evaluate(async () => {
          await document.fonts.ready;
          const first = (el: Element | null) =>
            el
              ? (getComputedStyle(el).fontFamily.split(',')[0] ?? '').replace(/["']/g, '').trim()
              : null;
          const shell = document.querySelector('[data-v2-shell]') ?? document.body;
          return {
            h1: first(document.querySelector('h1')),
            text: first(shell),
            families: [...new Set(Array.from(shell.querySelectorAll('*')).map((el) => first(el)))],
            loaded: Array.from(document.fonts)
              .filter((f) => f.status === 'loaded')
              .map((f) => f.family.replace(/["']/g, '')),
          };
        });
        expect(seen.h1).toBe('IBM Plex Sans Condensed');
        expect(seen.text).toBe('IBM Plex Sans');
        expect(seen.families.filter((f) => f !== null && V1_FACES.includes(f))).toEqual([]);
        for (const face of ['IBM Plex Sans Condensed', 'IBM Plex Sans']) {
          expect(seen.loaded, `${face} loaded`).toContain(face);
        }
      });
    });
  }
}
