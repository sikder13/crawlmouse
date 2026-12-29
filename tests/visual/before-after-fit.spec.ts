import { test, expect, type Page } from './pw';
import { openPreview } from './pages';

/**
 * A client's before-and-after page on a phone (#541): its tables scrolled sideways at 390px and cut
 * the Proof and Status columns off at the card's edge. Below 760px each row is stacked, so no table
 * is wider than its card and each value, link and pill lies whole inside it, under its column's name.
 * A fix title carries a crawled URL, so the rows are also measured with a long one that has no space.
 */
const PATHS = [
  '/v2-preview/screens/agency/client/before-after',
  '/v2-preview/screens/agency/client/before-after/one-check',
  '/v2-preview/screens/agency/client/before-after/paged',
];
const TITLES: Record<string, string> = {
  'as the fixture holds them': '',
  'a long crawled URL': `https://example.com/${'%E3%81%82'.repeat(14)}`,
};
/** The longest status a fix can have (lib/v2/copy/client-before-after.ts). */
const LONGEST_STATUS = 'marked done, not verified';

const measure = (page: Page, title: string, status: string) =>
  page.locator('main table').evaluateAll(
    (tables, [extra, longest]) => {
      if (extra)
        for (const name of tables.flatMap((t) => [...t.querySelectorAll('tbody th > span')]))
          name.append(` ${extra}`);
      for (const t of tables.filter((x) => x.getAttribute('aria-label') === 'Open findings'))
        for (const pill of t.querySelectorAll('tbody [data-v2-pill]'))
          pill.lastChild!.textContent = longest!;
      return tables.map((t) => {
        const region = t.parentElement!;
        const edge = region.getBoundingClientRect();
        const drawn = [...t.querySelectorAll('tbody :is(th, td), tbody :is(th, td) *')].filter(
          (el) => el.getBoundingClientRect().width > 0,
        );
        return {
          label: t.getAttribute('aria-label'),
          inside: region.scrollWidth,
          outside: region.clientWidth,
          cut: drawn
            .filter((el) => {
              const b = el.getBoundingClientRect();
              return b.left < edge.left - 0.5 || b.right > edge.right + 0.5;
            })
            .map((el) => (el.textContent ?? '').trim()),
          names: [...t.querySelectorAll<HTMLElement>('tbody tr:first-child td > [aria-hidden]')]
            .filter((el) => el.offsetWidth > 0)
            .map((el) => el.innerText),
        };
      });
    },
    [title, status],
  );

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`390px ${colorScheme}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, colorScheme });
    for (const path of PATHS) {
      for (const [name, title] of Object.entries(TITLES)) {
        test(`${path} shows every cell whole, with ${name}`, async ({ page }) => {
          await openPreview(page, path);
          const tables = await measure(page, title, LONGEST_STATUS);
          expect(tables.length).toBe(path.endsWith('one-check') ? 2 : 3);
          for (const t of tables) {
            expect(t.inside, `${t.label}: wider than its card`).toBeLessThanOrEqual(t.outside);
            expect(t.cut, `${t.label}: cut off at the card's edge`).toEqual([]);
          }
          const names = Object.fromEntries(tables.map((t) => [t.label, t.names]));
          expect(names['Open findings']).toEqual(['First found', 'Status']);
          if (!path.endsWith('one-check')) {
            expect(names['Fixed findings']).toEqual(['First found', 'Verified']);
            // The Proof link says its column's name itself.
            await expect(page.getByRole('cell').getByRole('link', { name: 'Proof' })).toBeVisible();
          }
          const wider = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          );
          expect(wider, 'the page scrolls sideways').toBeLessThanOrEqual(0);
        });
      }
    }
  });
}

test('at 1280px the tables keep their columns, and draw no name in a cell', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openPreview(page, PATHS[0]!);
  for (const t of await measure(page, '', '')) {
    expect(t.names, `${t.label}`).toEqual([]);
    expect(t.inside).toBeLessThanOrEqual(t.outside);
  }
  await expect(page.getByRole('columnheader', { name: 'Proof' })).toBeVisible();
});
