import { test, expect, type Page } from './pw';
import { openPreview } from './pages';

/**
 * The audit header on a phone (r5, Q1 notes 206 and 208, option C). Re-run is an action, and the
 * owner's ruling of 2026-11-08 shows every action at every width, so it is never hidden here, unlike
 * d1/092's `.hide-s`. At 459px and below the logo has its own row and the actions share one row
 * under it; the share button reads "Share" there, its accessible name still "Share with client".
 * Below 340px a signed-in action row may take a second line: planned, nothing hidden. From 460px up
 * the actions sit beside the logo when they fit, else on the row under it.
 *
 * Result is signed out and Result, withheld is signed in; fix and map carry the short "Share".
 */
const PAGES = [
  ['Result, signed out', '/v2-preview/screens/result'],
  ['A tab', '/v2-preview/screens/segment/access'],
  ['Result, signed in', '/v2-preview/screens/result/challenged'],
  ['Fix', '/v2-preview/screens/fix'],
  ['Map', '/v2-preview/screens/map'],
] as const;
const WIDTHS = [320, 390, 459, 600, 760] as const;

async function readBar(page: Page) {
  return page.evaluate(() => {
    const header = document.querySelector('[data-v2-shell] > header') as HTMLElement;
    const brand = header.querySelector('a') as HTMLElement;
    const shown = [...header.querySelectorAll<HTMLElement>('a, button')].filter(
      (e) => e !== brand && e.getClientRects().length > 0,
    );
    const box = (e: HTMLElement) => e.getBoundingClientRect();
    return {
      height: Math.round(box(header).height),
      brandTop: Math.round(box(brand).top),
      tops: [...new Set(shown.map((e) => Math.round(box(e).top)))],
      labels: shown.map((e) => e.textContent!.trim()),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      rightmost: Math.max(...shown.map((e) => box(e).right)),
    };
  });
}

for (const width of WIDTHS) {
  test.describe(`the audit header at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    for (const [name, path] of PAGES) {
      test(`${name}: Re-run shown, actions on one row, nothing past the edge`, async ({ page }) => {
        await openPreview(page, path);
        const bar = await readBar(page);
        expect(bar.labels).toContain('Re-run, free');
        expect(bar.tops.length, `${name}: the actions' rows`).toBeLessThanOrEqual(
          width < 340 ? 2 : 1,
        );
        expect(bar.overflow).toBeLessThanOrEqual(0);
        expect(bar.rightmost).toBeLessThanOrEqual(width);
        if (width <= 459) expect(Math.min(...bar.tops)).toBeGreaterThan(bar.brandTop);
        const share = page.locator('[data-v2-shell] > header a', { hasText: /^Share/ });
        await expect(share).toHaveCount(1);
        if (name.startsWith('Result')) {
          await expect(share).toHaveAccessibleName('Share with client');
          // "Share" alone is 65px wide; "Share with client" is 138px.
          const w = (await share.boundingBox())!.width;
          if (width <= 459) expect(w).toBeLessThan(100);
          else expect(w).toBeGreaterThan(100);
        }
      });
    }

    test('signed in and signed out headers are the same height', async ({ browser }) => {
      test.skip(width < 340, 'below 340px a signed-in action row may take a second line (Q1 208)');
      const read = async (path: string) => {
        const page = await browser.newPage({ viewport: { width, height: 844 } });
        await openPreview(page, path);
        const h = (await readBar(page)).height;
        await page.close();
        return h;
      };
      expect(await read(PAGES[1][1])).toBe(await read(PAGES[0][1]));
    });
  });
}
