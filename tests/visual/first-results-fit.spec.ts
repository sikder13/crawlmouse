import { test, expect, type Locator } from './pw';
import { SCHEMES, fitViewportToPage, openPreview } from './pages';

/**
 * S-643: the running audit's first results and email request at the screen gate's six widths, light and
 * dark. The heading and the counts come first, then the card, the request and the map; the page does not
 * scroll sideways, the crawler table is whole in its frame, a phone draws each crawler as one compact
 * row, the controls are 44px, and the screen has one email form. Each page is kept as `<width>-<scheme>.png`
 * in the run's output folder, for review; none is a baseline.
 */
const SCREEN = '/v2-preview/screens/crawl/first-results';

interface Box {
  top: number;
  bottom: number;
}

const COLUMNS = ['AI crawler', 'What it is for', 'Your robots.txt says', 'How it was seen'];

/** Drawn at a size a reader sees: text read and not drawn is in a 1px box. */
const drawn = (cells: Locator) =>
  cells.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width > 1));

/** A phone: the name, its pill at the end of the same line, and what it is for under the name. */
async function compactRows(card: Locator) {
  expect(await drawn(card.locator('thead')), 'the column names are not drawn').toEqual([false]);
  const rows = await card.locator('tbody tr').evaluateAll((trs) =>
    trs.map((tr) => {
      const [name, use, said, seen] = [...tr.children] as HTMLElement[];
      const text = (el: HTMLElement) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect();
      };
      const pill = said!.querySelector('[data-v2-pill]')!.getBoundingClientRect();
      const [n, u] = [text(name!), text(use!)];
      return {
        height: tr.getBoundingClientRect().height,
        gap: pill.left - n.right,
        apart: Math.abs((pill.top + pill.bottom) / 2 - (n.top + n.bottom) / 2),
        pillFromEnd: tr.getBoundingClientRect().right - pill.right,
        under: u.top - n.bottom,
        startsWithName: Math.abs(u.left - n.left),
        smaller:
          parseFloat(getComputedStyle(name!).fontSize) -
          parseFloat(getComputedStyle(use!).fontSize),
        seen: seen!.getBoundingClientRect().width,
        // The names of the columns, were a row to draw them.
        words: tr.innerText,
      };
    }),
  );
  expect(rows).toHaveLength(6);
  for (const r of rows) {
    expect(r.gap, 'the name is left of the pill').toBeGreaterThan(0);
    expect(r.apart, 'on the same line').toBeLessThan(4);
    expect(r.pillFromEnd, 'the pill ends the row').toBeLessThan(1);
    expect(r.under, 'what it is for is under the name').toBeGreaterThanOrEqual(0);
    expect(r.startsWithName).toBeLessThan(1);
    expect(r.smaller, 'in smaller type').toBeGreaterThan(0);
    expect(r.seen, 'how it was seen is read, not drawn').toBeLessThanOrEqual(1);
    for (const name of COLUMNS) expect(r.words).not.toContain(name);
    expect(r.height, 'a compact row').toBeLessThan(80);
  }
}

/** Every other width: the four columns, their names drawn, and every cell of every row. */
async function wholeTable(card: Locator) {
  await expect(card.locator('thead th')).toHaveText(COLUMNS);
  expect(await drawn(card.locator('thead th'))).toEqual(COLUMNS.map(() => true));
  expect(await drawn(card.locator('tbody tr > *'))).toEqual(Array(24).fill(true));
}

for (const width of [390, 768, 1024, 1280, 1440, 1920]) {
  for (const colorScheme of SCHEMES) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 900 }, colorScheme });

      test('the first results and the email request fit', async ({ page }, info) => {
        await openPreview(page, SCREEN);
        const card = page.locator('[data-v2-first-results]');
        const request = page.locator('[data-v2-long-audit]');
        await expect(card).toBeVisible();
        await expect(request).toBeVisible();
        await fitViewportToPage(page);
        await page.screenshot({ path: info.outputPath(`${width}-${colorScheme}.png`) });

        const wide = await page.evaluate(() => {
          const root = document.documentElement;
          return root.scrollWidth - root.clientWidth;
        });
        expect(wide, 'the page does not scroll sideways').toBe(0);
        const table = await card
          .locator('table')
          .evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth);
        expect(table, 'the table fits its frame').toBeLessThanOrEqual(0);
        const row = card.locator('tbody tr').first();
        expect(await row.evaluate((r) => getComputedStyle(r).display)).toBe(
          width === 390 ? 'flex' : 'table-row',
        );
        const declared = card.getByText('Declared by your robots.txt', { exact: true });
        await expect(declared).toHaveCount(1);
        if (width === 390) {
          await expect(declared).toBeVisible();
          await compactRows(card);
        } else {
          await expect(declared).toBeHidden();
          await wholeTable(card);
        }

        const tops = await page.evaluate(() =>
          [
            '[data-v2-running] h1',
            '[data-v2-count="pages"]',
            '[data-v2-first-results]',
            '[data-v2-long-audit]',
            '[data-v2-map-place]',
          ].map((sel) => {
            const { top, bottom } = document.querySelector(sel)!.getBoundingClientRect();
            return { top, bottom };
          }),
        );
        const [heading, counts, first, email, map] = tops as [Box, Box, Box, Box, Box];
        expect(first.top, 'the card is under the heading').toBeGreaterThanOrEqual(heading.bottom);
        expect(first.top, 'the card is under the counts').toBeGreaterThanOrEqual(counts.bottom);
        expect(email.top, 'the request is under the card').toBeGreaterThanOrEqual(first.bottom);
        expect(map.top, 'the map is under the request').toBeGreaterThanOrEqual(email.bottom);
        const under = await card
          .locator('tbody tr:last-child > *')
          .evaluateAll((cells) => cells.map((c) => getComputedStyle(c).borderBottomWidth));
        expect(new Set(under), 'no cell of the last row has a line under it').toEqual(
          new Set(['0px']),
        );
        for (const control of [request.locator('input'), request.locator('button')]) {
          expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        await expect(page.locator('input[name="email"]:visible')).toHaveCount(1);
        const box = (await card.boundingBox())!;
        expect(box.width, 'the card keeps to the content column').toBeLessThanOrEqual(1280);
      });
    });
  }
}
