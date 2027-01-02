import { test, expect, type Page } from './pw';
import { openPreview } from './pages';
import { hostSegments } from '../../apps/web/lib/v2/host-breaks';

/**
 * The Pro dashboard's Sites table with names as long as real ones. The fixture's are short, so the
 * table fitted here while an account's three "robots-flip.lab.crawlmouse.com" names scrolled it
 * sideways inside its card at about 1009px, with "Thu 7 Jan, 06:45 EST" on four lines.
 *
 * With the menu beside it: the table is no wider than its card, a next check is on
 * two lines at most, and its time is not parted from its zone.
 */
const HOSTS = [
  'robots-flip.lab.crawlmouse.com',
  'fixme.lab.crawlmouse.com',
  'redirect-chains.lab.crawlmouse.com',
  'staging.example-outfitter.dev',
];

async function rename(page: Page) {
  const names = HOSTS.map(hostSegments);
  await page.evaluate((hosts) => {
    const links = document.querySelectorAll('[role="rowheader"] a');
    links.forEach((a, i) => {
      a.replaceChildren(
        ...hosts[i % hosts.length]!.flatMap((s, k) => [
          ...(k ? [document.createElement('wbr')] : []),
          s,
        ]),
      );
    });
  }, names);
}

/** The menu stands beside the page from a 1024px window, where a scrollbar leaves the page 1009px. */
const CASES: [name: string, width: number, scrollbar: number][] = [
  ['1024, less a scrollbar', 1024, 15],
  ['1024', 1024, 0],
  ['1180', 1180, 0],
  ['1280', 1280, 0],
  ['1440', 1440, 0],
];

const measure = (page: Page) =>
  page.evaluate(() => {
    const table = document.querySelector('table[aria-label="Watched sites"]')!;
    const region = table.parentElement!;
    const lines = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    };
    const next = [...table.querySelectorAll('[data-v2-next-check]')];
    return {
      over: region.scrollWidth - region.clientWidth,
      hosts: [...table.querySelectorAll('[role="rowheader"] a')].map(lines),
      next: next.map(lines),
      times: next.flatMap((n) => [...n.querySelectorAll('span')].map(lines)),
      page: document.documentElement.scrollWidth - window.innerWidth,
    };
  });

for (const [name, width, scrollbar] of CASES)
  test(`the Sites table fits its card at ${name} with long names`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openPreview(page, '/v2-preview/screens/dashboard-pro');
    await rename(page);
    if (scrollbar)
      await page.addStyleTag({ content: `html { padding-inline-end: ${scrollbar}px }` });
    const m = await measure(page);
    expect(m.hosts.length).toBeGreaterThan(3);
    expect(m.over, 'the table scrolls inside its card').toBeLessThanOrEqual(0);
    expect(
      m.hosts[0],
      'robots-flip.lab.crawlmouse.com takes at most two lines',
    ).toBeLessThanOrEqual(2);
    expect(Math.max(...m.hosts), 'a name takes at most three lines').toBeLessThanOrEqual(3);
    expect(Math.max(...m.next), 'a next check takes at most two lines').toBeLessThanOrEqual(2);
    expect(Math.max(...m.times), 'a day or a time is broken').toBe(1);
    expect(m.page).toBeLessThanOrEqual(0);
  });
