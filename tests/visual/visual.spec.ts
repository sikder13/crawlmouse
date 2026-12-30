import { test, expect, type Page } from './pw';
import {
  HEIGHT,
  KEPT_PAGES,
  MAIL_HEIGHT,
  MAIL_PREVIEWS,
  MAIL_WIDTHS,
  PREVIEWS,
  SCHEMES,
  WIDTHS,
  expectTheme,
  fitViewportToPage,
  openPreview,
  openV1Page,
  pinTheme,
  settleScrollEdges,
} from './pages';
import { SHADE_THRESHOLD, SUBPROCESSORS_SCROLL } from './kept-native';
import { LOGIN_SCREENSHOT, isLoginPreview } from './login-compare';
import { isThemePinned } from './theme-pin';

/**
 * The footer renders the current year, so a baseline would move every 1 January. Screenshots show
 * it pinned; __tests__/v2/footer.test.tsx checks the footer renders the real one.
 */
const PINNED_YEAR = '2026';

async function pinYear(page: Page) {
  await page.evaluate((year) => {
    document.querySelectorAll('[data-v2-year]').forEach((el) => {
      el.textContent = year;
    });
  }, PINNED_YEAR);
}

// One whole-page baseline per preview page, width and colour scheme (see fitViewportToPage). A
// diff above 0.2% of the pixels fails (playwright.config.ts); on /login, any counted pixel fails
// (login-compare.ts). README.md says how to update a
// baseline on purpose.
for (const width of WIDTHS) {
  for (const colorScheme of SCHEMES) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme });

      for (const p of PREVIEWS) {
        test(`${p.name}`, async ({ page }) => {
          // A page laid out against the screen (registry `capture`) reads the screen's height from
          // --v2-m2-screen: it is pinned to this test's screen in pixels, so growing the viewport to
          // fit the page does not grow the page with it, and the page is shown at its final frame.
          const screen = 'capture' in p && p.capture === 'screen';
          if (screen) await page.emulateMedia({ reducedMotion: 'reduce' });
          // A seat's saved theme would win over the scheme under test (theme-pin.ts).
          const pinned = isThemePinned(p.path);
          if (pinned) await pinTheme(page, colorScheme);
          await openPreview(page, p.path);
          if (pinned) await expectTheme(page, colorScheme);
          if (screen)
            await page.evaluate((h) => {
              document.documentElement.style.setProperty('--v2-m2-screen', `${h}px`);
            }, HEIGHT[width]);
          await pinYear(page);
          await fitViewportToPage(page);
          const name = `${p.slug}-${width}-${colorScheme}.png`;
          // /login is compared stricter than the 0.2% whole-page default (login-compare.ts).
          if (isLoginPreview(p.path)) await expect(page).toHaveScreenshot(name, LOGIN_SCREENSHOT);
          else await expect(page).toHaveScreenshot(name);
        });
      }

      // The footer on its own, from the PageShell preview: the same pixels as the bottom of that
      // page's baseline, cut out so a change to the footer reads at a glance.
      test('footer', async ({ page }) => {
        await openPreview(page, '/v2-preview/page-shell');
        await pinYear(page);
        await fitViewportToPage(page);
        await expect(page.locator('footer')).toHaveScreenshot(`footer-${width}-${colorScheme}.png`);
      });
    });
  }
}

// The Timeline at 1440 too (issue #696), the width its design is drawn at.
for (const colorScheme of SCHEMES) {
  test.describe(`1440px ${colorScheme}`, () => {
    test.use({ viewport: { width: 1440, height: 900 }, colorScheme });

    for (const p of PREVIEWS.filter((x) => x.path.startsWith('/v2-preview/screens/timeline'))) {
      test(`${p.name}`, async ({ page }) => {
        await openPreview(page, p.path);
        await fitViewportToPage(page);
        await expect(page).toHaveScreenshot(`${p.slug}-1440-${colorScheme}.png`);
      });
    }
  });
}

// Each email template's preview at a mail client's widths, light and dark (CC-28 D2): the message's
// HTML in its frame, between its subject and its text part.
for (const width of MAIL_WIDTHS) {
  for (const colorScheme of SCHEMES) {
    test.describe(`mail ${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: MAIL_HEIGHT[width] }, colorScheme });

      for (const p of MAIL_PREVIEWS) {
        test(`${p.name}`, async ({ page }) => {
          await openPreview(page, p.path);
          await fitViewportToPage(page);
          await expect(page).toHaveScreenshot(`${p.slug}-${width}-${colorScheme}.png`);
        });
      }
    });
  }
}

// Each kept v1 public page (CC-36 D3) at 1280 and 390 px: as v1 serves it at its own address, which
// has no dark scheme, and in the v2 shell as its target draws it, light and dark.
for (const width of WIDTHS) {
  for (const colorScheme of SCHEMES) {
    test.describe(`kept ${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme });

      for (const p of KEPT_PAGES) {
        if (colorScheme === 'light') {
          test(`${p.name}, v1`, async ({ page }) => {
            await openV1Page(page, p.v1);
            await fitViewportToPage(page);
            await expect(page).toHaveScreenshot(`kept-${p.slug}-v1-${width}.png`);
          });
        }
        test(`${p.name}, in the v2 shell`, async ({ page }) => {
          await openPreview(page, p.v2);
          // The table's right-edge shade is drawn once its scroll-edge mark is set, after load: the
          // capture waits for it, so the phone baseline shows the shade a phone reader sees.
          // It is compared at SHADE_THRESHOLD: at the default per-pixel threshold the faint shade
          // counts as no change, and the 390px capture passed against a baseline drawn before it.
          const shaded = p.slug === 'subprocessors';
          if (shaded) {
            await settleScrollEdges(page, SUBPROCESSORS_SCROLL, width === 390);
          }
          await pinYear(page);
          await fitViewportToPage(page);
          await expect(page).toHaveScreenshot(
            `kept-${p.slug}-v2-${width}-${colorScheme}.png`,
            shaded ? { threshold: SHADE_THRESHOLD } : {},
          );
        });
      }
    });
  }
}
