import { test, expect } from './pw';
import { openPreview } from './pages';

/**
 * Issue #647's ten previews, and the Today board with a failed payment, against its screen gate: no
 * sideways page scroll, no sentence under 14px, no line over about 90 characters, and at 390 and 768
 * no control in the page's content under 44 by 44. The rail and the phone bar are the shared shell's, so they are not measured here. A
 * sentence is a text of the page's content that ends in a full stop.
 */
const PATHS = [
  '/v2-preview/screens/agency/today',
  '/v2-preview/screens/agency/today/none',
  '/v2-preview/screens/agency/today/past-due',
  '/v2-preview/screens/settings/integrations/agency',
  '/v2-preview/screens/settings/integrations/agency/form',
  '/v2-preview/screens/reports/proof-list',
  '/v2-preview/screens/reports/proof-list/none',
  '/v2-preview/screens/reports/proof-report',
  '/v2-preview/screens/reports/proof-report/make',
  '/v2-preview/screens/reports/proof-report/made',
  '/v2-preview/screens/reports/proof-report/shared',
];
const WIDTHS = [390, 768, 1024, 1280, 1440, 1920];

for (const path of PATHS)
  test(`${path} holds the screen gate at each width`, async ({ page }) => {
    await openPreview(page, path);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const seen = await page.evaluate(() => {
        const small: string[] = [];
        const long: string[] = [];
        let sentences = 0;
        const walk = document.createTreeWalker(
          document.querySelector('main')!,
          NodeFilter.SHOW_TEXT,
        );
        while (walk.nextNode()) {
          const node = walk.currentNode;
          const text = node.textContent!.trim();
          const range = document.createRange();
          range.selectNodeContents(node);
          const lines = [...range.getClientRects()].map((r) => r.width);
          if (!text.endsWith('.') || !lines.length) continue;
          sentences += 1;
          if (parseFloat(getComputedStyle(node.parentElement!).fontSize) < 14) small.push(text);
          const total = lines.reduce((a, b) => a + b, 0);
          if ((text.length * Math.max(...lines)) / total > 92) long.push(text);
        }
        // A press on a tick box's label ticks it, so the label is what a finger has to find.
        const targets = [...document.querySelectorAll('main :is(a, button, input)')]
          .map((el) => (el.matches('[type="checkbox"]') ? (el.closest('label') ?? el) : el))
          .map((el) => ({ name: el.textContent!.trim(), box: el.getBoundingClientRect() }))
          .filter(({ box }) => box.width > 0 && (box.width < 43.5 || box.height < 43.5))
          .map(({ name }) => name);
        const wider = document.documentElement.scrollWidth - window.innerWidth;
        return { small, long, sentences, targets, wider };
      });
      expect(seen.sentences, `${width}: sentences measured`).toBeGreaterThan(0);
      expect(seen.wider, `${width}: the page scrolls sideways`).toBeLessThanOrEqual(0);
      expect(seen.small, `${width}: sentences under 14px`).toEqual([]);
      expect(seen.long, `${width}: lines over about 90 characters`).toEqual([]);
      if (width <= 768) expect(seen.targets, `${width}: controls under 44px`).toEqual([]);
    }
  });
