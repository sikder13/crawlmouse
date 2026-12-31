import { test, expect, type Page } from './pw';
import { openPreview } from './pages';

/**
 * U-1's loading and error states, used in a real browser at 390 and 1280 px, light and dark. The
 * jsdom tests (__tests__/v2/loading-states.test.tsx, __tests__/v2/error-boundaries.test.tsx) render
 * them; these open the previews, read what a reader sees and click Try again.
 *
 * Analytics and error reporting are blocked for every test: any request off this server is
 * aborted, and so is PostHog's same-origin proxy (`/ingest`). A console error is a failure, except
 * the browser's own "failed to load" line for a request this file aborted.
 */

const WIDTHS = [1280, 390] as const;
const HEIGHT = { 1280: 900, 390: 844 } as const;
const SCHEMES = ['light', 'dark'] as const;

/** The segment error preview: SegmentError's screen as Client reports shows it (ErrorPreview.tsx). */
const ERROR_PREVIEW = '/v2-preview/screens/error/segment';
const ERROR_PATH = '/agency/reports';
const EVENT_ID = '4f0b6c1d2e3a4b5c6d7e8f9a0b1c2d3e';

/** The error screen's words (lib/v2/copy/support.ts). */
const ERROR = {
  title: 'This page stopped with an error.',
  retry: 'Try again',
  support: 'Email support',
};

/** Each loading preview, its skeleton's shape and the label its live region reads. */
const LOADING = [
  { path: '/v2-preview/screens/loading/list', shape: 'list', label: 'reports' },
  { path: '/v2-preview/screens/loading/detail', shape: 'detail', label: 'the client' },
  { path: '/v2-preview/screens/loading/settings', shape: 'settings', label: 'settings' },
  { path: '/v2-preview/screens/loading/document', shape: 'document', label: 'the report' },
] as const;

/** What the page did wrong while it was open: console errors and uncaught errors. */
interface Watch {
  consoleErrors: string[];
  pageErrors: string[];
}

/**
 * Abort every request a third party would get, and record the console errors and uncaught errors.
 * The "Failed to load resource" line the browser logs for a request aborted here is not the page's
 * error, so it is left out; any other console error is kept.
 */
async function blockAndWatch(page: Page, baseURL: string | undefined): Promise<Watch> {
  if (!baseURL) throw new Error('the harness sets baseURL (playwright.config.ts)');
  const origin = new URL(baseURL).origin;
  const aborted = new Set<string>();
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith('/ingest')) return route.continue();
    aborted.add(url.href);
    return route.abort('blockedbyclient');
  });
  const watch: Watch = { consoleErrors: [], pageErrors: [] };
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const at = msg.location().url;
    if (aborted.has(at) && msg.text().startsWith('Failed to load resource')) return;
    watch.consoleErrors.push(`${msg.text()} (${at})`);
  });
  page.on('pageerror', (err) => watch.pageErrors.push(err.message));
  return watch;
}

/** The page is no wider than the viewport. */
async function expectNoSidewaysOverflow(page: Page) {
  const { scroll, viewport } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(scroll, 'the page scrolls sideways').toBeLessThanOrEqual(viewport);
}

function expectClean(watch: Watch) {
  expect(watch.consoleErrors, 'console errors').toEqual([]);
  expect(watch.pageErrors, 'uncaught page errors').toEqual([]);
}

/** The dashboard while its lower sections load, and the same account's dashboard once they are read. */
const REST_LOADING = '/v2-preview/screens/dashboard/rest-loading';
const REST_LOADED = '/v2-preview/screens/dashboard/withheld';
/** The two tables that run the page's full width, as the placeholder's two cards do. */
const FULL_WIDTH_TABLES = ['What changed, by site', 'Watched sites'];

/** Where a row's content starts and ends, and how far that is from its card's outer edges. */
interface Inset {
  left: number;
  right: number;
  insetLeft: number;
  insetRight: number;
}

/** The placeholder rows, from the outer edges of their bars. */
const placeholderRows = (page: Page): Promise<Inset[]> =>
  page.locator('main [data-v2-skeleton="sections"] [data-v2-skeleton-row]').evaluateAll((rows) =>
    rows.map((row) => {
      const bars = [...row.querySelectorAll('[data-v2-skeleton-bar]')].map((b) =>
        b.getBoundingClientRect(),
      );
      const card = row.parentElement!.parentElement!.getBoundingClientRect();
      const left = Math.min(...bars.map((b) => b.left));
      const right = Math.max(...bars.map((b) => b.right));
      return { left, right, insetLeft: left - card.left, insetRight: card.right - right };
    }),
  );

/** A real table's rows, from the content boxes of their cells. */
const tableRows = (page: Page, label: string): Promise<Inset[]> =>
  page.locator(`main table[aria-label="${label}"] tbody tr`).evaluateAll((rows) =>
    rows.map((row) => {
      const cells = [...row.children].map((cell) => {
        const box = cell.getBoundingClientRect();
        const style = getComputedStyle(cell);
        return {
          left: box.left + parseFloat(style.paddingLeft),
          right: box.right - parseFloat(style.paddingRight),
        };
      });
      const card = row.closest('section')!.getBoundingClientRect();
      const left = Math.min(...cells.map((c) => c.left));
      const right = Math.max(...cells.map((c) => c.right));
      return { left, right, insetLeft: left - card.left, insetRight: card.right - right };
    }),
  );

for (const width of WIDTHS) {
  test(`Dashboard, the rest loading: the placeholder rows stand where the table rows arrive, ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: HEIGHT[width] });
    await openPreview(page, REST_LOADING);
    const placeholder = await placeholderRows(page);
    expect(placeholder.length, 'placeholder rows').toBeGreaterThan(0);

    await openPreview(page, REST_LOADED);
    for (const label of FULL_WIDTH_TABLES) {
      const real = await tableRows(page, label);
      expect(real.length, `rows of "${label}"`).toBeGreaterThan(0);
      test.info().annotations.push({
        type: `${width}px "${label}"`,
        description: JSON.stringify({ placeholder: placeholder[0], real: real[0] }),
      });
      for (const row of real) {
        for (const drawn of placeholder) {
          for (const edge of ['left', 'right', 'insetLeft', 'insetRight'] as const) {
            expect(
              Math.abs(drawn[edge] - row[edge]),
              `${edge}: placeholder ${drawn[edge]}, "${label}" ${row[edge]}`,
            ).toBeLessThanOrEqual(0.5);
          }
        }
      }
    }
  });

  for (const scheme of SCHEMES) {
    test.describe(`loading and error controls ${width}px ${scheme}`, () => {
      test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme: scheme });

      let watch: Watch;
      test.beforeEach(async ({ page, baseURL }) => {
        watch = await blockAndWatch(page, baseURL);
      });

      test('Segment error: Try again reloads the page and Email support carries the page and reference', async ({
        page,
      }) => {
        await openPreview(page, ERROR_PREVIEW);
        const heading = page.getByRole('heading', { level: 1, name: ERROR.title });
        const retry = page.getByRole('button', { name: ERROR.retry });
        const support = page.getByRole('link', { name: ERROR.support });
        await expect(heading).toBeVisible();
        await expect(retry).toBeVisible();
        await expect(support).toBeVisible();

        const href = await support.getAttribute('href');
        expect(href, 'Email support is a mailto: link').toMatch(/^mailto:/);
        const decoded = decodeURIComponent(href!);
        expect(decoded).toContain(ERROR_PATH);
        expect(decoded).toContain(EVENT_ID);

        await expectNoSidewaysOverflow(page);
        expectClean(watch);

        // Retry reloads (ErrorPreview's onRetry): a mark set on this document is gone afterwards,
        // the new document was loaded as a reload, and the error screen is shown again.
        await page.evaluate(() => {
          (window as unknown as { beforeRetry?: boolean }).beforeRetry = true;
        });
        const reloaded = page.waitForEvent('load');
        await retry.click();
        await reloaded;
        await expect
          .poll(() =>
            page.evaluate(() => (window as unknown as { beforeRetry?: boolean }).beforeRetry),
          )
          .toBeUndefined();
        const navigation = await page.evaluate(
          () =>
            (
              performance.getEntriesByType('navigation')[0] as
                | PerformanceNavigationTiming
                | undefined
            )?.type,
        );
        expect(navigation, 'Try again reloaded the page').toBe('reload');
        await expect(heading).toBeVisible();
        await expect(retry).toBeVisible();
        await expect(support).toBeVisible();

        await expectNoSidewaysOverflow(page);
        expectClean(watch);
      });

      for (const loading of LOADING) {
        test(`Loading, ${loading.shape}: the placeholder is busy and the shell keeps its controls`, async ({
          page,
        }) => {
          await openPreview(page, loading.path);

          // The placeholder: visible, a polite live region marked busy, read as "Loading {label}".
          const status = page.getByRole('status').filter({ hasText: `Loading ${loading.label}` });
          await expect(status).toHaveCount(1);
          await expect(status).toBeVisible();
          await expect(status).toHaveAttribute('aria-busy', 'true');
          await expect(status).toHaveAttribute('aria-live', 'polite');
          await expect(status).toHaveAttribute('data-v2-skeleton', loading.shape);

          if (loading.shape === 'document') {
            // The proof page: no rail, and its breadcrumb's way back is a real link.
            const back = page
              .getByRole('navigation', { name: 'Breadcrumb' })
              .getByRole('link', { name: 'Back to Reports' });
            await expect(back).toBeVisible();
            await expect(back).toHaveAttribute('href', '/reports');
            await expect(page.locator('#account-rail')).toHaveCount(0);
          } else {
            // The account frame keeps its controls: the skip link, the rail's brand link, Log out
            // and the phone menu are in the page at every width.
            const rail = page.locator('#account-rail');
            await expect(page.locator('a[href="#account-main"]')).toHaveText('Skip to the page');
            await expect(rail.locator('a[aria-label="Crawlmouse dashboard"]')).toHaveCount(1);
            await expect(rail.locator('button[type="submit"]', { hasText: 'Log out' })).toHaveCount(
              1,
            );
            // The phone menu control is a link to the rail (ShellMenu.tsx), so it works before and
            // without script. It is in the page at every width and drawn only on a phone.
            const menu = page.getByRole('link', { name: 'Open the menu', includeHidden: true });
            await expect(menu).toHaveCount(1);
            await expect(menu).toHaveAttribute('href', '#account-rail');
            await expect(menu).toHaveAttribute('aria-controls', 'account-rail');
            if (width === 1280) {
              // The rail is open on a desktop: its brand link and Log out are visible.
              await expect(rail.getByRole('link', { name: 'Crawlmouse dashboard' })).toBeVisible();
              await expect(rail.getByRole('button', { name: 'Log out' })).toBeVisible();
            } else {
              // On a phone the rail folds behind the top bar's menu control, which is visible.
              await expect(page.getByRole('link', { name: 'Open the menu' })).toBeVisible();

              // The control is found by what it controls, because its name changes when it opens.
              const control = page.locator('a[aria-controls="account-rail"]');
              const brand = rail.locator('a[aria-label="Crawlmouse dashboard"]');
              const logOut = rail.locator('button[type="submit"]', { hasText: 'Log out' });
              const expectRailClosed = async () => {
                await expect(brand).toBeHidden();
                await expect(logOut).toBeHidden();
                await expect(control).toHaveAttribute('aria-expanded', 'false');
                await expect(control).toHaveAccessibleName('Open the menu');
              };
              const expectRailOpen = async () => {
                await expect(brand).toBeVisible();
                await expect(logOut).toBeVisible();
                await expect(control).toHaveAttribute('aria-expanded', 'true');
                await expect(control).toHaveAccessibleName('Close the menu');
              };

              // Folded before the click; open after it; Escape folds it again.
              await expectRailClosed();
              await control.click();
              await expectRailOpen();
              await page.keyboard.press('Escape');
              await expectRailClosed();

              // The same control opens it and closes it again.
              await control.click();
              await expectRailOpen();
              await control.click();
              await expectRailClosed();
            }
          }

          await expectNoSidewaysOverflow(page);
          expectClean(watch);
        });
      }
    });
  }
}
