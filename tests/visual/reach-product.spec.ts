import { test, expect } from './pw';
import { HEIGHT, openPreview } from './pages';

/**
 * A reader on Home reaches the Product page by its header item (note 085: the item pointed at "/" on
 * every page, so nothing linked to /product). Home here is its preview route: the harness server runs
 * without V2_CHECKS_PUBLIC, so "/" is v1's home there; the preview renders the same screen and
 * shared header. /product is the real route, served whatever the flags say.
 */
test.describe('the header leads from Home to the Product page', () => {
  test.use({ viewport: { width: 1280, height: HEIGHT[1280] } });

  test('clicking "Product" in the header opens /product', async ({ page }) => {
    await openPreview(page, '/v2-preview/screens/home');
    const item = page.locator('header').getByRole('link', { name: 'Product', exact: true });
    await expect(item).toHaveAttribute('href', '/product');
    await item.click();
    await page.waitForURL((u) => u.pathname === '/product');
    await expect(page.locator('h1')).toBeVisible();
    // The page reached is the Product page, whose header marks its own item.
    await expect(
      page.locator('header').getByRole('link', { name: 'Product', exact: true }),
    ).toHaveAttribute('href', '/product');
  });
});
