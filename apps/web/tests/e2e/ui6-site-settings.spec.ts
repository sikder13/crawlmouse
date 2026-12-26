import { expect, test, type Page } from '@playwright/test';

/**
 * Issue #518 (UI-6): the site page's settings used by hand, on the preview with a live page's
 * fields. The site route's answers are the test's own, so nothing is written anywhere; what the
 * route itself answers is pinned by app/api/sites/[id]/route.test.ts.
 */
const SITE = '/v2-preview/screens/site?live=1';

// `next dev` compiles the preview on its first visit.
test.setTimeout(90_000);
test.use({ actionTimeout: 15_000 });

async function open(page: Page) {
  const res = await page.goto(SITE, { waitUntil: 'load' });
  expect(res?.status()).toBe(200);
  // React has attached its handlers once the network is quiet; a click before that is lost.
  await page.waitForLoadState('networkidle');
}

/** Answers the site route, and records what was asked of it. */
async function answer(page: Page, status: number, body: object) {
  const asked: { method: string; body: unknown }[] = [];
  await page.route('**/api/sites/*', (route) => {
    asked.push({ method: route.request().method(), body: route.request().postDataJSON() });
    return route.fulfill({ status, json: body });
  });
  return asked;
}

const row = (page: Page, name: RegExp) =>
  page.getByRole('table', { name: 'Site settings' }).getByRole('row', { name });

test('Save shows a confirmation', async ({ page }) => {
  const asked = await answer(page, 200, { stagingSiteId: null });
  await open(page);
  const schedule = row(page, /^Schedule/);
  await schedule.getByLabel('How often').selectOption('monthly');
  await schedule.getByRole('button', { name: 'Save Schedule' }).click();
  await expect(schedule.getByRole('status')).toContainText('Saved');
  expect(asked).toEqual([
    { method: 'PATCH', body: expect.objectContaining({ schedule: 'monthly' }) },
  ]);
});

test('saving a competitor keeps the scroll place', async ({ page }) => {
  await answer(page, 200, { stagingSiteId: null });
  await open(page);
  const competitor = row(page, /^Competitor/);
  await competitor.getByRole('textbox').fill('rival.example');
  // The whole row in view first: the click below would otherwise scroll to the button itself.
  await competitor.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const before = await page.evaluate(() => window.scrollY);
  expect(before, 'the settings are down the page').toBeGreaterThan(200);
  const rowTop = await competitor.evaluate((el) => el.getBoundingClientRect().top);
  // The page's own read of itself again, after the save.
  const reread = page.waitForResponse(
    (r) => r.url().includes('/v2-preview/screens/site') && r.request().method() === 'GET',
  );
  await competitor.getByRole('button', { name: 'Save Competitor' }).click();
  await expect(competitor.getByRole('status')).toContainText('Saved');
  expect((await reread).status()).toBe(200);
  // The next second, frame by frame, while the values read again are drawn. `next dev` loads the
  // fonts again then: for a frame the text above is taller, and the browser moves scrollY to hold
  // the row where it is. So the row's own place on the screen is what may not move.
  const moved = await competitor.evaluate(async (el, top) => {
    let most = 0;
    const end = performance.now() + 1000;
    while (performance.now() < end) {
      most = Math.max(most, Math.abs(el.getBoundingClientRect().top - top));
      await new Promise((done) => requestAnimationFrame(done));
    }
    return most;
  }, rowTop);
  expect(moved, 'px the row moved on the screen').toBeLessThan(4);
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  await expect(competitor.getByRole('status')).toContainText('Saved');
});

test('a staging refusal is shown beside the field', async ({ page }) => {
  await answer(page, 422, { code: 'host_refused', field: 'stagingUrl' });
  await open(page);
  const staging = row(page, /^Staging/);
  await staging.getByRole('textbox').fill('private.example');
  await staging.getByRole('button', { name: 'Save Staging' }).click();
  await expect(staging.getByRole('alert')).toContainText(
    'That address leads somewhere we do not crawl',
  );
  await expect(staging.getByRole('textbox')).toHaveValue('private.example');
  await expect(page).toHaveURL(new RegExp(`${SITE.replace('?', '\\?')}$`));
});

test('Remove asks to confirm before it posts', async ({ page }) => {
  const asked = await answer(page, 200, {});
  await open(page);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  const ask = page.getByRole('group', { name: 'Remove example-outfitter.com from this account?' });
  await expect(ask).toBeVisible();
  await expect(ask.getByRole('button', { name: 'Yes, remove this site' })).toBeVisible();
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(asked).toEqual([]);
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1280, 390]) {
    test(`the settings at ${width} px, ${scheme}`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 900 });
      await page.route('**/api/sites/*', (route) =>
        'stagingUrl' in route.request().postDataJSON()
          ? route.fulfill({ status: 422, json: { code: 'host_refused', field: 'stagingUrl' } })
          : route.fulfill({ json: { stagingSiteId: null } }),
      );
      await open(page);
      await row(page, /^Competitor/)
        .getByRole('button', { name: 'Save Competitor' })
        .click();
      await expect(row(page, /^Competitor/).getByRole('status')).toContainText('Saved');
      await row(page, /^Staging/)
        .getByRole('button', { name: 'Save Staging' })
        .click();
      await expect(row(page, /^Staging/).getByRole('alert')).toBeVisible();
      await page.getByRole('button', { name: 'Remove', exact: true }).click();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
        'no sideways scroll',
      ).toBeLessThanOrEqual(0);
      // Left in test-results for a reviewer to look at.
      const name = `${testInfo.project.name}-${width}-${scheme}`;
      // The sticky bar and the dev server's own button would cover part of a tall card.
      const style =
        '[data-v2-top-bar] { position: static !important } nextjs-portal { display: none }';
      for (const card of ['settings', 'remove']) {
        await page
          .locator(`#${card}`)
          .screenshot({ path: testInfo.outputPath(`${name}-${card}.png`), style });
      }
    });
  }
}
