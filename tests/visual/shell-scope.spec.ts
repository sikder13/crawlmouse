import { test, expect } from './pw';
import { HEIGHT, openPreview } from './pages';

/**
 * A redesigned page's own styles stay inside its content. Home wraps the shared shell in its palette
 * class (`.m2`); its element rules (`h2 { font-size: 36px }` and the rest) once reached the shell's
 * footer titles on production. Here the shell's header and footer text on each redesigned page must
 * compute as on For agencies, a page with the same shell whose own stylesheet is a CSS module whose
 * classes it applies inside its `main`: size,
 * weight, line height, spacing, margins, padding, case and measure equal, and the face drawn from the
 * same shell token.
 */
const REFERENCE = '/v2-preview/screens/agencies';
const REDESIGNED = ['/v2-preview/screens/home', '/v2-preview/screens/pricing'];

/** The shell: its header and footer and every element in them (`getClientRects` drops hidden ones). */
const SHELL = [
  '[data-v2-shell] > header',
  '[data-v2-shell] > header *',
  '[data-v2-footer]',
  '[data-v2-footer] *',
];
const PROPS = [
  'font-size',
  'font-weight',
  'line-height',
  'letter-spacing',
  'margin-top',
  'margin-bottom',
  'padding-top',
  'padding-bottom',
  'text-transform',
  'max-width',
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
      return selectors.map((s) => ({
        selector: s,
        styles: Array.from(document.querySelectorAll(s))
          .filter((el) => el.getClientRects().length > 0)
          // The header's actions slot holds what the page passes in (Home's own "Start free"), not the shell.
          .filter((el) => !el.closest('[class*="PageShell_actions"]'))
          // Home's footer theme switch (note 092) is drawn on Home only; theme-choice.spec.ts measures it.
          .filter((el) => !el.closest('[data-v2-theme-switch]'))
          .map((el) => {
            const cs = getComputedStyle(el);
            const own = props.map((p) => `${p}: ${cs.getPropertyValue(p)}`).join('; ');
            return `${el.tagName.toLowerCase()} "${el.textContent?.trim().slice(0, 24)}" | face ${face(el)}; ${own}`;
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
        // The slot filter is live: Home's header does carry an actions slot for it to skip.
        await expect(page.locator('[class*="PageShell_actions"]')).toHaveCount(1);
        expect(reference.reduce((n, r) => n + r.styles.length, 0)).toBeGreaterThan(40);
        expect(seen).toEqual(reference);
      });
    }
  });
}
