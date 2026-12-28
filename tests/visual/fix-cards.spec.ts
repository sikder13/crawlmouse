import { test, expect, type Page } from './pw';
import { openPreview } from './pages';

/**
 * S-10 / S-14: the cards a kept fix page mounts, in a real browser. The preview
 * (`/v2-preview/screens/fix-cards`, apps/web/app/(v2-preview)/v2-preview/_preview/fix-cards.ts)
 * draws the real FixScreen with its ticket and proof props built from the bad-site fixture:
 *
 * - `?state=open`: the ticket card (`[data-v2-fix-ticket]`) and the Retest card
 *   (`[data-v2-fix-retest]`), on Pro.
 * - `?state=resolved`: the proof card (`[data-v2-fix-proof-card]`) of a fix a re-check verified.
 * - `?state=reopened`: the proof card of a fix a re-check found again ("Not fixed yet").
 * - `?state=found-again`: the same fix's proof card on the audit before that re-check (#617).
 * - `?state=locked`: the proof card on Free, on a site with two proven fixes.
 *
 * Each card is snapshotted at 390 and 1280 px, light and dark, after the body's canvas (the v2
 * shell's background) is checked against the theme. Then, on `open`, Copy as Markdown and Retest are clicked. PostHog (its hosts
 * and the same-origin `/ingest` proxy) and Sentry are aborted on every page; the Retest route is
 * answered inside the test, so no check is queued.
 */

const PATH = '/v2-preview/screens/fix-cards';
const WIDTHS = [390, 1280] as const;
const HEIGHT = { 390: 844, 1280: 900 } as const;
const SCHEMES = ['light', 'dark'] as const;

/** `--v2-bg` of each theme (apps/web/styles/v2/tokens.css), as a computed colour. */
const CANVAS = { light: 'rgb(242, 245, 250)', dark: 'rgb(11, 19, 34)' } as const;

const SHOTS = [
  { state: 'open', selector: '[data-v2-fix-ticket]', name: 'fix-ticket' },
  { state: 'open', selector: '[data-v2-fix-retest]', name: 'fix-retest' },
  { state: 'resolved', selector: '[data-v2-fix-proof-card]', name: 'fix-proof-resolved' },
  { state: 'reopened', selector: '[data-v2-fix-proof-card]', name: 'fix-proof-reopened' },
  { state: 'found-again', selector: '[data-v2-fix-proof-card]', name: 'fix-proof-found-again' },
  { state: 'locked', selector: '[data-v2-fix-proof-card]', name: 'fix-proof-locked' },
] as const;

/** PostHog's same-origin proxy, and the PostHog and Sentry hosts. */
const INGEST = /^\/ingest(\/|$)/;
const TELEMETRY_HOSTS = [/(^|\.)posthog\.com$/, /(^|\.)sentry\.io$/, /(^|\.)sentry-cdn\.com$/];

/** Abort PostHog and Sentry for the page's context; returns the URLs aborted so far. */
async function blockTelemetry(page: Page): Promise<string[]> {
  const aborted: string[] = [];
  await page.context().route(
    (url) => INGEST.test(url.pathname) || TELEMETRY_HOSTS.some((re) => re.test(url.hostname)),
    (route) => {
      aborted.push(route.request().url());
      return route.abort('blockedbyclient');
    },
  );
  return aborted;
}

let aborted: string[] = [];

/**
 * The canvas the body shows: the v2 shell's background, which covers the body (the body itself
 * keeps the app's global colour, under the shell). One shell per page.
 */
async function expectCanvas(page: Page, scheme: keyof typeof CANVAS) {
  await expect(page.locator('body [data-v2-shell]')).toHaveCount(1);
  await expect
    .poll(
      () =>
        page.evaluate(
          () => getComputedStyle(document.querySelector('body [data-v2-shell]')!).backgroundColor,
        ),
      { message: `the body's canvas is the ${scheme} theme's` },
    )
    .toBe(CANVAS[scheme]);
}

test.beforeEach(async ({ page }) => {
  aborted = await blockTelemetry(page);
});

// Recorded on the report: how many PostHog and Sentry requests the page made and were stopped.
test.afterEach(async ({ page }, info) => {
  info.annotations.push({
    type: 'telemetry aborted',
    description: `${aborted.length} on ${page.url()}`,
  });
});

for (const width of WIDTHS) {
  for (const colorScheme of SCHEMES) {
    test.describe(`fix cards ${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme });

      for (const { state, selector, name } of SHOTS) {
        test(`${name}`, async ({ page }) => {
          await openPreview(page, `${PATH}?state=${state}`);
          const card = page.locator(selector);
          await expect(card).toHaveCount(1);
          await expect(card).toBeVisible();
          await expectCanvas(page, colorScheme);
          await expect(card).toHaveScreenshot(`${name}-${width}-${colorScheme}.png`);
        });
      }
    });
  }
}

test.describe('fix cards: the mounted cards say what they hold', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('resolved, reopened and locked proof cards', async ({ page }) => {
    await openPreview(page, `${PATH}?state=resolved`);
    let card = page.locator('[data-v2-fix-proof-card]');
    await expect(card).toHaveAttribute('data-v2-proof-outcome', 'resolved');
    await expect(card).toContainText('Resolved: the re-check of');

    await openPreview(page, `${PATH}?state=reopened`);
    card = page.locator('[data-v2-fix-proof-card]');
    await expect(card).toHaveAttribute('data-v2-proof-outcome', 'failed');
    await expect(card).toContainText('Not fixed yet: the re-check of');
    await expect(card).not.toContainText('Resolved:');

    await openPreview(page, `${PATH}?state=locked`);
    card = page.locator('[data-v2-fix-proof-card]');
    await expect(card).toContainText(
      'Free shows 1 proof per site, and this site has 2 proven fixes.',
    );
    await expect(card.getByRole('link', { name: 'See plans' })).toHaveAttribute('href', '/pricing');
  });
});

test.describe('fix cards: clicks with PostHog and Sentry blocked', () => {
  test.use({
    viewport: { width: 1280, height: 900 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });

  test('Copy as Markdown says Copied and fills the clipboard', async ({ page }) => {
    await openPreview(page, `${PATH}?state=open`);
    const ticket = page.locator('[data-v2-fix-ticket]');
    await ticket.getByRole('button', { name: 'Copy as Markdown' }).click();
    await expect(ticket.getByRole('status')).toHaveText('Copied');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.trim().length, 'the clipboard holds the ticket').toBeGreaterThan(0);
  });

  test('Retest posts to the fix’s retest route, says it started and drops the button', async ({
    page,
  }) => {
    const posted: string[] = [];
    await page.route('**/api/fixes/*/retest', (route) => {
      expect(route.request().method()).toBe('POST');
      posted.push(new URL(route.request().url()).pathname);
      // The route's answer when a re-check is queued (lib/v2/account/retest.ts).
      return route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'retest_started',
          marked: true,
          recheck: { queued: true, created: true, checkId: 'c0000000-0000-4000-8000-0000000000ff' },
        }),
      });
    });
    await openPreview(page, `${PATH}?state=open`);
    const retest = page.locator('[data-v2-fix-retest]');
    const button = retest.getByRole('button', { name: 'Retest' });
    await expect(button).toHaveCount(1);
    await button.click();
    await expect(retest.getByRole('status')).toContainText('Retest started.');
    await expect(retest.getByRole('button', { name: 'Retest' })).toHaveCount(0);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatch(/^\/api\/fixes\/[0-9a-f-]{36}\/retest$/);
  });
});
