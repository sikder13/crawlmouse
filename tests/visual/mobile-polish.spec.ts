import { test, expect, type Locator, type Page } from './pw';
import { HEIGHT, SCHEMES, WIDTHS, openPreview } from './pages';

/**
 * Issue #534 on the preview screens: the alert switches answer a tap anywhere in a 44px square at
 * 390px, and a long address is one line cut with an ellipsis while Copy takes all of it. The
 * Feedback form is feedback-form.spec.ts. Each run writes pictures of the screens to the test's
 * output folder; no baseline is compared.
 */
const ALERTS = '/v2-preview/screens/alerts';
const SITE = '/v2-preview/screens/site';
const REPORTS = '/v2-preview/screens/reports-pro';
/** As long as a public link's slug may be (64 characters). */
const LONG_URL = `crawlmouse.com/r/${'northwindoutfitters'.repeat(4).slice(0, 64)}`;

// A control that is not there fails in seconds, not at the test's two minutes.
test.use({ actionTimeout: 15_000 });

test.describe('alert switches at 390px, by touch', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  for (const path of [ALERTS, SITE]) {
    test(`a tap at the edge of the 44px target flips the switch: ${path}`, async ({ page }) => {
      await openPreview(page, path);
      const off = page.getByRole('switch', { name: /^Any change at all/ });
      await expect(off).toHaveAttribute('aria-checked', 'false');
      await off.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const track = (await off.boundingBox())!;
      const knob = (await off.locator('i').boundingBox())!;
      const before = await off.evaluate((el) => getComputedStyle(el).backgroundColor);
      const middle = { x: track.x + track.width / 2, y: track.y + track.height / 2 };

      // 21px above the middle: outside the 20px track, inside the 44px target.
      await page.touchscreen.tap(middle.x, middle.y - 21);
      await expect(off).toHaveAttribute('aria-checked', 'true');
      expect((await off.locator('i').boundingBox())!.x).toBeGreaterThan(knob.x + 10);
      expect(await off.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(before);

      // And 21px to the left, back again.
      await page.touchscreen.tap(middle.x - 21, middle.y);
      await expect(off).toHaveAttribute('aria-checked', 'false');
    });

    test(`each switch owns its whole 44px target: ${path}`, async ({ page }) => {
      await openPreview(page, path);
      const switches = await page.getByRole('switch').all();
      expect(switches.length).toBeGreaterThan(1);
      for (const s of switches) {
        const owned = await s.evaluate((el) => {
          el.scrollIntoView({ block: 'center' });
          const r = el.getBoundingClientRect();
          const x = r.x + r.width / 2;
          const y = r.y + r.height / 2;
          return [
            [-21, -21],
            [21, -21],
            [-21, 21],
            [21, 21],
          ].every(([dx, dy]) => el.contains(document.elementFromPoint(x + dx!, y + dy!)));
        });
        expect(owned).toBe(true);
      }
    });
  }
});

/** Puts a long address in the element, and reads how it is drawn. */
const lengthen = (address: Locator) =>
  address.evaluate((el, long) => {
    el.textContent = long;
    const style = getComputedStyle(el);
    const range = document.createRange();
    range.selectNodeContents(el);
    return {
      cut: el.scrollWidth > el.clientWidth,
      ellipsis: style.textOverflow,
      lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size,
      right: el.getBoundingClientRect().right,
      card: el.closest('section')!.getBoundingClientRect().right,
    };
  }, LONG_URL);

/** Records what the page writes to the clipboard: Firefox grants a test no clipboard permission. */
async function recordCopies(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { copied: string[] };
    w.copied = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void w.copied.push(text) },
    });
  });
}

/**
 * The base URL of this run, by the rule of siteOrigin() (apps/web/lib/site-url.ts). Written out
 * here, not imported, so the test does not take its expected address from the code under test.
 */
const baseUrl = () =>
  (process.env.NEXT_PUBLIC_BASE_URL?.trim() || 'https://crawlmouse.com').replace(/\/+$/, '');

// The last entry is what Copy writes for the address shown: the site page links to this run's own
// base URL, and Reports puts https:// before the address it shows.
for (const [name, path, address, copy, region, copied] of [
  [
    'site settings',
    SITE,
    (page: Page) =>
      page
        .getByRole('row', { name: /^Public link/ })
        .locator('td span')
        .first(),
    'Copy link',
    (page: Page) => page.getByRole('row', { name: /^Public link/ }),
    (shown: string) => `${baseUrl()}${shown.slice(shown.indexOf('/r/'))}`,
  ],
  [
    'Pro reports',
    REPORTS,
    (page: Page) => page.getByText(/^crawlmouse\.com\/r\//).first(),
    'Copy public link',
    (page: Page) => page.getByRole('region', { name: 'Public links' }),
    (shown: string) => `https://${shown}`,
  ],
] as const) {
  test(`a long address is one cut line at 390px and Copy takes all of it: ${name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await recordCopies(page);
    await openPreview(page, path);
    const el = address(page);
    const shown = (await el.textContent())!;
    expect(shown).toMatch(/^crawlmouse\.com\/r\/.+/);
    const full = copied(shown);
    const handle = (await el.elementHandle())!;

    const drawn = await lengthen(el);
    expect(drawn).toMatchObject({ cut: true, ellipsis: 'ellipsis', lines: 1 });
    expect(drawn.right).toBeLessThanOrEqual(drawn.card);
    expect(await handle.evaluate((e) => e.textContent)).toBe(LONG_URL);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);

    // The button's text to copy is the page's data, not what the cut line shows.
    await region(page).getByRole('button', { name: copy }).first().click();
    await expect(region(page).getByRole('status').first()).toHaveText('Copied');
    expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual([
      full,
    ]);
  });
}

test('a share link just made is one cut line at 390px and Copy takes all of it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await recordCopies(page);
  await openPreview(page, `${REPORTS}?share=1`);
  const code = page.locator('code', { hasText: '/s/' });
  const full = (await code.textContent())!;
  expect(full.length).toBeGreaterThan(60);
  expect(
    await code.evaluate((el) => ({
      cut: el.scrollWidth > el.clientWidth,
      ellipsis: getComputedStyle(el).textOverflow,
      oneLine: el.clientHeight < 2 * parseFloat(getComputedStyle(el).fontSize),
    })),
  ).toEqual({ cut: true, ellipsis: 'ellipsis', oneLine: true });
  const row = page.getByRole('row').filter({ has: code });
  await row.getByRole('button', { name: 'Copy share link' }).click();
  await expect(row.getByRole('status')).toHaveText('Copied');
  expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual([
    full,
  ]);
});

// The fixes table's paging controls (issue #572): under the table, in sight with nothing scrolled.
for (const width of WIDTHS) {
  for (const scheme of SCHEMES) {
    test(`fix paging is in sight under the table at ${width}px, ${scheme}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: HEIGHT[width] });
      await page.emulateMedia({ colorScheme: scheme });
      for (const [show, names] of [
        ['folded', ['Show the first 50']],
        ['page', ['Previous 50 fixes', 'Next 50 fixes']],
      ] as const) {
        await openPreview(page, `${SITE}?fixes=${show}`);
        const table = page.getByRole('table', { name: 'Fixes', exact: true });
        const row = page.locator('[data-v2-fix-paging]');
        await expect(row.getByRole('link')).toHaveCount(names.length);
        await expect(table.getByRole('link', { name: /50/ })).toHaveCount(0);
        const card = (await page.locator('#fixes').boundingBox())!;
        const box = (await row.boundingBox())!;
        // Full width, but for the card's own 1px edges.
        expect(box.width).toBeGreaterThanOrEqual(card.width - 2);
        for (const name of names) {
          const link = row.getByRole('link', { name, exact: true });
          const hit = await link.evaluate((el) => {
            el.scrollIntoView({ block: 'center', inline: 'nearest' });
            const r = el.getBoundingClientRect();
            const at = (x: number) => el.contains(document.elementFromPoint(x, r.y + r.height / 2));
            return { left: at(r.left + 2), right: at(r.right - 2), pageX: window.scrollX };
          });
          expect(hit, name).toEqual({ left: true, right: true, pageX: 0 });
        }
        if (show === 'folded') {
          const summary = table.getByRole('row', { name: /3,107 more/ });
          await expect(summary).toHaveCount(1);
          await expect(summary).not.toContainText('open');
        }
        await page.screenshot({
          path: testInfo.outputPath(`fix-paging-${show}-${width}-${scheme}.png`),
        });
      }
    });
  }
}

for (const width of WIDTHS) {
  for (const scheme of SCHEMES) {
    test(`pictures at ${width}px, ${scheme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: HEIGHT[width] });
      await page.emulateMedia({ colorScheme: scheme });
      for (const [name, path, part] of [
        ['alerts', ALERTS, page.getByRole('list', { name: 'Rules' })],
        ['site-link', SITE, page.getByRole('table', { name: 'Site settings' })],
        ['reports-link', REPORTS, page.getByRole('region', { name: 'Public links' })],
        [
          'share-link',
          `${REPORTS}?share=1`,
          page
            .getByRole('row')
            .filter({ has: page.locator('code') })
            .getByRole('cell')
            .last(),
        ],
      ] as const) {
        await openPreview(page, path);
        await expect(part).toBeVisible();
        // The fixture's public link fits its row on Reports: drawn with a long one.
        if (name === 'reports-link')
          await lengthen(part.getByText(/^crawlmouse\.com\/r\//).first());
        await part.screenshot({
          path: testInfo.outputPath(
            `${name}-${width}-${scheme}-${testInfo.project.use.browserName}.png`,
          ),
        });
      }
    });
  }
}
