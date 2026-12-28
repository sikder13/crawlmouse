import { expect, test, type Page } from '@playwright/test';

/**
 * Issue #517 (UI-5): the signed-in rail's Monitoring group, in Chromium and Firefox, at 1280 and
 * 390 px, light and dark. It runs on the preview screens, which answer only off Vercel.
 *
 * The fixture's account is nobody's, so /changes and /alerts cannot be drawn signed in here. Each
 * is answered with the preview of the same screen component (ChangesLogScreen, AlertsScreen), so the
 * test reads the address the link opened, the page's title and a heading of that screen. The pages behind the two
 * addresses are covered by __tests__/security/access-proof-pages.test.ts.
 */
const DASHBOARD = '/v2-preview/screens/dashboard-pro';
const PAGES = [
  {
    label: 'Changes',
    href: '/changes',
    preview: '/v2-preview/screens/changes-log',
    heading: 'All changes',
  },
  {
    label: 'Alerts',
    href: '/alerts',
    preview: '/v2-preview/screens/alerts',
    heading: 'Where alerts go',
  },
] as const;

// `next dev` compiles a preview on its first visit.
test.setTimeout(180_000);

const rail = (page: Page) => page.getByRole('complementary', { name: 'Account' });
const group = (page: Page) => rail(page).getByRole('group', { name: 'Monitoring' });

async function open(page: Page, theme: 'light' | 'dark', phone: boolean) {
  const res = await page.goto(DASHBOARD, { waitUntil: 'load' });
  expect(res?.status()).toBe(200);
  // React has attached its handlers once the network is quiet; a click before that is lost.
  await page.waitForLoadState('networkidle');
  // The rail may wear the seat's saved theme; pin the one under test.
  await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
  if (phone) await page.getByRole('link', { name: 'Open the menu' }).click();
  await expect(rail(page)).toBeVisible();
}

for (const width of [1280, 390]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`Monitoring holds Changes and Alerts, and each opens its page: ${width} px, ${theme}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      for (const { href, preview } of PAGES) {
        await page.route(
          (url) => url.pathname === href,
          async (route) => {
            const url = new URL(preview, route.request().url()).href;
            await route.fulfill({ response: await route.fetch({ url }) });
          },
        );
      }

      await open(page, theme, width === 390);
      await expect(group(page).getByText('Monitoring', { exact: true })).toBeVisible();
      await expect(group(page).getByRole('link')).toHaveText([/^Changes/, /^Alerts/]);
      const sideways = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(sideways).toBeLessThanOrEqual(0);
      // Left in test-results for a reviewer to look at, without `next dev`'s badge over the rail.
      await page.addStyleTag({ content: 'nextjs-portal { display: none }' });
      await page.screenshot({
        path: testInfo.outputPath(`monitoring-${testInfo.project.name}-${width}-${theme}.png`),
      });

      for (const { label, href, heading } of PAGES) {
        await open(page, theme, width === 390);
        await group(page)
          .getByRole('link', { name: new RegExp(`^${label}`) })
          .click();
        // The rail navigates in the client, so the address changes once the page has answered: on a
        // first visit, after `next dev` has compiled it.
        await expect(page).toHaveURL((url) => url.pathname === href, { timeout: 60_000 });
        await expect(page.locator('[data-v2-page-title]')).toHaveText(label);
        await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      }
    });
  }
}
