import { test, expect, type Page } from './pw';
import { HEIGHT, openPreview } from './pages';

/**
 * The signed-in shell in a real browser, against the d1 v2-* files' values (d1/research/handoff/
 * _shared.md): what jsdom cannot show (layout, computed colours, sticky, the 390 menu, :target).
 * The colours are literal palette 1 values from the hand-off, not the tokens read back, so a token
 * that drifted would fail here rather than agree with itself. The dark line is issue #505's, lifted
 * from palette 1's #223252.
 */
const PAGE = '/v2-preview/account-shell';

const PAL = {
  light: {
    s1: 'rgb(255, 255, 255)',
    line: 'rgb(207, 216, 229)',
    railOn: 'rgb(232, 240, 252)',
    sec: 'rgb(23, 87, 184)',
  },
  dark: {
    s1: 'rgb(17, 27, 46)',
    line: 'rgb(48, 66, 106)',
    railOn: 'rgb(23, 35, 58)',
    sec: 'rgb(124, 200, 255)',
  },
} as const;

const rail = (page: Page) => page.locator('aside[aria-label="Account"]');
const bar = (page: Page) => page.locator('[data-v2-top-bar]');
const menu = (page: Page) => page.locator('[data-v2-menu-button]');
const current = (page: Page) => rail(page).locator('nav a[aria-current]');

async function open(page: Page, theme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: theme });
  await openPreview(page, PAGE);
  // The rail's theme row may wear the seat's saved theme; pin the one under test.
  await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`the shell at 1280, ${theme}`, () => {
    test.use({ viewport: { width: 1280, height: HEIGHT[1280] } });

    test('a 240px rail, a sticky 56px top bar on s1 with a line under it, the current item marked', async ({
      page,
    }) => {
      await open(page, theme);
      const p = PAL[theme];
      expect((await rail(page).boundingBox())!.width).toBe(240);
      const b = await bar(page).evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          h: el.getBoundingClientRect().height,
          position: cs.position,
          bg: cs.backgroundColor,
          rule: `${cs.borderBottomWidth} ${cs.borderBottomStyle} ${cs.borderBottomColor}`,
        };
      });
      expect(b).toEqual({ h: 56, position: 'sticky', bg: p.s1, rule: `1px solid ${p.line}` });
      const c = await current(page).evaluate((el) => {
        const cs = getComputedStyle(el);
        return { bg: cs.backgroundColor, edge: cs.boxShadow, weight: cs.fontWeight };
      });
      expect(c.bg).toBe(p.railOn);
      expect(c.edge).toBe(`${p.sec} 2px 0px 0px 0px inset`);
      expect(c.weight).toBe('600');
      await expect(menu(page)).toBeHidden();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1280);
    });

    test('the top bar stays at the top as the page scrolls', async ({ page }) => {
      await open(page, theme);
      await page.evaluate(() => {
        const pad = document.createElement('div');
        pad.style.height = '3000px';
        document.getElementById('account-main')!.append(pad);
        window.scrollTo(0, 1200);
      });
      expect((await bar(page).boundingBox())!.y).toBe(0);
    });
  });

  test.describe(`the shell at 390, ${theme}`, () => {
    test.use({ viewport: { width: 390, height: HEIGHT[390] } });

    test('the page title keeps 600 18px / 22.5px on a phone (v2-alerts.html .ptitle)', async ({
      page,
    }) => {
      await open(page, theme);
      const t = await page.locator('[data-v2-page-title]').evaluate((el) => {
        const cs = getComputedStyle(el);
        return [cs.fontWeight, cs.fontSize, cs.lineHeight];
      });
      expect(t).toEqual(['600', '18px', '22.5px']);
    });

    test('the rail hides behind a 44px menu button; it opens on the current page and Escape closes it', async ({
      page,
    }) => {
      await open(page, theme);
      await expect(rail(page)).toBeHidden();
      const m = (await menu(page).boundingBox())!;
      expect([m.width, m.height]).toEqual([44, 44]);
      await menu(page).click();
      await expect(rail(page)).toBeVisible();
      await expect(menu(page)).toHaveAttribute('aria-expanded', 'true');
      await expect(current(page)).toBeFocused();
      // The open rail sits under the bar and fills the screen's width.
      const r = (await rail(page).boundingBox())!;
      expect([r.x, r.y, r.width]).toEqual([0, 56, 390]);
      await page.keyboard.press('Escape');
      await expect(rail(page)).toBeHidden();
      await expect(menu(page)).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    });

    test('rail links are 44px tall when open', async ({ page }) => {
      await open(page, theme);
      await menu(page).click();
      const heights = await rail(page)
        .locator('nav a')
        .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
      expect(heights.length).toBeGreaterThan(0);
      for (const h of heights) expect(h).toBeGreaterThanOrEqual(44);
    });
  });
}

// The site page's title is the site's address, longer than a phone's bar has room for (issue #807).
test.describe('the site page’s top bar at 390', () => {
  test.use({ viewport: { width: 390, height: HEIGHT[390] } });

  for (const path of [
    '/v2-preview/screens/site',
    '/v2-preview/screens/site/clean',
    '/v2-preview/screens/site/withheld',
    '/v2-preview/screens/site/running',
    '/v2-preview/screens/site/share-link',
    '/v2-preview/screens/site/status',
    '/v2-preview/screens/site/status-unchecked',
    '/v2-preview/screens/site/first-check',
  ])
    test(`the title is one line, cut with an ellipsis, beside the menu: ${path}`, async ({
      page,
    }) => {
      await openPreview(page, path);
      const title = page.locator('[data-v2-page-title]');
      const drawn = () =>
        title.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return {
            lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size,
            ellipsis: getComputedStyle(el).textOverflow,
            cut: el.scrollWidth > el.clientWidth,
          };
        });
      expect(await drawn()).toMatchObject({ lines: 1, ellipsis: 'ellipsis' });
      // An address longer than any phone's bar.
      await title.evaluate((el) => (el.textContent = `${'long-name.'.repeat(8)}example.com`));
      expect(await drawn()).toEqual({ lines: 1, ellipsis: 'ellipsis', cut: true });
      const [b, t, m] = await Promise.all(
        [bar(page), title, menu(page)].map(async (l) => (await l.boundingBox())!),
      );
      const middle = (box: { y: number; height: number }) => box.y + box.height / 2;
      expect(Math.abs(middle(t!) - middle(m!))).toBeLessThanOrEqual(1);
      expect(t!.x + t!.width).toBeLessThanOrEqual(m!.x);
      expect(m!.x + m!.width).toBeLessThanOrEqual(b!.x + b!.width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    });
});

// The menu is a rail on 1024px and up and the phone's menu below it (issue #642).
for (const [width, open_] of [
  [1024, true],
  [1023, false],
  [768, false],
] as const) {
  test.describe(`the shell at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });

    test(open_ ? 'shows the rail' : 'folds the rail behind the menu button', async ({ page }) => {
      await open(page, 'light');
      await expect(rail(page)).toBeVisible({ visible: open_ });
      await expect(menu(page)).toBeVisible({ visible: !open_ });
      if (!open_) {
        await menu(page).click();
        await expect(rail(page)).toBeVisible();
        // All that is pressed in the open menu is 44px or more each way.
        const small = await rail(page)
          .locator('a, button')
          .evaluateAll((els) =>
            els
              .map((e) => ({ text: e.textContent, box: e.getBoundingClientRect() }))
              .filter(({ box }) => box.width < 44 || box.height < 44)
              .map(({ text }) => text),
          );
        expect(small).toEqual([]);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  });
}

/**
 * The rail in a laptop's window (issue #642), which is shorter than what the rail holds: the entries
 * and the plan card scroll between the account and the foot, and those two stay whole and in view.
 */
for (const [plan, path] of [
  ['Pro trial', '/v2-preview/screens/dashboard-pro'],
  ['Agency', '/v2-preview/screens/agency'],
] as const) {
  for (const height of [720, 800, 900]) {
    test.describe(`the ${plan} rail in a window ${height}px tall`, () => {
      test.use({ viewport: { width: 1280, height } });

      test('scrolls between the account and the foot, which stay in view', async ({ page }) => {
        await openPreview(page, path);
        const r = rail(page);
        const scroller = r.locator('[data-v2-rail-scroll]');
        /** The rail's parts in order: each whole, in the window and clear of the one before it. */
        const faults = () =>
          r.evaluate((el) => {
            const found: string[] = [];
            let end = 0;
            for (const part of el.children) {
              const { top, bottom } = part.getBoundingClientRect();
              const name = (part.textContent ?? '').slice(0, 20);
              if (top < end) found.push(`"${name}" starts over the part before it`);
              if (bottom > window.innerHeight) found.push(`"${name}" is cut by the window`);
              end = bottom;
            }
            return found;
          });
        const inWindow = async (selector: string) => {
          const b = (await r.locator(selector).boundingBox())!;
          return b.y >= 0 && b.y + b.height <= height;
        };
        const fixed = async () => {
          expect(await faults()).toEqual([]);
          for (const part of [
            '[data-v2-account-block]',
            '[data-v2-rail-plan]',
            '[role="group"][aria-labelledby]',
            'form[action="/api/auth/logout"] button',
          ])
            expect(await inWindow(part), part).toBe(true);
        };

        await fixed();
        // To the end of what scrolls: the plan card's last line clears the foot.
        const [card, foot] = await scroller.evaluate((el) => {
          el.scrollTo(0, el.scrollHeight);
          return [
            el.lastElementChild!.getBoundingClientRect().bottom,
            document.querySelector('[data-v2-rail-foot]')!.getBoundingClientRect().top,
          ] as const;
        });
        expect(card).toBeLessThanOrEqual(foot);
        await fixed();
        // Neither the rail as a whole nor the page had to scroll.
        expect(await r.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
      });
    });
  }
}

/** The long-email preview's address (LONG_EMAIL, _preview/accounts.ts), written out here. */
const LONG_EMAIL = 'accounts-payable.northern-region@whitcombe-okonkwo-featherstonehaugh.example';

/** Issue #764: the reader's address keeps to one line beside Log out, whatever its length. */
for (const width of [1280, 390] as const) {
  test.describe(`the rail's email at ${width}`, () => {
    test.use({ viewport: { width, height: HEIGHT[width] } });

    test('a long one is cut with an ellipsis, and is whole in its title and to a screen reader', async ({
      page,
    }) => {
      await openPreview(page, '/v2-preview/account-shell/long-email');
      if (width === 390) await menu(page).click();
      const email = rail(page).locator('[data-v2-rail-email]');
      await expect(email).toBeVisible();
      const box = await email.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return {
          lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size,
          cut: el.scrollWidth > el.clientWidth,
          overflow: getComputedStyle(el).textOverflow,
          right: el.getBoundingClientRect().right,
        };
      });
      const logOut = rail(page).getByRole('button', { name: 'Log out' });
      await expect(logOut).toBeInViewport({ ratio: 1 });
      expect(box.right).toBeLessThanOrEqual((await logOut.boundingBox())!.x);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(await rail(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      expect(box).toMatchObject({ lines: 1, cut: true, overflow: 'ellipsis' });
      await expect(email).toHaveAttribute('title', LONG_EMAIL);
      expect(await rail(page).ariaSnapshot()).toContain(LONG_EMAIL);
    });
  });
}

// visual.spec.ts draws the same preview at 1280, where the rail is open; on a phone it draws the menu
// closed, so the open menu is drawn here.
for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`the rail's email in the open menu at 390, ${colorScheme}`, () => {
    test.use({ viewport: { width: 390, height: HEIGHT[390] }, colorScheme });

    test('is drawn on one line beside Log out', async ({ page }) => {
      await openPreview(page, '/v2-preview/account-shell/long-email');
      await menu(page).click();
      await expect(rail(page)).toBeVisible();
      await expect(page).toHaveScreenshot(`rail-long-email-menu-390-${colorScheme}.png`);
    });
  });
}

test.describe('the rail’s email that fits', () => {
  test.use({ viewport: { width: 1280, height: HEIGHT[1280] } });

  test('is drawn whole on one line', async ({ page }) => {
    await openPreview(page, PAGE);
    const email = rail(page).locator('[data-v2-rail-email]');
    expect(await email.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  });
});

test.describe('the rail in a window too short for its fixed parts', () => {
  test.use({ viewport: { width: 1280, height: 420 } });

  test('scrolls as a whole, down to Log out', async ({ page }) => {
    await openPreview(page, '/v2-preview/screens/dashboard-pro');
    const out = rail(page).locator('form[action="/api/auth/logout"] button');
    await rail(page).evaluate((el) => el.scrollTo(0, el.scrollHeight));
    const b = (await out.boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual(420);
    expect((await rail(page).locator('nav').boundingBox())!.height).toBeGreaterThan(160);
  });
});

test.describe('the shell at 390 without JavaScript', () => {
  test.use({ viewport: { width: 390, height: HEIGHT[390] }, javaScriptEnabled: false });

  test('the menu button is a link to the rail, and the rail opens from it', async ({ page }) => {
    const res = await page.goto(PAGE, { waitUntil: 'load' });
    expect(res?.status()).toBe(200);
    await expect(rail(page)).toBeHidden();
    await menu(page).click();
    await expect(page).toHaveURL(/#account-rail$/);
    await expect(rail(page)).toBeVisible();
    await expect(current(page)).toBeVisible();
  });
});
