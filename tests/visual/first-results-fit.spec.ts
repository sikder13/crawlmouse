import { test, expect } from './pw';
import { SCHEMES, fitViewportToPage, openPreview } from './pages';

/**
 * S-643: the running audit's first results and email request at the screen gate's six widths, light and
 * dark. The page does not scroll sideways, the crawler table is whole in its frame, a phone stacks its
 * rows, the controls are 44px, and the screen has one email form. Each page is kept as `<width>-<scheme>.png`
 * in the run's output folder, for review; none is a baseline.
 */
const SCREEN = '/v2-preview/screens/crawl/first-results';

for (const width of [390, 768, 1024, 1280, 1440, 1920]) {
  for (const colorScheme of SCHEMES) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 900 }, colorScheme });

      test('the first results and the email request fit', async ({ page }, info) => {
        await openPreview(page, SCREEN);
        const card = page.locator('[data-v2-first-results]');
        const request = page.locator('[data-v2-long-audit]');
        await expect(card).toBeVisible();
        await expect(request).toBeVisible();
        await fitViewportToPage(page);
        await page.screenshot({ path: info.outputPath(`${width}-${colorScheme}.png`) });

        const wide = await page.evaluate(() => {
          const root = document.documentElement;
          return root.scrollWidth - root.clientWidth;
        });
        expect(wide, 'the page does not scroll sideways').toBe(0);
        const table = await card
          .locator('table')
          .evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth);
        expect(table, 'the table fits its frame').toBeLessThanOrEqual(0);
        const row = card.locator('tbody tr').first();
        expect(await row.evaluate((r) => getComputedStyle(r).display)).toBe(
          width === 390 ? 'grid' : 'table-row',
        );
        const under = await card
          .locator('tbody tr:last-child > *')
          .evaluateAll((cells) => cells.map((c) => getComputedStyle(c).borderBottomWidth));
        expect(new Set(under), 'no cell of the last row has a line under it').toEqual(
          new Set(['0px']),
        );
        for (const control of [request.locator('input'), request.locator('button')]) {
          expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        await expect(page.locator('input[name="email"]:visible')).toHaveCount(1);
        const box = (await card.boundingBox())!;
        expect(box.width, 'the card keeps to the content column').toBeLessThanOrEqual(1280);
      });
    });
  }
}
