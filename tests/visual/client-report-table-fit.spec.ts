import { test, expect } from './pw';
import { openPreview } from './pages';

/**
 * R-1 re-audit: at 390 the share page's "Fixes shipped since the last report" table squeezed each
 * column to its longest word. The fix title was drawn a word a line, and the date column was cut
 * at the card's edge, so "Date verified" read as "Dat / veri / fied". On a phone a column keeps a
 * readable width (ProofScreen.module.css, `.tableWrap th, .tableWrap td`), a line breaks only
 * between words, and a table too wide for its card scrolls in its own region.
 *
 * For each table on the client report's share-page previews, at each width, this checks three
 * things. No word is drawn across two lines. A cell is at least 112px of text on a phone. A region
 * that scrolls is in the tab order, so a keyboard reader can scroll it.
 */
const PATHS = [
  '/v2-preview/screens/proof/client-report',
  '/v2-preview/screens/proof/client-report/fixes',
];
/** The fixes table and the trend table, by their captions (lib/v2/reports/client-report-doc.ts). */
const FIXES = 'Each confirmed by a re-check';
const TREND = /^The last \d+ checks, oldest first$/;

for (const width of [390, 1280]) {
  for (const path of PATHS) {
    test(`the client report's tables keep whole words at ${width}: ${path}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openPreview(page, path);
      const tables = await page.locator('main table').evaluateAll((all) =>
        all.map((t) => {
          // A word is split when a range over it lies on more than one line. A token ends at a
          // space, a hyphen or a slash, where a line may break between words.
          const split: string[] = [];
          const walker = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const value = n.nodeValue ?? '';
            for (const m of value.matchAll(/[^\s\-/]+/g)) {
              const range = document.createRange();
              range.setStart(n, m.index!);
              range.setEnd(n, m.index! + m[0].length);
              const lines = new Set(
                Array.from(range.getClientRects())
                  .filter((r) => r.width > 0)
                  .map((r) => Math.round(r.top)),
              );
              if (lines.size > 1) split.push(m[0]);
            }
          }
          const cells = Array.from(t.querySelectorAll('th, td')).map((c) => {
            const s = getComputedStyle(c);
            return c.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
          });
          const region = t.closest('[data-v2-scroll-region]') as HTMLElement | null;
          return {
            label: t.getAttribute('aria-label') ?? '',
            split,
            narrowest: Math.min(...cells),
            scrolls: region ? region.scrollWidth > region.clientWidth + 1 : false,
            tabbable: region?.getAttribute('tabindex') === '0',
          };
        }),
      );
      const labels = tables.map((t) => t.label);
      expect(labels, 'the trend table is drawn').toContainEqual(expect.stringMatching(TREND));
      if (path.endsWith('/fixes')) expect(labels, 'the fixes table is drawn').toContain(FIXES);
      for (const t of tables) {
        expect(t.split, `${t.label}: words drawn across two lines`).toEqual([]);
        if (width === 390) {
          expect(t.narrowest, `${t.label}: the narrowest cell's text width`).toBeGreaterThanOrEqual(
            111.5,
          );
        }
        if (t.scrolls) expect(t.tabbable, `${t.label}: its scroll region takes focus`).toBe(true);
      }
    });
  }
}
