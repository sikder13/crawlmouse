import { expect, test, type Page } from '@playwright/test';

/**
 * Issue #493 (UI-1): each control it changes, clicked in a browser on the preview screens, which
 * answer only off Vercel. The controls run twice: as the page loads, and with PostHog (its hosts and
 * the same-origin `/ingest` proxy) and Sentry aborted.
 *
 * The fixture's sites are nobody's, so the signed-in pages a row leads to cannot be drawn here: a
 * stand-in answers at each address, and the test reads the address the browser went to. That each
 * address has a page is pinned by ProDashboardScreen.test.tsx ("sends every link and form somewhere
 * that answers").
 */
const CHANGES = '/v2-preview/screens/segment/changes';
const DASHBOARD = '/v2-preview/screens/dashboard-pro';
const QUIET = '/v2-preview/screens/dashboard-pro/quiet';
const SITE = '/v2-preview/screens/site';

/** example-outfitter.com in the bad-site fixture, and its latest check. */
const SITE_ID = '50000000-0000-4000-8000-000000000001';
const CHECK_ID = 'c0000000-0000-4000-8000-000000000006';
/** `_preview/accounts.ts` PREVIEW_DEPLOY_HOOK: made up, and accepted by no route. */
const SIGNATURE = 'preview-only-not-a-real-signatur';
const HOOK = `https://crawlmouse.com/api/hooks/deploy/50000000-0000-4000-8000-000000000005.${SIGNATURE}`;

/** The account pages' upper limit (AccountShell.module.css `.main`). */
const MAX_WIDTH = 1440;

// `next dev` compiles a preview on its first visit.
test.setTimeout(180_000);
test.use({ actionTimeout: 15_000 });

async function blockAnalytics(page: Page) {
  await page.route(
    (url) =>
      /(^|\.)(posthog\.com|sentry\.io|sentry-cdn\.com)$/.test(url.hostname) ||
      url.pathname.startsWith('/ingest'),
    (route) => route.abort('blockedbyclient'),
  );
}

async function open(page: Page, path: string) {
  const res = await page.goto(path, { waitUntil: 'load' });
  expect(res?.status(), path).toBe(200);
  // React has attached its handlers once the network is quiet; a click before that is lost.
  await page.waitForLoadState('networkidle');
}

const siteRow = (page: Page) =>
  page.getByRole('table', { name: 'Watched sites' }).getByRole('row', {
    name: /^example-outfitter\.com/,
  });

/** Opens the row's Actions menu. */
async function openActions(page: Page) {
  const button = siteRow(page).getByRole('button', { name: 'Actions for example-outfitter.com' });
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
}

test('Changes tab shows no example', async ({ page }) => {
  await open(page, CHANGES);
  const main = page.getByRole('main');
  await expect(
    main.getByText('Changes appear here after the next check of this site.'),
  ).toBeVisible();
  await expect(main.getByText(/another store/i)).toHaveCount(0);
  await expect(main.getByText('ClaudeBot blocked on all pages')).toHaveCount(0);
  await expect(main.getByRole('article')).toHaveCount(0);
});

for (const blocked of [false, true]) {
  test.describe(blocked ? 'with PostHog and Sentry blocked' : 'as the page loads', () => {
    test.beforeEach(async ({ page }) => {
      if (blocked) await blockAnalytics(page);
    });

    test('deploy hook is masked, shown, hidden and copied', async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await open(page, `${SITE}?hook=1`);
      const settings = page.getByRole('table', { name: 'Site settings' });
      const hook = settings.getByRole('row', { name: /^Deploy hook/ });
      const curl = settings.getByRole('row', { name: /^From anything else/ });

      for (const row of [hook, curl]) {
        await expect(row).toContainText('••••');
        await expect(row).not.toContainText(SIGNATURE);
        await row.getByRole('button', { name: /^Show/ }).click();
        await expect(row).toContainText(HOOK);
        await row.getByRole('button', { name: /^Hide/ }).click();
        await expect(row).not.toContainText(SIGNATURE);
        await expect(row).toContainText('••••');
      }

      // Copied while masked: the clipboard has the whole address.
      await hook.getByRole('button', { name: 'Copy', exact: true }).click();
      await expect(hook.getByRole('status')).toHaveText('Copied');
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(HOOK);
      await expect(hook).not.toContainText(SIGNATURE);
    });

    test('Add a site is visible and opens the form', async ({ page }) => {
      // The fixture's account is on a Pro trial, with 4 of 5 sites and its first checks done.
      for (const path of [DASHBOARD, QUIET]) {
        await open(page, path);
        const add = page.getByRole('main').getByRole('link', { name: 'Add a site' });
        await expect(add).toBeVisible();
        const field = page.getByRole('textbox', { name: 'The site’s address' });
        await expect(field).toBeVisible();
        await add.click();
        await expect(field).toBeInViewport();
        await field.fill('example.com');
        await expect(field).toHaveValue('example.com');
      }
    });

    test('site row and each row action open the right page', async ({ page }) => {
      await page.route(/\/(sites|audit|reports|alerts)(\/|\?|$)/, (route) =>
        route.request().isNavigationRequest() && route.request().method() === 'GET'
          ? route.fulfill({ contentType: 'text/html', body: '<h1>Reached</h1>' })
          : route.fallback(),
      );
      const reached = async (path: string) => {
        await expect(page.getByRole('heading', { name: 'Reached' })).toBeVisible();
        const { pathname, search, hash } = new URL(page.url());
        expect(pathname + search + hash).toBe(path);
      };

      // A cell with no link of its own: the row opens its site.
      await open(page, DASHBOARD);
      // By position, as a mouse does it: the link covers the cell, which `click()` reads as blocked.
      const cell = siteRow(page).getByText('Claude-SearchBot blocked');
      await cell.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const box = (await cell.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await reached(`/sites/${SITE_ID}`);

      await open(page, DASHBOARD);
      const link = siteRow(page).getByRole('link', { name: 'example-outfitter.com', exact: true });
      await link.focus();
      await expect(link).toBeFocused();
      await page.keyboard.press('Enter');
      await reached(`/sites/${SITE_ID}`);

      for (const [name, path] of [
        ['Open latest audit', `/audit/${CHECK_ID}/overview`],
        ['Link map', `/audit/${CHECK_ID}/map`],
        ['Fixes', `/sites/${SITE_ID}?fixes=all#fixes`],
        ['Report', `/reports?site=${SITE_ID}`],
        ['Monitoring', '/alerts'],
      ] as const) {
        await open(page, DASHBOARD);
        await openActions(page);
        await siteRow(page)
          // Exact: the row's own "Open link map for …" stands beside the menu's "Link map for …".
          .getByRole('link', { name: `${name} for example-outfitter.com`, exact: true })
          .click();
        await reached(path);
      }

      // Run check posts to the site's own route. The answer is the test's, so no crawl starts: it
      // stands for the site page the route sends the reader to.
      const posted: string[] = [];
      await page.route('**/api/sites/*/checks', (route) => {
        posted.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
        return route.fulfill({ contentType: 'text/html', body: '<h1>Check queued</h1>' });
      });
      await open(page, `${DASHBOARD}?live=1`);
      await openActions(page);
      await siteRow(page)
        .getByRole('button', { name: 'Run check for example-outfitter.com' })
        .click();
      await expect(page.getByRole('heading', { name: 'Check queued' })).toBeVisible();
      expect(posted).toEqual([`POST /api/sites/${SITE_ID}/checks`]);
    });
  });
}

test('site rows stay compact at 1280 px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, DASHBOARD);
  const rows = page.getByRole('table', { name: 'Watched sites' }).locator('tbody tr');
  const heights = await rows.evaluateAll((all) => all.map((r) => r.getBoundingClientRect().height));
  expect(heights).toHaveLength(5);
  // The host over its schedule, one line each: 63px, as before the Actions column.
  for (const h of heights) expect(h).toBeLessThanOrEqual(64);
});

test('row actions are reached at 390 px without sideways scrolling, by touch and keyboard', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, DASHBOARD);
  const table = page.getByRole('table', { name: 'Watched sites' });
  const buttons = table.getByRole('button', { name: /^Actions for / });
  await expect(buttons).toHaveCount(5);
  for (const button of await buttons.all()) {
    await button.scrollIntoViewIfNeeded();
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    const actions = table.getByRole('list').locator('a, button');
    await expect(actions).toHaveCount(6);
    for (const action of await actions.all()) {
      await page.keyboard.press('Tab');
      await expect(action).toBeFocused();
      await expect(action).toBeInViewport({ ratio: 1 });
    }
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
  }
  expect(await table.evaluate((t) => t.parentElement!.scrollLeft)).toBe(0);
});

test('the Fixes action’s address lands on the site page’s fixes', async ({ page }) => {
  await open(page, `${SITE}#fixes`);
  await expect(page.getByRole('heading', { name: /^Fixes · / })).toBeInViewport();
});

test('account content width at 1920, 1280 and 390 px', async ({ page }, testInfo) => {
  for (const [name, path] of [
    ['dashboard', DASHBOARD],
    ['site', `${SITE}?hook=1`],
  ] as const) {
    for (const width of [1920, 1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, path);
      const read = await page.evaluate(() => ({
        main: document.querySelector('main')!.getBoundingClientRect().width,
        sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }));
      expect(read.sideways, `${path} at ${width}`).toBeLessThanOrEqual(0);
      expect(read.main).toBeLessThanOrEqual(MAX_WIDTH);
      if (width === 1920) expect(read.main).toBeGreaterThan(1136);
      if (name === 'dashboard' && width >= 1280) {
        // The watched sites, actions and all, fit their card: nothing to scroll to.
        const over = await page
          .getByRole('table', { name: 'Watched sites' })
          .evaluate((t) => t.scrollWidth - t.parentElement!.clientWidth);
        expect(over, `sites table at ${width}`).toBeLessThanOrEqual(0);
      }
      // Left in test-results for a reviewer to look at.
      await page.screenshot({ path: testInfo.outputPath(`${name}-${width}.png`), fullPage: true });
    }
  }
});
