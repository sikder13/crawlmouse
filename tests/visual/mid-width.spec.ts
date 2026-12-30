import { test, expect, type Page } from './pw';
import { openPreview } from './pages';
import { hostSegments } from '../../apps/web/lib/v2/host-breaks';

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
  ['Timeline', '/v2-preview/screens/timeline'],
  ['Alerts', '/v2-preview/screens/alerts'],
  ['Incidents', '/v2-preview/screens/incidents'],
  ['One incident', '/v2-preview/screens/incidents/incident'],
  ['The rules', '/v2-preview/screens/incidents/rules'],
  ['The sent log', '/v2-preview/screens/incidents/sent'],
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
 * first head it passed 768-1100 and failed at 1180, 1280 and 1366). This sweeps the window from 320 to
 * 1600 in 10px steps, plus 1180, 1280, 1366 and 1440, and renames each fact's label to a host first:
 * production's fixme.lab.crawlmouse.com (24 characters, CTO 213), 31 with no break point at all, 32
 * with dots, and 35 with hyphens.
 *
 * The rename builds the label the way the card does, from `hostSegments`, so a change to where the
 * card lets a host break reaches this test too.
 *
 * Per fact row, at every width:
 * - the value (three words or fewer) is on one line (Q1 214);
 * - the label wraps only when label and value cannot share a line, with or without a note under the
 *   row (Q1 215 a);
 * - the label breaks inside a segment only when that segment is wider than the label's column
 *   (Q1 215 b: "crawlmouse.c|om");
 * - the page does not scroll sideways.
 * A fixture row was not used: a new site in the shared fixture would redraw every screen listing sites.
 */
const HOSTS = [
  'fixme.lab.crawlmouse.com',
  'fixmestaginglabcrawlmousecomxyz',
  'fixme.staging.lab.crawlmouse.com',
  'fixme-staging.lab-eu.crawlmouse.com',
] as const;
const SWEEP = [
  ...new Set([
    ...Array.from({ length: (1600 - 320) / 10 + 1 }, (_, i) => 320 + i * 10),
    1180,
    1280,
    1366,
    1440,
  ]),
].sort((a, b) => a - b);
const FACT_PAGES = PAGES.filter(([n]) => /Changes|Alerts|Pro dashboard|Reports/.test(n));

async function renameLabels(page: Page, host: string): Promise<number> {
  return page.evaluate((segs) => {
    const labels = [...document.querySelectorAll('[data-v2-fact-value]')]
      .map((v) => v.previousElementSibling)
      .filter((l): l is Element => l !== null);
    for (const l of labels) {
      l.replaceChildren();
      segs.forEach((seg, i) => {
        if (i > 0) l.append(document.createElement('wbr'));
        l.append(document.createTextNode(seg));
      });
    }
    return labels.length;
  }, hostSegments(host));
}

/** Every failure of the four rules above, as "what: where" strings. */
async function readFacts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    // A word's width as the layout sees it: a hidden one-line span with the element's own text
    // styles, letter-spacing and font features included (a canvas measure leaves those out).
    const natural = (el: Element, text: string) => {
      const cs = getComputedStyle(el);
      const probe = document.createElement('span');
      for (const p of [
        'font',
        'letter-spacing',
        'word-spacing',
        'font-feature-settings',
        'font-variant-numeric',
        'font-kerning',
        'text-transform',
      ])
        probe.style.setProperty(p, cs.getPropertyValue(p));
      Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre' });
      probe.textContent = text;
      document.body.append(probe);
      const w = probe.getBoundingClientRect().width;
      probe.remove();
      return w;
    };
    const lines = (node: Node) => {
      const r = document.createRange();
      r.selectNodeContents(node);
      return new Set(
        [...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top)),
      ).size;
    };
    for (const v of document.querySelectorAll<HTMLElement>('[data-v2-fact-value]')) {
      const label = v.previousElementSibling as HTMLElement | null;
      const row = v.parentElement!;
      const value = (v.textContent ?? '').trim();
      if (value.split(/\s+/).length <= 3 && lines(v) > 1) out.push(`value on 2+ lines: "${value}"`);
      if (!label) continue;
      const text = label.textContent ?? '';
      const rs = getComputedStyle(row);
      const cols = rs.gridTemplateColumns.split(' ').length;
      const rowWidth = row.clientWidth - parseFloat(rs.paddingLeft) - parseFloat(rs.paddingRight);
      const need =
        cols > 1
          ? natural(label, text) + parseFloat(rs.columnGap) + natural(v, value)
          : natural(label, text);
      if (lines(label) > 1 && need <= rowWidth - 1)
        out.push(
          `label wrapped though it fits: "${text}" (needs ${Math.ceil(need)} of ${rowWidth})`,
        );
      // Segments are read from the label's text, split after each dot and hyphen, not from its DOM,
      // so a label rendered with no break points at all is still judged by where a host may break.
      const nodes = [...label.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE);
      const at = (offset: number): [Node, number] => {
        let o = offset;
        for (const n of nodes) {
          const len = (n.textContent ?? '').length;
          if (o <= len) return [n, o];
          o -= len;
        }
        const last = nodes[nodes.length - 1]!;
        return [last, (last.textContent ?? '').length];
      };
      let start = 0;
      for (const seg of text.split(/(?<=[.-])/)) {
        if (seg === '') continue;
        const r = document.createRange();
        r.setStart(...at(start));
        r.setEnd(...at(start + seg.length));
        start += seg.length;
        const segLines = new Set(
          [...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top)),
        ).size;
        if (segLines > 1 && natural(label, seg) <= label.clientWidth)
          out.push(`label broken inside "${seg}" (fits in ${label.clientWidth})`);
      }
    }
    const sideways = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    if (sideways > 0) out.push(`scrolls sideways by ${sideways}px`);
    return out;
  });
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

    // Issue #646: at 768 the line this press shows cut the page's title to "Ale…".
    test('Incidents, "Send a test alert" pressed: the page title is whole', async ({ page }) => {
      await openPreview(page, '/v2-preview/screens/incidents');
      const bar = page.locator('[data-v2-top-bar]');
      await bar.getByRole('button', { name: 'Send a test alert' }).click();
      await expect(bar.getByRole('status')).toHaveText(/^Nothing was sent\./);
      const title = await bar
        .locator('[data-v2-page-title]')
        .evaluate((el) => ({ needs: el.scrollWidth, has: el.clientWidth }));
      expect(title.needs, `the title's width at ${width}`).toBeLessThanOrEqual(title.has);
    });
  });
}

// S-644: with the buy buttons on, three plan cards side by side at 768 were narrower than "Buy
// Agency, $99 a month", and the label ran past its button's edge without the page scrolling.
for (const [name, path, cards] of [
  ['Pricing', '/v2-preview/screens/pricing/buy', '[aria-label="Plans"]'],
  ['Home', '/v2-preview/screens/home/buy', '[data-v2-plan]'],
] as const) {
  test(`${name}, with the buy buttons: each label fits its button, 390 to 1100px`, async ({
    page,
  }) => {
    await openPreview(page, path);
    for (const width of [390, ...WIDTHS]) {
      await page.setViewportSize({ width, height: 900 });
      const { buttons, bad } = await page.evaluate((sel) => {
        const all = [...document.querySelectorAll<HTMLElement>(`${sel} a, ${sel} button`)];
        return {
          buttons: all.filter((el) => /^Buy /.test(el.textContent ?? '')).length,
          bad: all
            .filter(
              (el) =>
                el.scrollWidth > el.clientWidth + 1 ||
                (innerWidth <= 768 && el.getBoundingClientRect().height < 44),
            )
            .map((el) => el.textContent),
        };
      }, cards);
      expect(buttons, `${name} at ${width}: buy buttons`).toBe(2);
      expect(bad, `${name} at ${width}: labels cut, or targets under 44px`).toEqual([]);
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(over, `${name} at ${width}: sideways scroll`).toBeLessThanOrEqual(0);
    }
  });
}

test.describe('headline-card facts, every width from 320 to 1600', () => {
  test.use({ viewport: { width: 1600, height: 900 } });
  for (const [name, path] of FACT_PAGES) {
    for (const host of HOSTS) {
      test(`${name}, a ${host.length}-character site name: values on one line, labels break well`, async ({
        page,
      }) => {
        test.setTimeout(180_000);
        await openPreview(page, path);
        expect(await renameLabels(page, host), 'facts on this screen').toBeGreaterThan(0);
        const failures: string[] = [];
        for (const w of SWEEP) {
          await page.setViewportSize({ width: w, height: 900 });
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
          for (const f of await readFacts(page)) failures.push(`${w}px: ${f}`);
        }
        expect([...new Set(failures)]).toEqual([]);
      });
    }
  }
});
