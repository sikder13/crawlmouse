import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from './pw';
import { KEPT_PAGES, SCHEMES, fitViewportToPage, openPreview } from './pages';

/**
 * Issue #424 (Phase 1a): the blog, research, post, guides and author pages, drawn natively on v2.
 * Each is checked through its kept preview (`/kept-preview/<slug>`), which `kept-preview.test.tsx`
 * holds equal to the served target.
 *
 * - Baselines at the four widths visual.spec.ts does not draw (800, 1024, 1180, 1440; it draws 1280
 *   and 390), light and dark. Baselines are drawn by CI's visual-shard jobs (README.md).
 * - Layout at all six widths: no horizontal page scroll, and a table wider than its column scrolls
 *   inside its own box.
 * - Reduced motion: nothing runs longer than 0.01 ms.
 * - axe in both themes: no violation. Focus: a link in the content shows a visible outline.
 *
 * Fonts and weights are fonts.spec.ts's.
 */

const BLOG_SLUGS = ['blog', 'blog-research', 'blog-post', 'guides', 'author'];
const BLOG_PAGES = KEPT_PAGES.filter((p) => BLOG_SLUGS.includes(p.slug));

const SIX_WIDTHS = [390, 800, 1024, 1180, 1280, 1440] as const;
const EXTRA_WIDTHS = [800, 1024, 1180, 1440] as const;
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
    test.describe(`blog v2 ${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: HEIGHT }, colorScheme });
      for (const p of BLOG_PAGES) {
        test(`${p.name}, in the v2 shell`, async ({ page }) => {
          await openPreview(page, p.v2);
          await pinYear(page);
          await fitViewportToPage(page);
          await expect(page).toHaveScreenshot(`kept-${p.slug}-v2-${width}-${colorScheme}.png`);
        });
      }
    });
  }
}

for (const width of SIX_WIDTHS) {
  test.describe(`blog v2 layout ${width}px`, () => {
    test.use({ viewport: { width, height: HEIGHT } });
    for (const p of BLOG_PAGES) {
      test(`${p.name}: no horizontal page scroll; a table scrolls in its own box`, async ({
        page,
      }) => {
        await openPreview(page, p.v2);
        const seen = await page.evaluate(() => ({
          page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          tables: Array.from(document.querySelectorAll('[data-v2-blog-content] table')).map((t) => {
            const box = t.closest('[data-v2-table]') as HTMLElement | null;
            return {
              boxed: box !== null,
              scrolls: box ? getComputedStyle(box).overflowX : null,
              fits: box ? box.getBoundingClientRect().right <= window.innerWidth + 0.5 : false,
            };
          }),
        }));
        expect(seen.page, 'the page does not scroll sideways').toBeLessThanOrEqual(0);
        for (const t of seen.tables) {
          expect(t.boxed, 'each table sits in its scroll box').toBe(true);
          expect(t.scrolls).toBe('auto');
          expect(t.fits, 'the box ends inside the window').toBe(true);
        }
      });
    }
  });
}

test.describe('blog v2: reduced motion', () => {
  for (const p of BLOG_PAGES) {
    test(`${p.name}: no animation runs longer than 0.01 ms under reduced motion`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        reducedMotion: 'reduce',
        viewport: { width: 1280, height: HEIGHT },
      });
      const page = await context.newPage();
      await openPreview(page, p.v2);
      // Hover the first post or guide row and the first link: a state change, the one motion allowed.
      const first = page.locator('[data-v2-blog-content] main a').first();
      await first.hover();
      const long = await page.evaluate(() =>
        document
          .getAnimations()
          .filter((a) => a.playState === 'running')
          .map((a) => {
            const t = a.effect?.getComputedTiming();
            return Number(t?.duration ?? 0) * Number(t?.iterations ?? 1);
          })
          .filter((ms) => !(ms <= 0.01)),
      );
      await context.close();
      expect(long).toEqual([]);
    });
  }
});

const AXE = createRequire(
  fileURLToPath(new URL('../../apps/web/package.json', import.meta.url)),
).resolve('axe-core/axe.min.js');

/** The wordmark's orange "mouse" is a logotype, which WCAG 1.4.3 exempts (a11y.spec.ts). */
const WORDMARK_ACCENT = '[data-v2-wordmark] > span';

for (const colorScheme of SCHEMES) {
  test.describe(`blog v2 accessibility ${colorScheme}`, () => {
    test.use({ viewport: { width: 1280, height: HEIGHT }, colorScheme });
    for (const p of BLOG_PAGES) {
      test(`${p.name}: axe finds no violation; landmarks and one h1`, async ({ page }) => {
        await openPreview(page, p.v2);
        await page.addScriptTag({ path: AXE });
        const violations = await page.evaluate(async (exclude) => {
          type Raw = { id: string; impact: string | null; nodes: { target: string[] }[] };
          const w = window as unknown as {
            axe: { run: (ctx: unknown, opts: unknown) => Promise<{ violations: Raw[] }> };
          };
          const r = await w.axe.run(
            { include: [['body']], exclude: [[exclude], ['nextjs-portal']] },
            { resultTypes: ['violations'] },
          );
          return r.violations.map(
            (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
          );
        }, WORDMARK_ACCENT);
        expect(violations).toEqual([]);
        await expect(page.locator('main')).toHaveCount(1);
        await expect(page.locator('[data-v2-shell] > header')).toHaveCount(1);
        await expect(page.locator('[data-v2-shell] > footer')).toHaveCount(1);
        await expect(page.locator('h1')).toHaveCount(1);
        // Heading order: no level skipped on the way down.
        const levels = await page
          .locator('main h1, main h2, main h3, main h4')
          .evaluateAll((hs) => hs.map((h) => Number(h.tagName.slice(1))));
        levels.forEach((l, i) => {
          if (i > 0) expect(l - levels[i - 1]!, `heading ${i}`).toBeLessThanOrEqual(1);
        });
      });

      test(`${p.name}: a link in the content shows a visible focus outline`, async ({ page }) => {
        await openPreview(page, p.v2);
        const link = page.locator('[data-v2-blog-content] main a').first();
        await link.focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        const outline = await link.evaluate((el) => {
          const s = getComputedStyle(el);
          return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
        });
        expect(outline.style).not.toBe('none');
        expect(outline.width).toBeGreaterThanOrEqual(2);
      });
    }
  });
}
