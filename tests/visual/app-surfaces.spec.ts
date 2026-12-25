import { test, expect, type Page } from './pw';
import { HEIGHT, SCHEMES, openPreview } from './pages';

/**
 * Issue #505 (UI-16b): the signed-in dashboard, Sites, Changes and Settings as a browser computes
 * them, light and dark. The one spec that runs in Firefox as well as Chromium
 * (playwright.config.ts, `projects`): it reads computed styles and draws no baseline, since the
 * baselines are Chromium's.
 */
const PAGES = [
  ['dashboard', '/v2-preview/screens/dashboard-pro'],
  ['Sites', '/v2-preview/screens/site'],
  ['Changes', '/v2-preview/screens/changes-log'],
  ['Settings', '/v2-preview/screens/settings'],
] as const;

/** Literal values, not the tokens read back, so a token that drifted fails here. */
const CANVAS = { light: 'rgb(242, 245, 250)', dark: 'rgb(11, 19, 34)' } as const;
const TEXT = { light: 'rgb(14, 26, 47)', dark: 'rgb(244, 239, 230)' } as const;
const CARD = { light: 'rgb(255, 255, 255)', dark: 'rgb(17, 27, 46)' } as const;
const LINE = { light: 'rgb(207, 216, 229)', dark: 'rgb(48, 66, 106)' } as const;

/** What sits behind and around the page: html, body and the shell. */
const canvas = (page: Page) =>
  page.evaluate(() =>
    [document.documentElement, document.body, document.querySelector('[data-v2-shell]')!].map(
      (el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color],
    ),
  );

for (const scheme of SCHEMES) {
  test.describe(`signed-in surfaces, ${scheme}`, () => {
    test.use({ viewport: { width: 1280, height: HEIGHT[1280] }, colorScheme: scheme });

    for (const [name, path] of PAGES) {
      test(`${name}: canvas, cards, rail and native controls`, async ({ page }) => {
        await openPreview(page, path);

        const pair = [CANVAS[scheme], TEXT[scheme]];
        expect(await canvas(page), 'html, body and shell').toEqual([pair, pair, pair]);

        const seen = await page.evaluate(() => {
          const shown = (el: Element) =>
            el.getClientRects().length > 0 && !el.closest('nextjs-portal');
          const all = (sel: string) => [...document.querySelectorAll(sel)].filter(shown);
          const cs = (el: Element) => getComputedStyle(el);
          const rail = document.querySelector('aside[aria-label="Account"]')!;
          return {
            cards: all('#account-main [class*="Card_card"], #account-main [class*="_hl__"]').map(
              (el) => [cs(el).backgroundColor, cs(el).borderTopWidth, cs(el).borderTopColor],
            ),
            rail: [cs(rail).borderRightWidth, cs(rail).borderRightColor],
            railFill: cs(rail).backgroundColor,
            // The rail's current item is marked with an inset edge, which lifts nothing.
            shadows: all('[data-v2-shell] *')
              .map((el) => cs(el).boxShadow)
              .filter((s) => s !== 'none' && !s.includes('inset')),
            schemes: [
              ...new Set(
                all('select, input:not([type="hidden"]), textarea, button, table').map(
                  (el) => cs(el).colorScheme,
                ),
              ),
            ],
            fields: all(
              'select, textarea, input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])',
            ).map((el) => [cs(el).backgroundColor, cs(el).color]),
          };
        });

        expect(seen.cards.length).toBeGreaterThan(0);
        for (const card of seen.cards) expect(card).toEqual([CARD[scheme], '1px', LINE[scheme]]);
        expect(seen.rail).toEqual(['1px', LINE[scheme]]);
        expect(seen.railFill).not.toBe(CANVAS[scheme]);
        if (scheme === 'dark') expect(seen.shadows).toEqual([]);
        expect(seen.schemes).toEqual([scheme]);
        for (const field of seen.fields) expect(field).toEqual([CARD[scheme], TEXT[scheme]]);
      });
    }

    test('the consent dialog, outside the shell, is a v2 surface over the v2 canvas', async ({
      page,
    }) => {
      await openPreview(page, '/v2-preview/screens/settings');
      const dialog = page.getByRole('dialog', { name: 'Analytics consent' });
      // Opened as the footer's "Cookie settings" opens it (lib/consent.ts, CONSENT_OPEN_EVENT).
      await expect(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event('cm:open-consent')));
        await expect(dialog).toBeVisible({ timeout: 1_000 });
      }).toPass();
      const colours = await dialog.evaluate((el) => [
        getComputedStyle(el).backgroundColor,
        getComputedStyle(el).color,
      ]);
      expect(colours).toEqual([CARD[scheme], TEXT[scheme]]);
      // The bar reserves its height as padding on <body>, so the body's own colour shows there.
      expect((await canvas(page))[1]).toEqual([CANVAS[scheme], TEXT[scheme]]);
    });
  });
}
