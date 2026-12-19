import { test, expect, type Page } from './pw';
import { openPreview } from './pages';

/**
 * R-1: the client report's share page in a real browser, at 390 and 1280 px, light and dark.
 *
 * Both client report previews are opened with every off-site request aborted (analytics, error
 * reporting, anything this server does not serve), and so is PostHog's same-origin proxy
 * (`/ingest`), as kept-controls.spec.ts does. On each it checks that the report's sections are
 * shown, that its footer link goes to https://crawlmouse.com/, and that clicking that link sends the
 * browser there. The navigation is answered inside the test, so the test never waits on the real
 * site. Each page must load with no console error, no uncaught page error and no sideways scroll.
 */

const WIDTHS = [390, 1280] as const;
const HEIGHT = { 390: 844, 1280: 900 } as const;
const SCHEMES = ['light', 'dark'] as const;

const HOME = 'https://crawlmouse.com/';

/** The client report's sections (lib/v2/reports/client-report-doc.ts) and the comparison's Grades. */
const SUMMARY = 'Summary';
const FIXES = 'Fixes shipped since the last report';
const TREND = 'Grade trend';
const GRADES = 'Grades';
/** The fixes table's name, its caption. */
const FIXES_TABLE = 'Each confirmed by a re-check';

const PAGES = [
  { path: '/v2-preview/screens/proof/client-report', grades: true, fixesRows: 0 },
  { path: '/v2-preview/screens/proof/client-report/fixes', grades: false, fixesRows: 1 },
] as const;

/** Abort every request a third party would get: analytics, error reporting, anything off-site. */
async function blockThirdParties(page: Page, baseURL: string | undefined) {
  if (!baseURL) throw new Error('the harness sets baseURL (playwright.config.ts)');
  const origin = new URL(baseURL).origin;
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith('/ingest')) return route.continue();
    return route.abort('blockedbyclient');
  });
}

/** The report's section whose own heading is `name`. */
const section = (page: Page, name: string) =>
  page
    .locator('main section')
    .filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) });

for (const width of WIDTHS) {
  for (const colorScheme of SCHEMES) {
    test.describe(`client report controls ${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme });

      for (const { path, grades, fixesRows } of PAGES) {
        test(`${path}: the sections show and the footer link goes to Crawlmouse`, async ({
          page,
          baseURL,
        }) => {
          const consoleErrors: string[] = [];
          const pageErrors: string[] = [];
          page.on('console', (m) => {
            if (m.type() === 'error') consoleErrors.push(m.text());
          });
          page.on('pageerror', (e) => pageErrors.push(e.message));
          await blockThirdParties(page, baseURL);

          await openPreview(page, path);

          // The client report's three sections, and the comparison's Grades where it has one.
          for (const name of [SUMMARY, FIXES, TREND]) {
            await expect(section(page, name), `${name} is shown`).toHaveCount(1);
            await expect(section(page, name), `${name} is shown`).toBeVisible();
          }
          if (grades) {
            await expect(section(page, GRADES)).toHaveCount(1);
            await expect(section(page, GRADES)).toBeVisible();
          }
          if (fixesRows) {
            const table = section(page, FIXES).getByRole('table', { name: FIXES_TABLE });
            await expect(table).toBeVisible();
            const rows = table.locator('tbody tr');
            await expect(rows).toHaveCount(fixesRows);
            await expect(rows.first()).toBeVisible();
          }

          // No sideways scroll: the document is no wider than the viewport.
          const overflow = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            viewport: window.innerWidth,
          }));
          expect(
            overflow.scrollWidth,
            `the page scrolls sideways at ${overflow.viewport}px`,
          ).toBeLessThanOrEqual(overflow.viewport);

          // The footer link: shown, and pointing at the home page.
          const link = page
            .locator('[data-v2-proof] > footer')
            .getByRole('link', { name: /^Checked with Crawlmouse/ });
          await expect(link).toHaveCount(1);
          await expect(link).toBeVisible();
          await expect(link).toHaveAttribute('href', HOME);

          // Clicked, the browser goes to the home page. The request is answered here, so the real
          // site is never asked. page.route takes precedence over the context's block above.
          const asked: string[] = [];
          await page.route('https://crawlmouse.com/**', (route) => {
            // The answer page may ask for a favicon; only the navigation is counted.
            if (!route.request().isNavigationRequest()) return route.fulfill({ status: 404 });
            asked.push(route.request().url());
            return route.fulfill({
              status: 200,
              contentType: 'text/html',
              body: '<!doctype html><title>Crawlmouse</title>',
            });
          });
          await Promise.all([page.waitForURL(HOME), link.click()]);
          expect(asked).toEqual([HOME]);
          expect(page.url()).toBe(HOME);

          expect(consoleErrors, 'console errors').toEqual([]);
          expect(pageErrors, 'uncaught page errors').toEqual([]);
        });
      }
    });
  }
}
