import { expect, test, type Page } from '@playwright/test';

/**
 * Issue #515 (UI-3): the live fix page's one path, each control clicked in Chromium and Firefox on
 * the preview of a kept audit's open fix, which answers only off Vercel. The routes the controls
 * post to are answered here, so no mail is sent and no check is queued.
 */
const OPEN = '/v2-preview/screens/fix-cards?state=open';
const STEPS = ['The packet', 'Send to developer', 'Mark done', 'Retest', 'Proof preview'];

// `next dev` compiles a preview on its first visit.
test.setTimeout(180_000);
test.use({ actionTimeout: 15_000 });

test.beforeEach(async ({ page }) => {
  await page.route(
    (url) =>
      /(^|\.)(posthog\.com|sentry\.io|sentry-cdn\.com)$/.test(url.hostname) ||
      url.pathname.startsWith('/ingest'),
    (route) => route.abort('blockedbyclient'),
  );
});

async function open(page: Page) {
  const res = await page.goto(OPEN, { waitUntil: 'load' });
  expect(res?.status()).toBe(200);
  // React has attached its handlers once the network is quiet; a click before that is lost.
  await page.waitForLoadState('networkidle');
}

const step = (page: Page, name: string) => page.locator(`[data-v2-fix-step="${name}"]`);

test('one path: packet, send to developer, mark done, retest, proof', async ({
  page,
  context,
  browserName,
}) => {
  // Headless Chromium asks before a copy; Firefox has no such permission to grant.
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-write']);
  await open(page);
  const path = page.getByRole('list', { name: 'Fix steps' });
  await expect(path.getByRole('heading', { level: 2 })).toHaveText(STEPS);

  // The packet: its technical detail opens, and its two buttons answer.
  const packet = step(page, 'packet');
  await expect(packet.locator('pre').first()).toBeHidden();
  await packet.getByText('Technical detail', { exact: true }).click();
  await expect(packet.locator('pre').first()).toBeVisible();
  await packet.getByRole('button', { name: /^Copy/ }).first().click();
  await expect(packet.getByText(/^Copied/).first()).toBeVisible();
  const download = page.waitForEvent('download');
  await packet.getByText('Download as .md').click();
  expect((await download).suggestedFilename()).toMatch(/^fix-\d+-.+\.md$/);

  // Send to developer: the ticket opens and is copied. Its form, which leaves the page, is last.
  const send = step(page, 'send');
  await send.getByRole('button', { name: 'Copy as Markdown' }).click();
  await expect(send.getByRole('status')).toHaveText('Copied');
  await send.getByText('What the ticket says').click();
  await expect(send.getByRole('heading', { name: 'Developer ticket' })).toBeVisible();
  await expect(page.getByText('Retest: not available yet.')).toHaveCount(0);
  await send.getByRole('link', { name: 'Retest' }).click();
  await expect(page).toHaveURL(/#retest$/);
  await expect(step(page, 'retest')).toBeInViewport();

  // Mark done.
  await page.route('**/api/fixes/*/done', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
  );
  await page.route('**/api/fixes/*/state?*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        state: { line: 'Marked done. Re-check running.', link: null, running: false },
        markable: false,
      }),
    }),
  );
  const done = step(page, 'done');
  await done.getByRole('button', { name: /^Mark done/ }).click();
  await expect(done.getByRole('status')).toHaveText('Marked done. Re-check running.');
  await expect(done.getByRole('button')).toHaveCount(0);

  // Retest, with the proof preview on the page before it is pressed.
  const proof = step(page, 'proof');
  await expect(proof).toContainText('Nothing is proven yet.');
  await expect(proof).toContainText('Shown after the retest');
  await page.route('**/api/fixes/*/retest', (route) =>
    route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'retest_started', recheck: { queued: true, created: false } }),
    }),
  );
  const retest = step(page, 'retest');
  await retest.getByRole('button', { name: 'Retest' }).click();
  await expect(retest.getByRole('status')).toContainText('already queued');
  await expect(retest.getByRole('button')).toHaveCount(0);

  // Send by email posts the address and the framework on screen. The answer stands for the page the
  // route sends the reader back to.
  let posted = '';
  await page.route('**/api/fixes/*/email-developer', (route) => {
    posted = route.request().postData() ?? '';
    return route.fulfill({ contentType: 'text/html', body: '<h1>Sent</h1>' });
  });
  await send.getByRole('textbox').fill('dev@example.com');
  await send.getByRole('button', { name: /^Send by email/ }).click();
  await expect(page.getByRole('heading', { name: 'Sent' })).toBeVisible();
  const fields = new URLSearchParams(posted);
  expect(fields.get('email')).toBe('dev@example.com');
  expect(fields.get('framework')).toBeTruthy();
});

test('a proof the re-check answered takes the preview’s place, and Retest is offered again', async ({
  page,
}) => {
  await page.goto('/v2-preview/screens/fix-cards?state=reopened', { waitUntil: 'load' });
  await expect(step(page, 'proof')).toContainText('Not fixed yet: the re-check of');
  await expect(step(page, 'retest').getByRole('button', { name: 'Retest again' })).toBeVisible();
  await expect(page.locator('[data-v2-fix-proof-preview]')).toHaveCount(0);
});

for (const colorScheme of ['light', 'dark'] as const) {
  for (const width of [1280, 390]) {
    test(`fits at ${width} px, ${colorScheme}`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      const sideways = () =>
        page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
      expect(await sideways()).toBeLessThanOrEqual(0);
      // Left in test-results for a reviewer to look at.
      const name = `${testInfo.project.name}-${width}-${colorScheme}`;
      await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
      for (const fold of await page.locator('[data-v2-technical] > summary').all()) {
        await fold.click();
      }
      expect(await sideways(), 'with the folds open').toBeLessThanOrEqual(0);
      await page.screenshot({ path: testInfo.outputPath(`${name}-open.png`), fullPage: true });
    });
  }
}
