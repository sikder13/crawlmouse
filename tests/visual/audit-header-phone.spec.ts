import { test, expect, type Page } from './pw';
import { openPreview } from './pages';

/**
 * The audit header on a phone (r5, Q1 notes 205 and 206, fallback F1). d1/092's header hides
 * "Re-run, free" at 760px and below (`.hide-s`); the page body keeps its own re-run where re-running
 * is the page's job. At 459px and below the header is two planned rows, the logo and then one row of
 * actions; from 460px to 760px it is one row. Never a third row, and the same height signed in
 * (Dashboard) and signed out (Log in), so nothing jumps on sign-in.
 *
 * Result is signed out and Result, withheld is signed in; fix and map carry the short "Share".
 */
const PAGES = [
  ['Result, signed out', '/v2-preview/screens/result'],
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
      test(`${name}: Re-run hidden, actions on one row, nothing past the edge`, async ({
        page,
      }) => {
        await openPreview(page, path);
        const bar = await readBar(page);
        expect(bar.labels).not.toContain('Re-run, free');
        expect(bar.tops, `${name}: the actions sit on one row`).toHaveLength(1);
        expect(bar.overflow).toBeLessThanOrEqual(0);
        expect(bar.rightmost).toBeLessThanOrEqual(width);
        if (width <= 459) expect(bar.tops[0]).toBeGreaterThan(bar.brandTop);
        else expect(Math.abs(bar.tops[0]! - bar.brandTop)).toBeLessThan(20);
      });
    }

    test('signed in and signed out headers are the same height', async ({ browser }) => {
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
