import { test, expect } from './pw';
import { openPreview } from './pages';

/**
 * The fix page on a phone (note 157; Q2, production: 36 of 59 fix pages scrolled sideways at 390,
 * by 4 to 92 px). The cause was an engine-written lede line naming a page address with no place to
 * break. Each fix preview's first lede line is given a 120-character address as code, the way
 * `CodeSpans` draws one, and the page must still be no wider than the window. The locked preview
 * is left out: it shows no lede line to hold one.
 */
const FIX_PAGES = [
  '/v2-preview/screens/fix',
  '/v2-preview/screens/fix/challenged',
  '/v2-preview/screens/fix/first',
  '/v2-preview/screens/fix/resolved',
  '/v2-preview/screens/fix/third',
];

const LONG = `https://built-site.test/${'collections/camping-tents-and-shelters/'.repeat(3)}`.slice(
  0,
  120,
);

test.describe('Final-Fix at 390', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const path of FIX_PAGES) {
    test(`${path}: a 120-character address in the lede does not widen the page`, async ({
      page,
    }) => {
      expect(LONG).toHaveLength(120);
      await openPreview(page, path);
      const ledes = await page.evaluate((url) => {
        // The lede lines are the verdict card's paragraphs after its heading row.
        const card = document.querySelector('h1')?.closest('section');
        const lines = card ? [...card.querySelectorAll(':scope > p')] : [];
        const first = lines[0];
        if (first) {
          const code = document.createElement('code');
          code.className = first.querySelector('code')?.className ?? '';
          code.textContent = url;
          first.append(' Failing pages: ', code, '.');
        }
        return lines.length;
      }, LONG);
      expect(ledes, `${path} has a lede line to test`).toBeGreaterThan(0);
      const widths = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(widths.scroll, `${path} (${ledes} lede lines)`).toBe(widths.client);
    });
  }
});
