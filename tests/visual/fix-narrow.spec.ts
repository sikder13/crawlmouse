import { test, expect } from './pw';
import { openPreview } from './pages';

/**
 * The fix page on a phone (note 157; Q2, production: 36 of 59 fix pages scrolled sideways at 390,
 * by 4 to 92 px). The cause was an engine-written lede line naming a page address with no place to
 * break. Each fix preview's first lede line is given a 120-character address as code, the way
 * `CodeSpans` draws one, and the page must still be no wider than the window. The locked preview
 * is left out: it shows no lede line to hold one.
 *
 * The address has no hyphen, space or other place a browser breaks a line (Q2, gate/345.md: the
 * first version's hyphens let it wrap with no wrap rule at all, so the spec passed on production,
 * which has the bug). Each run proves that again before it asserts anything: with the wrap turned
 * off on the injected line, the page must be wider than the window; with the page's own CSS, it
 * must not be.
 */
const FIX_PAGES = [
  '/v2-preview/screens/fix',
  '/v2-preview/screens/fix/challenged',
  '/v2-preview/screens/fix/first',
  '/v2-preview/screens/fix/resolved',
  '/v2-preview/screens/fix/third',
];

const LONG =
  `https://healthy.lab.crawlmouse.com/${'wateringbottomplanterscollection'.repeat(4)}`.slice(
    0,
    120,
  );

test.describe('Final-Fix at 390', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the injected address has no place to break', () => {
    expect(LONG).toHaveLength(120);
    expect(LONG).not.toMatch(/[-\s\u00ad\u200b?&=_~]/);
  });

  for (const path of FIX_PAGES) {
    test(`${path}: a 120-character address in the lede does not widen the page`, async ({
      page,
    }) => {
      await openPreview(page, path);
      const m = await page.evaluate((url) => {
        const width = () => ({
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
        });
        // The lede lines are the verdict card's paragraphs after its heading row.
        const card = document.querySelector('h1')?.closest('section');
        const lines = card ? [...card.querySelectorAll<HTMLElement>(':scope > p')] : [];
        const first = lines[0];
        if (!first) return { ledes: 0, unwrapped: width(), wrapped: width() };
        const code = document.createElement('code');
        code.className = first.querySelector('code')?.className ?? '';
        code.textContent = url;
        first.append(' Failing pages: ', code, '.');
        // The control: the same line with the wrap rule turned off must widen the page.
        for (const el of [first, code]) {
          el.style.setProperty('overflow-wrap', 'normal', 'important');
          el.style.setProperty('word-break', 'normal', 'important');
          el.style.setProperty('min-width', 'auto', 'important');
        }
        const unwrapped = width();
        for (const el of [first, code]) el.removeAttribute('style');
        return { ledes: lines.length, unwrapped, wrapped: width() };
      }, LONG);
      expect(m.ledes, `${path} has a lede line to test`).toBeGreaterThan(0);
      expect(
        m.unwrapped.scroll,
        `${path}: without the wrap rule the address must widen the page, or this test proves nothing`,
      ).toBeGreaterThan(m.unwrapped.client);
      expect(m.wrapped.scroll, `${path} (${m.ledes} lede lines)`).toBe(m.wrapped.client);
    });
  }
});
