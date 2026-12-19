import { test, expect } from './pw';
import { HEIGHT, openPreview } from './pages';

/**
 * Note 101: scrolling /product janked on a slow CPU (4x throttle at 1280: 65 of 250 frames over
 * 16 ms, 9 long tasks). Two causes, both ours:
 * - ProductMotion's scroll handler measured every chapter and rebuilt every thread svg on each
 *   scroll event, so each one forced a layout;
 * - the grade's parts and the template bars grew by transitioning `width`, a layout property.
 * The thread is now built on resize and lit on scroll, and the bars are uncovered with `clip-path`
 * over the file's durations. Timing is the file's (meters 1s and 1.1s, log lines 260 ms apart).
 */
const LAYOUT = ['width', 'height', 'top', 'left', 'right', 'bottom', 'margin', 'padding'];

for (const width of [1280, 390] as const) {
  test.describe(`/product at ${width}px`, () => {
    test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme: 'dark' });

    test('scrolling lights the thread without rebuilding or resizing it', async ({ page }) => {
      await openPreview(page, '/product');
      // Counted: svg nodes added or removed, and any svg's box (its size, viewBox or position). Not
      // counted: the lit clip's height, which is how the thread lights and moves no box.
      await page.evaluate(() => {
        const w = window as unknown as { __rebuilt: number };
        w.__rebuilt = 0;
        new MutationObserver((ms) => {
          w.__rebuilt += ms.filter(
            (m) => m.type === 'childList' || m.target.nodeName === 'svg',
          ).length;
        }).observe(document.querySelector('[data-thread]')!.parentElement!, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['width', 'height', 'viewBox', 'style'],
        });
      });
      // The thread draws one node per chapter, level with the chapter's h2 (the chapters carry no
      // kicker label), and lights a node once the reader scrolls past that heading.
      const node = '[data-thread] circle[class*="_node__"]';
      await expect(page.locator(node)).toHaveCount(await page.locator('[data-node]').count());
      const lit = () => page.locator(`${node}[class*="_on__"]`).count();
      const before = await lit();
      for (let i = 0; i < 30; i++) {
        await page.mouse.wheel(0, 200);
        await page.waitForTimeout(16);
      }
      await expect.poll(lit).toBeGreaterThan(before);
      const rebuilt = await page.evaluate(
        () => (window as unknown as { __rebuilt: number }).__rebuilt,
      );
      expect(rebuilt, 'thread svg nodes or boxes written while scrolling').toBe(0);
    });

    test('nothing on the page animates a layout property while scrolling', async ({ page }) => {
      await openPreview(page, '/product');
      const seen = new Set<string>();
      for (let i = 0; i < 60; i++) {
        await page.mouse.wheel(0, 250);
        await page.waitForTimeout(40);
        const props = await page.evaluate(() =>
          document.getAnimations().flatMap((a) => {
            const e = a.effect as KeyframeEffect | null;
            if (!e) return [];
            if (a instanceof CSSTransition) return [a.transitionProperty];
            return e.getKeyframes().flatMap((k) => Object.keys(k));
          }),
        );
        props.forEach((p) => seen.add(p));
      }
      expect([...seen].filter((p) => LAYOUT.some((l) => p === l || p.startsWith(`${l}-`)))).toEqual(
        [],
      );
    });

    test('the meters end at their width', async ({ page }) => {
      await openPreview(page, '/product');
      const meter = page.locator('[data-fill] [class*="_m__"] i').first();
      await meter.scrollIntoViewIfNeeded();
      await expect
        .poll(() => meter.evaluate((e) => getComputedStyle(e).clipPath))
        .toMatch(/^inset\(0(px)?\)$|^inset\(0px 0px 0px 0px\)$/);
      const [w, track] = await meter.evaluate((e) => [
        e.getBoundingClientRect().width,
        e.parentElement!.getBoundingClientRect().width,
      ]);
      const f = Number(
        await meter.evaluate((e) => getComputedStyle(e).getPropertyValue('--v2-m2-f')),
      );
      expect(Math.abs(w - f * track)).toBeLessThanOrEqual(1);
    });
  });
}

test.describe('/product with reduced motion', () => {
  test.use({ viewport: { width: 1280, height: HEIGHT[1280] } });

  test('nothing moves while scrolling the whole page', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openPreview(page, '/product');
    const moving = new Set<string>();
    for (let i = 0; i < 60; i++) {
      await page.mouse.wheel(0, 250);
      await page.waitForTimeout(30);
      // globals.css shortens transitions to 0.01ms rather than removing them (F-179).
      const now = await page.evaluate(() =>
        document
          .getAnimations()
          .filter((a) => {
            const t = (a.effect as KeyframeEffect | null)?.getComputedTiming();
            return a.playState === 'running' && Number(t?.duration ?? 0) > 1;
          })
          .map((a) => (a instanceof CSSTransition ? a.transitionProperty : a.constructor.name)),
      );
      now.forEach((p) => moving.add(p));
    }
    expect([...moving]).toEqual([]);
  });
});
