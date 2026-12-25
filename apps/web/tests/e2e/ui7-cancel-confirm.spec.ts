import { expect, test, type Page } from '@playwright/test';

/**
 * Issue #519 (UI-7): "Cancel this audit" asks before it cancels, on the running page and the paused
 * one. Both are the preview screens with the real page's control; the check is nobody's, so the test
 * answers its stream and its cancel route, and reads what was posted.
 */
const PAGES = [
  ['running', '/v2-preview/screens/crawl?live=1', '00000000-0000-4000-8000-0000000000a2'],
  ['paused', '/v2-preview/screens/crawl/paused', '00000000-0000-4000-8000-0000000000a1'],
] as const;

// `next dev` compiles a preview on its first visit.
test.setTimeout(180_000);
test.use({ actionTimeout: 15_000 });

/** Opens the page with its routes answered; the list fills with each cancel that is posted. */
async function open(page: Page, path: string): Promise<string[]> {
  const posted: string[] = [];
  await page.route('**/api/checks/*/stream', (route) =>
    // Nothing sent yet, and no reconnect while the test runs.
    route.fulfill({ contentType: 'text/event-stream', body: 'retry: 3600000\n\n' }),
  );
  await page.route('**/api/checks/*/cancel', (route) => {
    posted.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    return route.fulfill({ contentType: 'application/json', body: '{}' });
  });
  const res = await page.goto(path, { waitUntil: 'load' });
  expect(res?.status(), path).toBe(200);
  // React has attached its handlers once the network is quiet; a click before that is lost.
  await page.waitForLoadState('networkidle');
  return posted;
}

for (const [name, path, id] of PAGES) {
  test(`${name}: cancel asks first, and cancels only once confirmed`, async ({ page }) => {
    const posted = await open(page, path);
    const cancel = page.getByRole('button', { name: 'Cancel this audit', exact: true });
    const ask = page.getByRole('group', { name: 'Cancel this audit?' });
    const keep = ask.getByRole('button', { name: 'Keep the audit' });

    await cancel.click();
    await expect(ask).toBeVisible();
    await expect(keep).toBeFocused();
    await expect(cancel).toHaveCount(0);

    // Kept, by the button and by Escape: the question goes, and nothing was cancelled.
    await keep.click();
    await expect(ask).toHaveCount(0);
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(ask).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(ask).toHaveCount(0);
    expect(posted).toEqual([]);

    await cancel.click();
    await expect(ask).toBeVisible();
    expect(posted).toEqual([]);
    const answered = page.waitForResponse('**/api/checks/*/cancel');
    await ask.getByRole('button', { name: 'Yes, cancel' }).click();
    await answered;
    expect(posted).toEqual([`POST /api/checks/${id}/cancel`]);
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const width of [1280, 390]) {
      test(`${name}: the question fits at ${width} px, ${theme}`, async ({ page }, testInfo) => {
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize({ width, height: 844 });
        await open(page, path);
        const shot = (state: string) =>
          page.screenshot({
            // The dev server's own badge is not part of the page.
            style: 'nextjs-portal { display: none; }',
            path: testInfo.outputPath(
              `${name}-${state}-${width}-${theme}-${testInfo.project.name}.png`,
            ),
          });
        await shot('before');
        await page.getByRole('button', { name: 'Cancel this audit', exact: true }).click();
        const ask = page.getByRole('group', { name: 'Cancel this audit?' });
        await expect(ask).toBeVisible();
        // Inside the page's side margins, 16px at the narrowest, and on one line.
        const box = (await ask.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(16);
        expect(box.x + box.width).toBeLessThanOrEqual(width - 16);
        expect(box.height).toBeLessThan(48);
        const sideways = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(sideways).toBeLessThanOrEqual(0);
        // Left in test-results for a reviewer to look at.
        await shot('asking');
      });
    }
  }
}
