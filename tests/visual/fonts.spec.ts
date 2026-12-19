import { test, expect } from './pw';
import { HEIGHT, KEPT_PAGES, PREVIEWS, SCHEMES, openPreview } from './pages';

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

/**
 * Issue #424: the blog, research, post, guides and author pages, drawn natively on v2 (their kept
 * previews, which `kept-preview.test.tsx` holds equal to the served targets). No element in
 * Fraunces, Geist or Geist Mono; every heading in the condensed face and the text in Plex Sans; and,
 * walking every element, no computed weight of 700 or more. These five were on the safety net's
 * known-v1 list (safety-net.spec.ts) and are off it now.
 */
const BLOG_KEPT_SLUGS = ['blog', 'blog-research', 'blog-post', 'guides', 'author'] as const;

for (const p of KEPT_PAGES.filter((x) => (BLOG_KEPT_SLUGS as readonly string[]).includes(x.slug))) {
  for (const colorScheme of SCHEMES) {
    test.describe(`blog fonts ${colorScheme}`, () => {
      test.use({ viewport: { width: 1280, height: HEIGHT[1280] }, colorScheme });

      test(`${p.name}: IBM Plex only, headings condensed, no weight of 700 or more`, async ({
        page,
      }) => {
        await openPreview(page, p.v2);
        const seen = await page.evaluate(async () => {
          await document.fonts.ready;
          const first = (el: Element) =>
            (getComputedStyle(el).fontFamily.split(',')[0] ?? '').replace(/["']/g, '').trim();
          const shell = document.querySelector('[data-v2-shell]')!;
          const content = document.querySelector('[data-v2-blog-content]')!;
          const all = Array.from(shell.querySelectorAll('*')).filter(
            (el) => !el.closest('script, style, noscript, template'),
          );
          return {
            text: first(content),
            headings: [
              ...new Set(
                Array.from(content.querySelectorAll('h1, h2, h3')).map(
                  (h) => `${h.tagName}: ${first(h)}`,
                ),
              ),
            ],
            families: [...new Set(all.map((el) => first(el)))],
            heavy: all
              .filter((el) => Number(getComputedStyle(el).fontWeight) >= 700)
              .map(
                (el) =>
                  `${el.tagName.toLowerCase()}: ${(el.textContent ?? '').trim().slice(0, 40)}`,
              )
              .slice(0, 20),
            loaded: Array.from(document.fonts)
              .filter((f) => f.status === 'loaded')
              .map((f) => f.family.replace(/["']/g, '')),
          };
        });
        expect(seen.text).toBe('IBM Plex Sans');
        expect(seen.headings.length).toBeGreaterThan(0);
        for (const h of seen.headings) expect(h).toMatch(/: IBM Plex Sans Condensed$/);
        expect(seen.families.filter((f) => /fraunces|geist/i.test(f))).toEqual([]);
        expect(seen.loaded.filter((f) => /fraunces|geist/i.test(f))).toEqual([]);
        expect(seen.heavy, 'no element computes to 700 or more').toEqual([]);
      });
    });
  }
}

/**
 * Issue #425: the checker, status, legal, bot and takedown pages, drawn natively on v2 (their kept
 * previews, which `kept-preview.test.tsx` holds equal to the served targets). The same checks as
 * the blog pages above, read from the page's own content (`[data-v2-native]`): no element in
 * Fraunces, Geist or Geist Mono; each heading in the condensed face and the text in Plex Sans; no
 * computed weight of 700 or more. These eight were on the safety net's known-v1 list
 * (safety-net.spec.ts) and are off it now.
 */
const NATIVE_KEPT_SLUGS = [
  'ai-readiness-checker',
  'status',
  'privacy',
  'terms',
  'aup',
  'subprocessors',
  'bot',
  'takedown',
] as const;

for (const p of KEPT_PAGES.filter((x) =>
  (NATIVE_KEPT_SLUGS as readonly string[]).includes(x.slug),
)) {
  for (const colorScheme of SCHEMES) {
    test.describe(`native kept fonts ${colorScheme}`, () => {
      test.use({ viewport: { width: 1280, height: HEIGHT[1280] }, colorScheme });

      test(`${p.name}: IBM Plex only, headings condensed, no weight of 700 or more`, async ({
        page,
      }) => {
        await openPreview(page, p.v2);
        const seen = await page.evaluate(async () => {
          await document.fonts.ready;
          const first = (el: Element) =>
            (getComputedStyle(el).fontFamily.split(',')[0] ?? '').replace(/["']/g, '').trim();
          const shell = document.querySelector('[data-v2-shell]')!;
          const content = document.querySelector('[data-v2-native]')!;
          const all = Array.from(shell.querySelectorAll('*')).filter(
            (el) => !el.closest('script, style, noscript, template'),
          );
          // The text is read from the first paragraph of the page's prose. The long-form pages'
          // date line ("Last updated: … · Version …", `[data-v2-updated]`) is a paragraph too, and
          // comes first, but it is data, set in Plex Mono on purpose (rule 4), so it is read on its
          // own below rather than standing in for the text.
          const body =
            content.querySelector('main p:not([data-v2-updated])') ?? content.querySelector('main');
          const dated = content.querySelector('main [data-v2-updated]');
          return {
            text: body ? first(body) : null,
            dated: dated ? first(dated) : null,
            headings: [
              ...new Set(
                Array.from(content.querySelectorAll('h1, h2, h3')).map(
                  (h) => `${h.tagName}: ${first(h)}`,
                ),
              ),
            ],
            families: [...new Set(all.map((el) => first(el)))],
            heavy: all
              .filter((el) => Number(getComputedStyle(el).fontWeight) >= 700)
              .map(
                (el) =>
                  `${el.tagName.toLowerCase()}: ${(el.textContent ?? '').trim().slice(0, 40)}`,
              )
              .slice(0, 20),
            loaded: Array.from(document.fonts)
              .filter((f) => f.status === 'loaded')
              .map((f) => f.family.replace(/["']/g, '')),
          };
        });
        expect(seen.text).toBe('IBM Plex Sans');
        if (seen.dated !== null) expect(seen.dated, 'the date line is data').toBe('IBM Plex Mono');
        expect(seen.headings.length).toBeGreaterThan(0);
        for (const h of seen.headings) expect(h).toMatch(/: IBM Plex Sans Condensed$/);
        expect(seen.families.filter((f) => /fraunces|geist/i.test(f))).toEqual([]);
        expect(seen.loaded.filter((f) => /fraunces|geist/i.test(f))).toEqual([]);
        expect(seen.heavy, 'no element computes to 700 or more').toEqual([]);
      });
    });
  }
}
