import { test, expect, type Page } from './pw';
import { KEPT_PAGES, SCHEMES, fitViewportToPage, openPreview, settleScrollEdges } from './pages';
import { EXTRA_WIDTHS, PHASE_1B_SLUGS, SUBPROCESSORS_SCROLL } from './kept-native';

/**
 * Issue #425 (Phase 1b): the checker, status, legal, crawler and takedown pages, drawn natively on
 * v2. Each is checked through its kept preview (`/kept-preview/<slug>`), which `kept-preview.test.tsx`
 * holds equal to the served target.
 *
 * Baselines at the four widths visual.spec.ts does not draw (800, 1024, 1180, 1440; it draws 1280
 * and 390), light and dark, as blog-v2.spec.ts draws Phase 1a's (issue #424). Baselines are drawn
 * by CI's visual-shard jobs (README.md, "Update a baseline on purpose").
 *
 * Fonts and weights are fonts.spec.ts's; canvas and v1 faces are safety-net.spec.ts's.
 */

const NATIVE_PAGES = KEPT_PAGES.filter((p) =>
  (PHASE_1B_SLUGS as readonly string[]).includes(p.slug),
);

const HEIGHT = 900;

/** The footer's year, pinned as visual.spec.ts pins it, so a baseline does not move on 1 January. */
async function pinYear(page: Page) {
  await page.evaluate(() => {
    document.querySelectorAll('[data-v2-year]').forEach((el) => {
      el.textContent = '2026';
    });
  });
}

for (const width of EXTRA_WIDTHS) {
  for (const colorScheme of SCHEMES) {
    test.describe(`kept native v2 ${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: HEIGHT }, colorScheme });
      for (const p of NATIVE_PAGES) {
        test(`${p.name}, in the v2 shell`, async ({ page }) => {
          await openPreview(page, p.v2);
          // A table that scrolls at this width is drawn with its edge shade, as the reader sees it.
          if (p.slug === 'subprocessors') await settleScrollEdges(page, SUBPROCESSORS_SCROLL);
          await pinYear(page);
          await fitViewportToPage(page);
          await expect(page).toHaveScreenshot(`kept-${p.slug}-v2-${width}-${colorScheme}.png`);
        });
      }
    });
  }
}
