import { test, expect, type Page } from './pw';
import { openPreview } from './pages';

/**
 * The account and audit screens, and every screen that uses the headline card (Reports too), between the phone and the desktop layouts (r6, CTO note 212). The
 * visual and layout suites draw 1280 and 390 only, so a column that fits at both could still squeeze
 * between them: on production at 1024, the Changes band's "1 change" took three lines, and at 800
 * one letter a line.
 *
 * At each width this reads the page's main content and fails on:
 * - a word broken across lines (a word's text spans more than one line box), the squeeze above;
 * - an element whose content runs past its own box (scrollWidth over clientWidth) where it clips;
 * - the page scrolling sideways;
 * - a headline card's short fact value (three words or fewer: "1 change", "Blocked") on more than one
 *   line: the production reading at 1024 broke "1 change" between its words, three lines tall.
 *
 * A "word" here is a run of three or more letters or digits. A line may end after a hyphen, a dot or
 * a slash ("Claude-|SearchBot", "example-|outfitter.com"): those are the browser's own break points
 * and read as wrapping, not squeezing. A break inside a run of letters ("cha|nge") is the defect.
 */
const WIDTHS = [768, 800, 900, 1024, 1100] as const;
const PAGES = [
  ['Changes', '/v2-preview/screens/changes-log'],
  ['Alerts', '/v2-preview/screens/alerts'],
  ['Pro dashboard', '/v2-preview/screens/dashboard-pro'],
  ['Pro dashboard, quiet', '/v2-preview/screens/dashboard-pro/quiet'],
  ['Dashboard', '/v2-preview/screens/dashboard'],
  ['Reports, Pro', '/v2-preview/screens/reports-pro'],
  ['Reports, Pro, a fix proven', '/v2-preview/screens/reports-pro/proof'],
  ['Result', '/v2-preview/screens/result'],
  ['Result, signed in', '/v2-preview/screens/result/challenged'],
  ['A tab', '/v2-preview/screens/segment/access'],
  ['Fix', '/v2-preview/screens/fix'],
] as const;

interface Reading {
  broken: string[];
  split: string[];
  clipped: string[];
  sideways: number;
}

async function read(page: Page): Promise<Reading> {
  return page.evaluate(() => {
    const root = document.querySelector('main') ?? document.body;
    const broken: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement!;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (el.closest('[data-v2-sr-only], svg')) continue;
      const text = n.textContent ?? '';
      for (const m of text.matchAll(/[\p{L}\p{N}]{3,}/gu)) {
        const r = document.createRange();
        r.setStart(n, m.index!);
        r.setEnd(n, m.index! + m[0].length);
        const tops = new Set(
          [...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top)),
        );
        if (tops.size > 1) broken.push(`${m[0]} (${el.tagName.toLowerCase()}.${el.className})`);
      }
    }
    const clipped = [...root.querySelectorAll<HTMLElement>('*')]
      .filter((el) => {
        const s = getComputedStyle(el);
        const clips = ['hidden', 'clip'].includes(s.overflowX);
        return (
          clips &&
          el.clientWidth > 0 &&
          el.scrollWidth > el.clientWidth + 1 &&
          !el.closest('[data-v2-sr-only]')
        );
      })
      .map(
        (el) =>
          `${el.tagName.toLowerCase()}.${el.className}: ${el.scrollWidth} > ${el.clientWidth}`,
      );
    const split = [...root.querySelectorAll<HTMLElement>('[data-v2-fact-value]')]
      .filter((el) => (el.textContent ?? '').trim().split(/\s+/).length <= 3)
      .filter((el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        const tops = new Set(
          [...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top)),
        );
        return tops.size > 1;
      })
      .map((el) => (el.textContent ?? '').trim());
    return {
      broken,
      split,
      clipped,
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

/**
 * The squeeze is reached wherever the card's side-by-side fact column falls under label plus value,
 * and that width moves with the label's length, so checking chosen widths misses it (Q1 214: on r6's
 * first head it passed 768-1100 and failed at 1180, 1280 and 1366). This sweeps the window from 391 to
 * 1440 in 10px steps, plus 1180, 1280 and 1366, and renames each fact's label to a host of each length
 * first: production's fixme.lab.crawlmouse.com (24 characters, CTO 213) and a 32-character one. Neither
 * has a hyphen, so neither offers the browser a break point.
 *
 * The label is a host and may wrap or break; the value beside it, three words or fewer, may not.
 * A fixture row was not used: a new site in the shared fixture would redraw every screen listing sites.
 */
const HOSTS = ['fixme.lab.crawlmouse.com', 'fixme.staging.lab.crawlmouse.com'] as const;
const SWEEP = [
  ...new Set([
    ...Array.from({ length: Math.floor((1440 - 391) / 10) + 1 }, (_, i) => 391 + i * 10),
    1180,
    1280,
    1366,
    1440,
  ]),
].sort((a, b) => a - b);
const FACT_PAGES = PAGES.filter(([n]) => /Changes|Alerts|Pro dashboard|Reports/.test(n));

async function renameLabels(page: Page, host: string): Promise<number> {
  return page.evaluate((h) => {
    const labels = [...document.querySelectorAll('[data-v2-fact-value]')]
      .map((v) => v.previousElementSibling)
      .filter((l): l is Element => l !== null);
    for (const l of labels) l.textContent = h;
    return labels.length;
  }, host);
}

for (const width of WIDTHS) {
  test.describe(`between phone and desktop at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });
    for (const [name, path] of PAGES) {
      test(`${name}: no word broken across lines, nothing clipped, no sideways scroll`, async ({
        page,
      }) => {
        await openPreview(page, path);
        const r = await read(page);
        expect(r.broken, `${name} at ${width}: words broken across lines`).toEqual([]);
        expect(r.split, `${name} at ${width}: short fact values on more than one line`).toEqual([]);
        expect(r.clipped, `${name} at ${width}: content clipped`).toEqual([]);
        expect(r.sideways).toBeLessThanOrEqual(0);
      });
    }
  });
}

test.describe('headline-card facts, every width from 391 to 1440', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  for (const [name, path] of FACT_PAGES) {
    for (const host of HOSTS) {
      test(`${name}, a ${host.length}-character site name: no short value wraps`, async ({
        page,
      }) => {
        test.setTimeout(120_000);
        await openPreview(page, path);
        expect(await renameLabels(page, host), 'facts on this screen').toBeGreaterThan(0);
        const failures: string[] = [];
        for (const w of SWEEP) {
          await page.setViewportSize({ width: w, height: 900 });
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
          const r = await read(page);
          for (const v of r.split) failures.push(`${w}px: "${v}" on more than one line`);
          if (r.sideways > 0) failures.push(`${w}px: scrolls sideways by ${r.sideways}px`);
        }
        expect(failures).toEqual([]);
      });
    }
  }
});
