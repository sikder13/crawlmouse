import { test, expect } from './pw';
import { HEIGHT, openPreview } from './pages';

/**
 * A redesigned page's last section meets the shared footer in the page's own background. The footer
 * keeps a 96px top margin (SiteFooter.module.css `.footer`). Home wraps the whole shell in its
 * palette class, so that margin is drawn in the page's colour; Product puts its palette on `<main>`
 * only, and the margin once showed as a 96px band of the shell's colour between the page's last
 * section and the footer line, plain to see in dark.
 *
 * Read in the browser: the colour actually painted at points inside that margin (the first
 * non-transparent background up the tree from `elementFromPoint`) must equal the colour painted
 * behind the page's `<main>`.
 */
const PAGES = ['/v2-preview/screens/home', '/v2-preview/screens/product'];
const SCHEMES = ['light', 'dark'] as const;

for (const width of [1280, 390] as const) {
  for (const colorScheme of SCHEMES) {
    test.describe(`the page meets the footer at ${width}px, ${colorScheme}`, () => {
      test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme });

      for (const path of PAGES) {
        test(`${path}: no band of another colour above the footer`, async ({ page }) => {
          await openPreview(page, path);
          const read = await page.evaluate(() => {
            // No element at a point (off screen) reads as 'none', never as some fallback colour.
            const painted = (el: Element | null): string => {
              if (!el) return 'none';
              for (let e: Element | null = el; e; e = e.parentElement) {
                const bg = getComputedStyle(e).backgroundColor;
                if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg;
              }
              return getComputedStyle(document.documentElement).backgroundColor;
            };
            const footer = document.querySelector('[data-v2-footer]');
            const main = document.querySelector('main');
            if (!footer || !main) return null;
            const margin = parseFloat(getComputedStyle(footer).marginTop);
            // The footer line to mid-screen: at 390 the footer is taller than the viewport, and
            // centring the whole footer would put its top line, and the points above it, off screen.
            window.scrollBy(0, footer.getBoundingClientRect().top - innerHeight / 2);
            const top = footer.getBoundingClientRect().top;
            const points: { at: string; colour: string }[] = [];
            for (const dy of [2, margin / 2, margin - 2]) {
              for (const x of [8, Math.round(innerWidth / 2)]) {
                points.push({
                  at: `${x},-${dy}`,
                  colour: painted(document.elementFromPoint(x, top - dy)),
                });
              }
            }
            return { margin, page: painted(main), points };
          });
          expect(read, `${path}: has a <main> and the shared footer`).not.toBeNull();
          // The margin is what this checks; if it ever goes, the check would pass by reading nothing.
          expect(read!.margin, `${path}: the footer keeps its top margin`).toBeGreaterThan(8);
          for (const p of read!.points) {
            expect(p.colour, `${path}: painted ${p.at}px above the footer line`).toBe(read!.page);
          }
        });
      }
    });
  }
}
