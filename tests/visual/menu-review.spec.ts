import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect, type Locator, type Page } from './pw';
import { SCHEMES, expectTheme, openPreview, pinTheme } from './pages';

/**
 * The menu as a reviewer sees it (issue #642): opened with its button on a phone and a tablet, and as
 * the rail in a laptop's window, for each plan. Every run checks what the pictures are to show. The
 * pictures are review evidence, not reference pictures: nothing is compared with them, and they are
 * written to evidence/sprint-651/ only by a run with --update-snapshots=all.
 */
const EVIDENCE = fileURLToPath(new URL('../../evidence/sprint-651/', import.meta.url));
/** Without it, the dev server's badge covers the reader's address at the menu's foot. */
const STYLE = readFileSync(new URL('./screenshot.css', import.meta.url), 'utf8');

/** Each plan's preview, and how its account block's line starts. */
const PLANS = {
  'pro-trial': { path: '/v2-preview/screens/dashboard-pro', line: /^Pro trial · / },
  agency: { path: '/v2-preview/screens/agency', line: /^Agency · / },
  free: { path: '/v2-preview/screens/dashboard/free', line: /^Free · / },
} as const;
type Plan = keyof typeof PLANS;
type Scheme = (typeof SCHEMES)[number];

const rail = (page: Page) => page.locator('aside[aria-label="Account"]');
const accountBlock = (page: Page) => rail(page).locator('[data-v2-account-block]');
const logOut = (page: Page) => rail(page).getByRole('button', { name: 'Log out' });

async function open(page: Page, plan: Plan, scheme: Scheme) {
  // The seat's saved theme would win over the scheme under test (theme-pin.ts).
  await pinTheme(page, scheme);
  await openPreview(page, PLANS[plan].path);
  await expectTheme(page, scheme);
}

const expectPlan = (page: Page, plan: Plan) =>
  expect(accountBlock(page).locator('span')).toHaveText(PLANS[plan].line);

/** In the window whole, and what a press at its middle lands on. */
async function expectReachable(control: Locator) {
  await expect(control).toBeInViewport({ ratio: 1 });
  await control.click({ trial: true });
}

/** The parts drawn over one another: the menu's own parts, and the entries within it. */
const overlaps = (page: Page) =>
  rail(page).evaluate((el) => {
    const found: string[] = [];
    const clear = (parts: Element[]) => {
      const drawn = parts
        .map((p) => ({ text: (p.textContent ?? '').slice(0, 24), box: p.getBoundingClientRect() }))
        .filter(({ box }) => box.height > 0);
      drawn.slice(1).forEach((part, i) => {
        const before = drawn[i]!;
        if (part.box.top < before.box.bottom - 0.5)
          found.push(`"${part.text}" on "${before.text}"`);
      });
    };
    const scroll = el.querySelector('[data-v2-rail-scroll]')!;
    // On a phone the scrolling part is `display: contents`: its children stand in the rail itself.
    const flat = getComputedStyle(scroll).display === 'contents';
    clear([...el.children].flatMap((c) => (c === scroll && flat ? [...c.children] : [c])));
    clear([...el.querySelectorAll('nav a, nav [data-v2-rail-group], nav [data-v2-rail-coming]')]);
    clear([...scroll.children]);
    clear([...el.querySelector('[data-v2-rail-foot]')!.children]);
    return found;
  });

async function record(page: Page, name: string) {
  if (test.info().config.updateSnapshots !== 'all') return;
  await page.screenshot({
    path: `${EVIDENCE}${name}.png`,
    animations: 'disabled',
    caret: 'hide',
    scale: 'css',
    style: STYLE,
  });
}

for (const scheme of SCHEMES) {
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
  ] as const) {
    test.describe(`the menu opened at ${width}, ${scheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme: scheme });

      for (const plan of ['pro-trial', 'agency'] as const) {
        test(`${plan}: opens over the page, down to Log out`, async ({ page }) => {
          await open(page, plan, scheme);
          const button = page.locator('[data-v2-menu-button]');
          await expect(rail(page)).toBeHidden();
          await button.click();
          await expect(button).toHaveAttribute('aria-expanded', 'true');
          await expect(rail(page)).toBeVisible();
          await expectPlan(page, plan);
          const box = (await rail(page).boundingBox())!;
          expect([box.x, box.width]).toEqual([0, width]);

          // On a screen of this height, the end of the menu is scrolled to.
          await logOut(page).scrollIntoViewIfNeeded();
          await expectReachable(logOut(page));

          // The picture's window is as tall as the menu, so that one picture holds all of it.
          const whole = await rail(page).evaluate(
            (el) => Math.ceil(el.getBoundingClientRect().top) + el.scrollHeight + 1,
          );
          await page.setViewportSize({ width, height: Math.max(height, whole) });
          await expect(rail(page)).toBeVisible();
          await expectReachable(accountBlock(page));
          await expectReachable(logOut(page));
          expect(await overlaps(page)).toEqual([]);
          await record(page, `menu-open-${plan}-${width}-${scheme}`);
        });
      }
    });
  }

  for (const [plan, heights] of [
    ['pro-trial', [720, 800, 900]],
    ['agency', [720, 800, 900]],
    ['free', [900]],
  ] as const) {
    for (const height of heights) {
      test.describe(`the ${plan} rail at 1280 by ${height}, ${scheme}`, () => {
        test.use({ viewport: { width: 1280, height }, colorScheme: scheme });

        test('shows the account and Log out, with nothing overlapping', async ({ page }) => {
          await open(page, plan, scheme);
          await expect(rail(page)).toBeVisible();
          await expectPlan(page, plan);
          await expectReachable(accountBlock(page));
          await expectReachable(logOut(page));
          expect(await overlaps(page)).toEqual([]);
          if (plan === 'free') {
            const competitors = rail(page).locator('nav a', { hasText: 'Competitors' });
            await expect(competitors.locator('[data-v2-rail-tag]')).toHaveText('Pro');
          }
          await record(page, `rail-${plan}-1280x${height}-${scheme}`);
        });
      });
    }
  }
}
