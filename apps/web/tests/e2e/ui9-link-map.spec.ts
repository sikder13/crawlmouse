import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Issue #526 (UI-9): "Open link map" clicked on the Structure tab, a site row and the site page, in
 * Chromium and Firefox, on the preview screens.
 *
 * The Structure preview links to the map's own preview. A row and the site page link to
 * `/audit/<check>/map`, which needs a database: the map's preview answers there in its place, so
 * the test reads the address the browser went to and sees the explorer drawn.
 */
const STRUCTURE = '/v2-preview/screens/segment/structure';
const MAP = '/v2-preview/screens/map';
const PRO = '/v2-preview/screens/dashboard-pro';
const FREE = '/v2-preview/screens/dashboard/free';
const SITE = '/v2-preview/screens/site';
const FIRST_CHECK = '/v2-preview/screens/site/first-check';

// `next dev` compiles a preview on its first visit.
test.setTimeout(240_000);
test.use({ actionTimeout: 15_000 });

async function open(page: Page, path: string) {
  const res = await page.goto(path, { waitUntil: 'load' });
  expect(res?.status(), path).toBe(200);
}

/** The explorer is on screen, with pages drawn in it. */
async function mapIsOpen(page: Page) {
  const map = page.locator('[data-v2-map]').first();
  await expect(map).toBeVisible();
  expect((await map.boundingBox())!.height).toBeGreaterThan(100);
  await expect(page.locator('[data-v2-node]').first()).toBeAttached();
  await expect(page.getByRole('listbox', { name: /^Link map of \d+ pages/ })).toBeAttached();
}

async function serveMapPreview(page: Page) {
  await page.route(/\/audit\/[^/]+\/map$/, async (route) => {
    const preview = await route.fetch({ url: new URL(MAP, route.request().url()).href });
    await route.fulfill({ response: preview });
  });
}

const opener = (within: Page | Locator) => within.getByRole('link', { name: /^Open link map/ });

test('the Structure tab opens the link map, and keeps its CSV control', async ({ page }) => {
  await open(page, STRUCTURE);
  await expect(page.getByRole('button', { name: 'Export CSV with Pro' })).toBeVisible();
  await opener(page).click();
  await expect(page).toHaveURL(new RegExp(`${MAP}$`));
  await mapIsOpen(page);
});

for (const [name, path] of [
  ['a Pro site row', PRO],
  ['a Free site row', FREE],
] as const) {
  test(`${name} opens the site’s link map`, async ({ page }) => {
    await serveMapPreview(page);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, path);
      await opener(page.getByRole('table', { name: 'Watched sites' }))
        .first()
        .click();
      await expect(page).toHaveURL(/\/audit\/[0-9a-f-]{36}\/map$/);
      await mapIsOpen(page);
    }
  });
}

test('the site page opens the site’s link map, and keeps its export', async ({ page }) => {
  await serveMapPreview(page);
  await open(page, SITE);
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  await opener(page).click();
  await expect(page).toHaveURL(/\/audit\/[0-9a-f-]{36}\/map$/);
  await mapIsOpen(page);
});

test('a site with no result says when its link map appears', async ({ page }) => {
  await open(page, FIRST_CHECK);
  await expect(page.getByText(/link map/)).toBeVisible();
  await expect(opener(page)).toHaveCount(0);
});

test('the control is on screen at 1280 and 390 px, light and dark', async ({ page }, testInfo) => {
  for (const [name, path] of [
    ['structure', STRUCTURE],
    ['row-pro', PRO],
    ['row-free', FREE],
    ['site', SITE],
    ['first-check', FIRST_CHECK],
  ] as const) {
    for (const width of [1280, 390]) {
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        await page.setViewportSize({ width, height: 900 });
        await open(page, path);
        if (path !== FIRST_CHECK) {
          const control = opener(page).first();
          await control.evaluate((el) => el.scrollIntoView({ block: 'center' }));
          await expect(control).toBeInViewport({ ratio: 1 });
        }
        const sideways = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(sideways, `${path} at ${width}`).toBeLessThanOrEqual(0);
        // Left in test-results for a reviewer to look at, without `next dev`'s own button.
        await page.addStyleTag({ content: 'nextjs-portal { display: none }' });
        await page.screenshot({
          path: testInfo.outputPath(`${name}-${width}-${colorScheme}.png`),
        });
      }
    }
  }
});
