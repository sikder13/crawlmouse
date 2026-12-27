import { expect, test } from '@playwright/test';

/**
 * Issue #586: the stopped page of a check its Pro reader cancelled, on the preview screen. It says the
 * audit was cancelled, its breadcrumb is the reader's own, and it fits at desktop and phone width.
 */
// `next dev` compiles a preview on its first visit.
test.setTimeout(180_000);

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 390]) {
    test(`cancelled, Pro, at ${width} px, ${theme}`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 844 });
      const res = await page.goto('/v2-preview/screens/crawl/failed?cancelled=1');
      expect(res?.status()).toBe(200);
      const crumb = page.getByRole('navigation', { name: 'Breadcrumb' });
      await expect(crumb.getByRole('link')).toHaveText('Sites');
      await expect(page.getByText('What happened: the audit was cancelled.')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const sideways = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(sideways).toBeLessThanOrEqual(0);
      // Left in test-results for a reviewer to look at; the dev server's own badge is not the page's.
      await page.screenshot({
        style: 'nextjs-portal { display: none; }',
        path: testInfo.outputPath(`stopped-cancelled-pro-${width}-${theme}.png`),
      });
    });
  }
}
