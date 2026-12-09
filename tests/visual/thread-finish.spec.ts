import { test, expect, type Page } from './pw';
import { HEIGHT, openPreview } from './pages';

/**
 * Note 097: the chapter thread on Home and Product, and the Pro pill on Home, as the
 * approved files draw them (d1 hand-offs home.md, product.md, pricing.md). Read as computed styles.
 * Expected colours are the files' own values written out as the browser reports them, not read from
 * the tokens under test. Before this change, production drew Home's nodes as black dots
 * (`fill: rgb(0, 0, 0)`, no stroke) with no branches, and Product's nodes never lit.
 */
const FILE = {
  dark: {
    bg: 'rgb(11, 19, 34)',
    line: 'rgb(34, 50, 82)',
    sec: 'rgb(124, 200, 255)',
    acc: 'rgb(255, 120, 73)',
  },
  light: {
    bg: 'rgb(243, 246, 251)',
    line: 'rgb(211, 221, 235)',
    sec: 'rgb(26, 99, 201)',
    acc: 'rgb(180, 58, 13)',
  },
} as const;

/** Scrolls until the thread has at least one lit node, then reads a lit and an unlit node and branch. */
async function readThread(page: Page) {
  const svg = page.locator('svg[class*="_thread__"]').first();
  await expect(svg).toBeAttached();
  await expect
    .poll(
      async () => {
        await page.mouse.wheel(0, 500);
        return page
          .locator('svg[class*="_thread__"] circle[class*="_node__"][class*="_on__"]')
          .count();
      },
      { timeout: 20_000 },
    )
    .toBeGreaterThan(0);
  // A node lights through the file's .4s fill and stroke transition (Product keeps its nodes across a
  // scroll since note 101, so the fade plays); read the colours once the thread's transitions end.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => !((a.effect as KeyframeEffect | null)?.target instanceof SVGElement)),
  );
  // Product draws its thread in pieces, one svg each, so every thread svg is read.
  return page.evaluate(() => {
    const read = (sel: string) => {
      const e = document.querySelector(
        sel
          .split(', ')
          .map((s) => `svg[class*="_thread__"] ${s}`)
          .join(', '),
      );
      if (!e) return null;
      const c = getComputedStyle(e);
      return { fill: c.fill, stroke: c.stroke, strokeWidth: c.strokeWidth, filter: c.filter };
    };
    return {
      litNode: read('circle[class*="_node__"][class*="_on__"]'),
      node: read('circle[class*="_node__"]:not([class*="_on__"])'),
      litBranch: read('line[class*="_branch__"][class*="_on__"]'),
      branch: read('line[class*="_branch__"]:not([class*="_on__"])'),
    };
  });
}

for (const scheme of ['dark', 'light'] as const) {
  test.describe(`the chapter thread and the Pro pill, ${scheme}`, () => {
    test.use({ viewport: { width: 1280, height: HEIGHT[1280] }, colorScheme: scheme });
    const f = FILE[scheme];

    for (const [name, path] of [
      ['Home', '/v2-preview/screens/home'],
      ['Product', '/v2-preview/screens/product'],
    ] as const) {
      test(`${name}: a node not yet reached is ringed in the line colour; a reached one lights in the second colour, with its glow`, async ({
        page,
      }) => {
        await openPreview(page, path);
        const t = await readThread(page);
        expect(t.litNode).toMatchObject({ fill: f.sec, stroke: f.sec });
        expect(t.litNode!.filter).toContain('drop-shadow');
        if (t.litBranch) expect(t.litBranch.stroke, 'a reached branch is drawn').not.toBe('none');
        expect(t.node, 'a node further down is not yet reached').toMatchObject({
          fill: f.bg,
          stroke: f.line,
          strokeWidth: '1.5px',
        });
        // A branch is drawn only where a chapter's label sits off the line (ProductMotion draws fewer
        // than Home); at least one is drawn, and an unreached one, where there is one, is unlit.
        expect(t.branch ?? t.litBranch, 'the thread draws its branches').not.toBeNull();
        if (name === 'Home') expect(t.branch, 'Home has an unreached branch here').not.toBeNull();
        if (t.branch) expect(t.branch).toMatchObject({ stroke: f.line, strokeWidth: '1.5px' });
      });
    }

    // Home only: Pricing's one orange element is its Pro button (DESIGN-LOCK §6), so its pill
    // stays as it is.
    test('Home: the Pro pill is the accent on its own tint, with no outline', async ({ page }) => {
      await openPreview(page, '/v2-preview/screens/home');
      const pill = page.locator('[class*="_pop__"]').first();
      const s = await pill.evaluate((e) => {
        const c = getComputedStyle(e);
        return { color: c.color, border: c.borderTopWidth, bg: c.backgroundColor };
      });
      expect(s.color).toBe(f.acc);
      expect(s.border).toBe('0px');
      expect(s.bg).toMatch(/^color\(srgb .* \/ 0\.16\)$/);
    });
  });
}

test('Home: a step in the window strip fades its colour as it becomes current, as the file does', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: HEIGHT[1280] });
  await openPreview(page, '/v2-preview/screens/home');
  const t = await page
    .locator('[class*="_steps2__"] span')
    .first()
    .evaluate((e) => {
      const c = getComputedStyle(e);
      return [c.transitionProperty, c.transitionDuration];
    });
  expect(t).toEqual(['color', '0.3s']);
});
