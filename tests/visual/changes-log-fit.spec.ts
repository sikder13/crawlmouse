import { test, expect, type Page } from './pw';
import { openPreview } from './pages';

/**
 * F-100: the account's Changes page fits a desktop window. Since r5 it is the approved file's list
 * (d1/research/v2-changes.html), not a table: no row may be wider than the card it sits in, and each
 * row's link stays on screen without scrolling sideways. A fix title carries a crawled URL and a
 * notice a Slack channel, so the rows are also measured with long strings that hold no space, of the
 * shapes that broke the layout.
 */
const LOG = '/v2-preview/screens/changes-log';

const UNBROKEN: Record<string, string> = {
  'as the fixture holds them': '',
  'a percent-encoded URL': `https://example.com/${'%E3%81%82'.repeat(14)}`,
  'an underscored URL': `https://example.com/${'long_path_name_'.repeat(6)}`,
  'a query string': `https://example.com/p?${'utm_source=newsletter&'.repeat(4)}`,
  'a long Slack channel': `#${'c'.repeat(46)}`,
};

async function measure(page: Page, text: string) {
  return page.evaluate((extra) => {
    const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-v2-change-row]'));
    if (extra)
      for (const r of rows) for (const t of r.querySelectorAll('b, span')) t.append(` ${extra}`);
    const card = rows[0]!.closest('section')!.parentElement!;
    return {
      rows: rows.length,
      card: card.getBoundingClientRect().right,
      widest: Math.max(...rows.map((r) => r.getBoundingClientRect().right)),
      page: document.documentElement.scrollWidth - window.innerWidth,
    };
  }, text);
}

for (const width of [1280, 1440]) {
  for (const [name, text] of Object.entries(UNBROKEN)) {
    test(`the Changes list fits at ${width}, with ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openPreview(page, LOG);
      const m = await measure(page, text);
      expect(m.rows).toBeGreaterThan(0);
      expect(m.widest, `rows end at ${m.widest}px, the card at ${m.card}px`).toBeLessThanOrEqual(
        m.card + 0.5,
      );
      expect(m.page).toBeLessThanOrEqual(0);
      const links = page.locator('[data-v2-change-row] > a');
      for (let i = 0; i < (await links.count()); i++) {
        const box = (await links.nth(i).boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
    });
  }
}
