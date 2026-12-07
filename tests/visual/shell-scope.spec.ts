import { test, expect } from './pw';
import { HEIGHT, openPreview } from './pages';

/**
 * A redesigned page's own styles stay inside its content. Home wraps the shared shell in its palette
 * class (`.m2`); its element rules (`h2 { font-size: 36px }` and the rest) once reached the shell's
 * footer titles on production. Here the shell's header and footer text on each redesigned page must
 * compute as on For agencies, a page with the same shell and none of a redesign's styles: size,
 * weight, line height, spacing, margins and measure (in `ch`) equal, and the face drawn from the same
 * shell token.
 */
const REFERENCE = '/v2-preview/screens/agencies';
const REDESIGNED = ['/v2-preview/screens/home'];

/** The shell's text: header brand and nav links, footer titles, lists, brand lines. */
const SHELL = [
  '[data-v2-shell] > header a[aria-label="Crawlmouse home"]',
  '[data-v2-shell] > header nav[aria-label="Primary"] a',
  '[data-v2-footer] h2',
  '[data-v2-footer] nav a',
  '[data-v2-footer-brand] p',
];
const PROPS = [
  'font-size',
  'font-weight',
  'line-height',
  'letter-spacing',
  'margin-top',
  'margin-bottom',
] as const;

/**
 * The face is the one property a redesign may change, and only through the shell's own tokens: the
 * approved Home carries its palette into the header and footer by setting `--v2-font-body` and
 * `--v2-font-display` (Home.module.css, "The shared header and footer on this page"). So the face is
 * recorded as WHICH token the element's computed font-family equals, read on the page itself; a rule
 * that set a face directly would show as `literal:` and fail against the reference.
 */
const TOKENS = ['--v2-font-body', '--v2-font-display', '--v2-font-mono'];

async function shellStyles(page: import('./pw').Page) {
  return page.evaluate(
    ({ selectors, props, tokens }) => {
      const face = (el: Element) => {
        const family = getComputedStyle(el).fontFamily;
        for (const t of tokens) {
          const probe = document.createElement('span');
          probe.style.fontFamily = `var(${t})`;
          el.appendChild(probe);
          const value = getComputedStyle(probe).fontFamily;
          probe.remove();
          if (value === family) return `token: ${t}`;
        }
        return `literal: ${family}`;
      };
      // The shell sets its measure in `ch` (SiteFooter.module.css `max-width: 34ch`), and a `ch` is as
      // wide as the face's zero, so the same rule computes to different pixels in another face. Read
      // it back in the element's own `ch`: equal there means the same rule.
      const measure = (el: Element) => {
        const mw = getComputedStyle(el).maxWidth;
        if (!mw.endsWith('px')) return mw;
        const probe = document.createElement('span');
        probe.style.cssText = 'position:absolute;visibility:hidden;width:1ch;font:inherit';
        el.appendChild(probe);
        const ch = probe.getBoundingClientRect().width;
        probe.remove();
        return `${(parseFloat(mw) / ch).toFixed(1)}ch`;
      };
      return selectors.map((s) => ({
        selector: s,
        styles: Array.from(document.querySelectorAll(s)).map((el) => {
          const cs = getComputedStyle(el);
          const own = props.map((p) => `${p}: ${cs.getPropertyValue(p)}`).join('; ');
          return `${el.textContent?.trim().slice(0, 24)} | face ${face(el)}; ${own}; max-width: ${measure(el)}`;
        }),
      }));
    },
    { selectors: SHELL, props: [...PROPS], tokens: TOKENS },
  );
}

for (const width of [1280, 390] as const) {
  test.describe(`the shell at ${width}px`, () => {
    test.use({ viewport: { width, height: HEIGHT[width] } });

    for (const path of REDESIGNED) {
      test(`${path}: header and footer text compute as on a page without a redesign's styles`, async ({
        page,
      }) => {
        await openPreview(page, REFERENCE);
        const reference = await shellStyles(page);
        await openPreview(page, path);
        const seen = await shellStyles(page);
        for (const r of reference) expect(r.styles.length, r.selector).toBeGreaterThan(0);
        expect(seen).toEqual(reference);
      });
    }
  });
}
