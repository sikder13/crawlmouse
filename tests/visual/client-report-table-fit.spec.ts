import { test, expect } from './pw';
import { openPreview } from './pages';

/**
 * R-1 re-audit: the share page's tables at 390 and 1280, light and dark.
 *
 * At 390 the "Fixes shipped since the last report" table first squeezed each column to its longest
 * word, drawing "Date verified" as "Dat / veri / fied". A 112px cell minimum then pushed the last
 * column of three-column tables past the card's edge, where the scroll region cut it with no sign
 * that it scrolls (CI run 50352771133: "Score" read "Sc", "AI readability" read "AI").
 *
 * For each table on these previews this checks four things. No word is drawn across two lines. No
 * cell's text is wider than its cell. Every piece of a cell's text lies inside its cell and inside
 * the visible box of its scroll region, the region's own box with nothing scrolled, so no header or
 * value is cut or hidden past the edge. A region that scrolls is in the tab order.
 */
const PATHS = [
  '/v2-preview/screens/proof/baseline',
  '/v2-preview/screens/proof/client-report',
  '/v2-preview/screens/proof/client-report/fixes',
];
/** The fixes table and the trend table, by their captions (lib/v2/reports/client-report-doc.ts). */
const FIXES = 'Each confirmed by a re-check';
const TREND = /^The last \d+ checks, oldest first$/;

for (const width of [390, 1280]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 900 }, colorScheme });

      for (const path of PATHS) {
        test(`the share page's tables show every cell whole: ${path}`, async ({ page }) => {
          await openPreview(page, path);
          const tables = await page.locator('main table').evaluateAll((all) =>
            all.map((t) => {
              const label = t.getAttribute('aria-label') ?? '';
              const region = t.closest('[data-v2-scroll-region]') as HTMLElement | null;
              if (region) region.scrollLeft = 0;
              const box = (region ?? t).getBoundingClientRect();
              const visible = {
                left: box.left + (region?.clientLeft ?? 0),
                right: box.left + (region?.clientLeft ?? 0) + (region?.clientWidth ?? box.width),
                top: box.top,
                bottom: box.bottom,
              };
              const inside = (
                r: DOMRect,
                b: { left: number; right: number; top: number; bottom: number },
              ) =>
                r.left >= b.left - 0.5 &&
                r.right <= b.right + 0.5 &&
                r.top >= b.top - 0.5 &&
                r.bottom <= b.bottom + 0.5;

              // A word is split when a range over it lies on more than one line. A token ends at a
              // space, a hyphen or a slash, where a line may break between words.
              const split: string[] = [];
              // Text drawn outside its cell or outside the region's visible box: cut or hidden.
              const cut: string[] = [];
              const walker = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
              for (let n = walker.nextNode(); n; n = walker.nextNode()) {
                const value = n.nodeValue ?? '';
                const cell = n.parentElement?.closest('th, td');
                if (!cell || value.trim() === '') continue;
                const cellBox = cell.getBoundingClientRect();
                for (const m of value.matchAll(/[^\s\-/]+/g)) {
                  const range = document.createRange();
                  range.setStart(n, m.index!);
                  range.setEnd(n, m.index! + m[0].length);
                  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0);
                  if (new Set(rects.map((r) => Math.round(r.top))).size > 1) split.push(m[0]);
                  if (rects.some((r) => !inside(r, cellBox) || !inside(r, visible))) {
                    cut.push(`${cell.tagName.toLowerCase()} "${value.trim()}": "${m[0]}"`);
                  }
                }
              }
              const overflowing = Array.from(t.querySelectorAll('th, td'))
                .filter((c) => c.scrollWidth > c.clientWidth + 1)
                .map((c) => (c.textContent ?? '').trim());
              return {
                label,
                split,
                cut,
                overflowing,
                scrolls: region ? region.scrollWidth > region.clientWidth + 1 : false,
                tabbable: region?.getAttribute('tabindex') === '0',
              };
            }),
          );
          const labels = tables.map((t) => t.label);
          expect(tables.length, 'the page draws a table').toBeGreaterThan(0);
          if (path.includes('client-report')) {
            expect(labels, 'the trend table is drawn').toContainEqual(expect.stringMatching(TREND));
          }
          if (path.endsWith('/fixes')) expect(labels, 'the fixes table is drawn').toContain(FIXES);
          for (const t of tables) {
            expect(t.split, `${t.label}: words drawn across two lines`).toEqual([]);
            expect(t.overflowing, `${t.label}: cells whose text is wider than the cell`).toEqual(
              [],
            );
            expect(t.cut, `${t.label}: text cut off or outside its visible region`).toEqual([]);
            if (t.scrolls)
              expect(t.tabbable, `${t.label}: its scroll region takes focus`).toBe(true);
          }
        });
      }
    });
  }
}
