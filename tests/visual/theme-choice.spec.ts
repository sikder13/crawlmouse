import { test, expect, type Page } from './pw';
import { HEIGHT, openPreview } from './pages';

/**
 * Note 092: Home's footer switch is the one public theme control, and the choice it stores
 * (`crawlmouse-theme`) is what the other pages open in, with no frame in the device's theme first.
 *
 * "No frame first" is checked by opening each page with the app's script chunks refused: React never
 * runs there, so a `data-theme` on <html> can only have come from the inline script in <head>, which
 * runs before the first paint. Home is its preview route and Pricing, Help and sign-in theirs (the
 * harness serves "/", "/pricing" and "/login" as v1 without the public flags); /product is the real
 * route.
 */
const HOME = '/v2-preview/screens/home';
const OTHERS = [
  '/v2-preview/screens/pricing',
  '/product',
  '/v2-preview/screens/help',
  '/v2-preview/screens/signup',
];
const SWITCH = '[data-v2-theme-switch]';

/** Opens a page with its script chunks refused, and reads what the inline script left. */
async function openWithoutBundles(page: Page, path: string) {
  await page.route('**/_next/static/chunks/**', (r) => r.abort());
  const res = await page.goto(path, { waitUntil: 'domcontentloaded' });
  expect(res?.status(), path).toBe(200);
  const read = await page.evaluate(() => ({
    theme: document.documentElement.getAttribute('data-theme'),
    bg: getComputedStyle(document.documentElement).getPropertyValue('--v2-m2-bg').trim(),
  }));
  await page.unroute('**/_next/static/chunks/**');
  return read;
}

async function choose(page: Page, label: 'System' | 'Light' | 'Dark') {
  await openPreview(page, HOME);
  const group = page.locator(`footer ${SWITCH}`);
  await group.scrollIntoViewIfNeeded();
  await group.getByRole('button', { name: label, exact: true }).click();
  await expect(group.getByRole('button', { name: label, exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
}

test.describe('the stored theme reaches each page below before it paints', () => {
  test.use({ viewport: { width: 1280, height: HEIGHT[1280] } });

  test('Dark chosen on Home, on a light device, opens each page dark, with no switch of its own', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await choose(page, 'Dark');
    expect(await page.evaluate(() => localStorage.getItem('crawlmouse-theme'))).toBe('dark');
    const darkBg = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--v2-m2-bg').trim(),
    );
    for (const path of OTHERS) {
      const read = await openWithoutBundles(page, path);
      expect(read.theme, path).toBe('dark');
      expect(read.bg, `${path}: the dark tokens apply`).toBe(darkBg);
      await page.goto(path, { waitUntil: 'load' });
      await expect(page.locator(SWITCH), `${path} draws no switch`).toHaveCount(0);
    }
  });

  test('Light chosen on a dark device opens each page light', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await choose(page, 'Light');
    for (const path of OTHERS)
      expect((await openWithoutBundles(page, path)).theme, path).toBe('light');
  });

  test('System hands the choice back to the device', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await choose(page, 'Light');
    await choose(page, 'System');
    expect(await page.evaluate(() => localStorage.getItem('crawlmouse-theme'))).toBe('system');
    for (const path of OTHERS)
      expect((await openWithoutBundles(page, path)).theme, path).toBeNull();
  });
});

for (const [width, size] of [
  [1280, { width: 30, height: 28 }],
  [390, { width: 44, height: 44 }],
] as const) {
  test.describe(`Home's footer switch at ${width}px`, () => {
    test.use({ viewport: { width, height: HEIGHT[width] } });

    test(`is three named buttons of ${size.width}x${size.height}, System pressed at first`, async ({
      page,
    }) => {
      await openPreview(page, HOME);
      const buttons = page.locator(`footer ${SWITCH} button`);
      await expect(buttons).toHaveCount(3);
      expect(await buttons.evaluateAll((b) => b.map((x) => x.getAttribute('aria-label')))).toEqual([
        'System',
        'Light',
        'Dark',
      ]);
      await expect(buttons.nth(0)).toHaveAttribute('aria-pressed', 'true');
      for (let i = 0; i < 3; i++) {
        const box = (await buttons.nth(i).boundingBox())!;
        expect([Math.round(box.width), Math.round(box.height)]).toEqual([size.width, size.height]);
      }
    });
  });
}
