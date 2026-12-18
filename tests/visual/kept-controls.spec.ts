import { test, expect, type Page } from './pw';
import { KEPT_PAGES, openPreview } from './pages';
import { SUBPROCESSORS_SCROLL } from './kept-native';
import { START_COPY } from '../../apps/web/components/v2/screens/home/start-check';
import { checkHost } from '../../apps/web/lib/v2/hostname';

/**
 * Issue #425: the controls on the native kept pages, clicked in a real browser at 390 and 1280 px.
 * The jsdom tests (AiReadinessCheckerScreen.dom.test.tsx, TakedownFormV2.dom.test.tsx) dispatch a
 * submit event; these type, click and scroll as a reader does.
 *
 * Each page is opened at its kept preview (`/kept-preview/<slug>`), the harness's address for the
 * v2 screen: `next dev` here runs without V2_CHECKS_PUBLIC, so `/ai-readiness-checker` and
 * `/takedown` serve v1. kept-preview.test.tsx holds each preview equal to the served target.
 *
 * The routes the forms post to are answered here, so no check or takedown is created. Analytics and
 * error reporting are blocked for every test: any request off this server is aborted, and so is
 * PostHog's same-origin proxy (`/ingest`). Cloudflare's Turnstile is let through: the takedown
 * button waits for its token when a site key is configured, as it does for a reader.
 */

const WIDTHS = [390, 1280] as const;
const HEIGHT = { 390: 844, 1280: 900 } as const;
const TURNSTILE_HOST = 'challenges.cloudflare.com';

/** Whether this share owns the page (pages.ts deals the kept pages out between shares). */
const owned = (slug: string) => KEPT_PAGES.find((p) => p.slug === slug);

/** The takedown page's words (app/takedown/useTakedownForm.ts). */
const TAKEDOWN = {
  sent: 'Thanks. We received your request and will review within 2 business days.',
  noReport: 'We don’t have a public report for that domain, so there’s nothing to take down.',
};

/** Abort every request a third party would get: analytics, error reporting, anything off-site. */
async function blockThirdParties(page: Page, baseURL: string | undefined) {
  if (!baseURL) throw new Error('the harness sets baseURL (playwright.config.ts)');
  const origin = new URL(baseURL).origin;
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url());
    const ours = url.origin === origin;
    if ((ours && !url.pathname.startsWith('/ingest')) || url.hostname === TURNSTILE_HOST) {
      return route.continue();
    }
    return route.abort('blockedbyclient');
  });
}

/** A route answer held until `release`, so the state while it is sent can be read. */
function held() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { gate, release };
}

for (const width of WIDTHS) {
  test.describe(`kept controls ${width}px`, () => {
    test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme: 'light' });
    test.beforeEach(async ({ page, baseURL }) => {
      await blockThirdParties(page, baseURL);
    });

    const checker = owned('ai-readiness-checker');
    if (checker) {
      test('AI readiness checker: typing a site and clicking Start the audit starts it', async ({
        page,
      }) => {
        const sent: unknown[] = [];
        const answer = held();
        await page.route('**/api/checks', async (route) => {
          sent.push(route.request().postDataJSON());
          await answer.gate;
          await route.fulfill({
            status: 429,
            contentType: 'application/json',
            body: JSON.stringify({ code: 'rate_limited' }),
          });
        });
        await openPreview(page, checker.v2);
        const form = page.getByRole('form', { name: 'Start an audit' });
        const field = form.getByRole('textbox', { name: 'Website URL' });
        const button = form.getByRole('button', { name: 'Start the audit' });

        await field.click();
        await field.pressSequentially('example.com');
        await button.click();

        // While it is sent: the button is busy and disabled, keeps its label, and the start is said.
        await expect(button).toBeDisabled();
        await expect(button).toHaveAttribute('aria-busy', 'true');
        await expect(button).toHaveText('Start the audit');
        await expect(form.getByRole('status')).toHaveText('Starting the audit of example.com…');
        await expect.poll(() => sent.length).toBe(1);
        expect(sent).toEqual([{ url: 'https://example.com', requestId: expect.any(String) }]);

        // The route refuses: the sentence is announced, the button is free and focus is on the field.
        answer.release();
        await expect(form.getByRole('alert')).toHaveText(START_COPY.rate_limited);
        await expect(button).toBeEnabled();
        await expect(button).not.toHaveAttribute('aria-busy', 'true');
        await expect(field).toBeFocused();
      });

      test('AI readiness checker: an address that is not a public site is refused before sending', async ({
        page,
      }) => {
        const sent: string[] = [];
        await page.route('**/api/checks', (route) => {
          sent.push(route.request().url());
          return route.abort();
        });
        await openPreview(page, checker.v2);
        const form = page.getByRole('form', { name: 'Start an audit' });
        const field = form.getByRole('textbox', { name: 'Website URL' });
        const button = form.getByRole('button', { name: 'Start the audit' });
        const refusal = checkHost('127.0.0.1');
        if (refusal.ok) throw new Error('127.0.0.1 should be refused by checkHost');

        await field.click();
        await field.pressSequentially('127.0.0.1');
        await button.click();

        await expect(form.getByRole('alert')).toHaveText(refusal.message);
        await expect(field).toBeFocused();
        await expect(field).toHaveAttribute('aria-invalid', 'true');
        await expect(button).toBeEnabled();
        await expect(form.getByRole('status')).toHaveText('');
        expect(sent).toEqual([]);
      });
    }

    const takedown = owned('takedown');
    if (takedown) {
      /** Fill the three fields as a reader does and click Submit request. */
      async function fillAndSubmit(page: Page) {
        await page.getByLabel('Domain', { exact: true }).fill('example.com');
        await page.getByLabel('Your email', { exact: true }).fill('owner@example.com');
        await page
          .getByLabel('Reason', { exact: true })
          .fill('This report is about my site and I want it removed.');
        const button = page.getByRole('button', { name: 'Submit request' });
        // With a Turnstile site key the button waits for the widget's token, as it does for a reader.
        await expect(button).toBeEnabled({ timeout: 30_000 });
        await button.click();
        return button;
      }

      test('Takedown: filling the fields and clicking Submit request shows and focuses the confirmation', async ({
        page,
      }) => {
        const sent: unknown[] = [];
        const answer = held();
        await page.route('**/api/takedown', async (route) => {
          sent.push(route.request().postDataJSON());
          await answer.gate;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true }),
          });
        });
        await openPreview(page, takedown.v2);
        const button = await fillAndSubmit(page);

        await expect(button).toBeDisabled();
        await expect(button).toHaveAttribute('aria-busy', 'true');
        await expect(button).toHaveText('Submit request');
        await expect.poll(() => sent.length).toBe(1);
        expect(sent).toEqual([
          expect.objectContaining({
            domain: 'example.com',
            requesterEmail: 'owner@example.com',
            reason: 'This report is about my site and I want it removed.',
          }),
        ]);

        answer.release();
        const confirmation = page.getByRole('status').filter({ hasText: TAKEDOWN.sent });
        await expect(confirmation).toBeVisible();
        await expect(confirmation).toBeFocused();
        await expect(page.getByRole('button', { name: 'Submit request' })).toHaveCount(0);
      });

      test('Takedown: a refusal is shown and focused, with the fields kept as typed', async ({
        page,
      }) => {
        await page.route('**/api/takedown', (route) =>
          route.fulfill({
            status: 404,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'no_report_for_domain' }),
          }),
        );
        await openPreview(page, takedown.v2);
        await fillAndSubmit(page);

        const refusal = page.getByRole('alert').filter({ hasText: TAKEDOWN.noReport });
        await expect(refusal).toBeVisible();
        await expect(refusal).toBeFocused();
        await expect(page.getByLabel('Domain', { exact: true })).toHaveValue('example.com');
        await expect(page.getByLabel('Your email', { exact: true })).toHaveValue(
          'owner@example.com',
        );
      });
    }

    const subprocessors = owned('subprocessors');
    if (subprocessors && width === 390) {
      test('Subprocessors: scrolling the vendor table sideways brings the Region column into view', async ({
        page,
      }) => {
        await openPreview(page, subprocessors.v2);
        const region = page.locator(SUBPROCESSORS_SCROLL);
        await expect(region).toHaveCount(1);
        const first = region.getByRole('columnheader', { name: 'Subprocessor' });
        const last = region.getByRole('columnheader', { name: 'Region' });
        await first.scrollIntoViewIfNeeded();

        // At rest the table continues past its right edge: the Region column is not in full view.
        await expect(region).toHaveAttribute('data-v2-more-end', '');
        await expect(last).not.toBeInViewport({ ratio: 1 });

        // The reader scrolls the table sideways, as a trackpad or a wheel with Shift does.
        const box = await first.boundingBox();
        expect(box).not.toBeNull();
        await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
        await expect
          .poll(
            async () => {
              await page.mouse.wheel(200, 0);
              return region.evaluate((el) => el.scrollLeft);
            },
            { message: 'the table scrolls sideways' },
          )
          .toBeGreaterThan(0);
        await expect
          .poll(
            async () => {
              await page.mouse.wheel(200, 0);
              return region.evaluate((el) => el.scrollLeft + el.clientWidth >= el.scrollWidth - 1);
            },
            { message: 'the table reaches its right edge' },
          )
          .toBe(true);

        await expect(last).toBeInViewport({ ratio: 1 });
        await expect(region).toHaveAttribute('data-v2-more-start', '');
        await expect(region).not.toHaveAttribute('data-v2-more-end', '');
      });
    }
  });
}
