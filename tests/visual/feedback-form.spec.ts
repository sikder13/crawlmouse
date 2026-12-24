import { test, expect } from './pw';
import { openPreview } from './pages';

/**
 * The account rail's Feedback form (issue #499) in a real browser, where the dialog is modal: opened
 * from the rail in dark at 1280 and 390 px with PostHog's address blocked, it is inside the screen,
 * flat (no shadow) and closed by Escape, which leaves the phone menu open. Each run writes the open
 * form's picture to the test's output folder; no baseline is compared.
 */
for (const width of [1280, 390]) {
  test(`the Feedback form opens, fits and closes at ${width}px, dark`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.route('**/ingest/**', (route) => route.abort());
    await openPreview(page, '/v2-preview/screens/dashboard-pro');
    if (width === 390) await page.locator('[data-v2-menu-button]').click();

    const button = page.getByRole('button', { name: 'Feedback' });
    await button.click();
    const dialog = page.getByRole('dialog', { name: 'What should we fix or add?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Your message')).toBeFocused();
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(16);
    expect(box.x + box.width).toBeLessThanOrEqual(width - 16);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    expect(await dialog.evaluate((el) => getComputedStyle(el).boxShadow)).toBe('none');
    await page.screenshot({ path: testInfo.outputPath(`feedback-form-${width}-dark.png`) });

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(button).toBeVisible();
    await expect(button).toBeFocused();
  });
}
