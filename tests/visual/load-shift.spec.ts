import { test, expect, type Page } from './pw';

/**
 * Q2's load shift (gate 324): Home 0.08 at 1100px and Product 0.0455, the same on production. The
 * causes were boxes the page's scripts size after the first paint:
 *
 * - Home's example window, drawn about 50px tall until HomeMotion's size() set its height;
 * - Product's thread svg, drawn at the browser's default 300x150 until ProductMotion sized it.
 *
 * Each is read twice: with the app's script chunks refused (what the first paint draws) and after
 * the scripts have run. The two must give the same box, to the pixel the script rounds to.
 */
const BLOCK = '**/_next/static/chunks/**';

async function box(page: Page, path: string, selector: string, scripts: boolean) {
  if (!scripts) await page.route(BLOCK, (r) => r.abort());
  const res = await page.goto(path, { waitUntil: 'load' });
  expect(res?.status(), path).toBe(200);
  // size() writes the height it sets on the element itself.
  if (scripts) await page.locator(`${selector}[style*="height"]`).first().waitFor();
  const r = await page.locator(selector).first().boundingBox();
  if (!scripts) await page.unroute(BLOCK);
  return r && { x: r.x, y: r.y, width: r.width, height: r.height };
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1;

for (const [width, height] of [
  [1100, 900],
  [1280, 720],
  [1440, 900],
  [390, 844],
] as const) {
  test(`Home at ${width}x${height}: the example window has its final box before the scripts run`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const sel = '[class*="Home_win2__"]';
    const first = (await box(page, '/v2-preview/screens/home', sel, false))!;
    const after = (await box(page, '/v2-preview/screens/home', sel, true))!;
    for (const k of ['x', 'y', 'width', 'height'] as const)
      expect(near(first[k], after[k]), `${k}: ${first[k]} before, ${after[k]} after`).toBe(true);
  });
}

test('Product: the thread takes no box before ProductMotion draws it', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.route(BLOCK, (r) => r.abort());
  await page.goto('/product', { waitUntil: 'load' });
  const r = await page.locator('svg[data-thread]').boundingBox();
  expect(r && [r.width, r.height]).toEqual([0, 0]);
});
