import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from './pw';
import { HEIGHT, PREVIEWS, SCHEMES, WIDTHS, fitViewportToPage, openPreview } from './pages';
import { differingPixels, pixelBox, type Box, type Pixels } from './region';

/**
 * The /login kicker in each committed /login baseline must be the kicker the page draws, pixel for
 * pixel. visual.spec.ts lets 0.2% of a page differ, and the kicker is a short line: the baselines
 * that still drew "STEP 1 OF 3" in capitals passed against a page that draws "Step 1 of 3"
 * (about 0.03% of the 390px light image). Here, inside the kicker's area, no pixel may differ.
 *
 * The page is brought to the state visual.spec.ts captures it in (open, year pinned, viewport fitted
 * to the page) and captured with the screenshot options playwright.config.ts sets for it.
 * A missing baseline fails here too: this check reads the baseline and never writes one.
 */

const SNAPSHOTS = fileURLToPath(new URL('./__snapshots__/', import.meta.url));
const SCREENSHOT_CSS = readFileSync(
  fileURLToPath(new URL('./screenshot.css', import.meta.url)),
  'utf8',
);
/** Pixels around the kicker's box, so a glyph's edge that leaves the box is still compared. */
const MARGIN = 4;
const PINNED_YEAR = '2026';

const LOGIN_PREVIEWS = PREVIEWS.filter(
  (p) => p.path === '/v2-preview/screens/login' || p.path.startsWith('/v2-preview/screens/login/'),
);

async function pinYear(page: Page) {
  await page.evaluate((year) => {
    document.querySelectorAll('[data-v2-year]').forEach((el) => {
      el.textContent = year;
    });
  }, PINNED_YEAR);
}

/** A capture taken until two in a row are the same, as the baseline check waits for a still page. */
async function stillCapture(page: Page): Promise<Buffer> {
  const shot = () =>
    page.screenshot({ animations: 'disabled', caret: 'hide', scale: 'css', style: SCREENSHOT_CSS });
  let last = await shot();
  for (let i = 0; i < 5; i++) {
    const next = await shot();
    if (next.equals(last)) return next;
    last = next;
  }
  throw new Error('the page did not hold still for two captures in a row');
}

/** Decode two PNGs in the page and return each one's size and the pixels of `box`, unconverted. */
async function decodeArea(
  page: Page,
  pngs: { baseline: Buffer; live: Buffer },
  box: Box,
): Promise<Record<'baseline' | 'live', Pixels & { image: number[] }>> {
  return page.evaluate(
    async ({ baseline, live, box }) => {
      const read = async (b64: string) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), {
          colorSpaceConversion: 'none',
          premultiplyAlpha: 'none',
        });
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('no 2d context');
        ctx.drawImage(bitmap, 0, 0);
        if (box.x + box.width > bitmap.width || box.y + box.height > bitmap.height) {
          return { width: bitmap.width, height: bitmap.height, data: [] as number[] };
        }
        const area = ctx.getImageData(box.x, box.y, box.width, box.height);
        return { width: bitmap.width, height: bitmap.height, data: Array.from(area.data) };
      };
      const [b, l] = await Promise.all([read(baseline), read(live)]);
      return {
        baseline: {
          width: box.width,
          height: box.height,
          data: b.data,
          image: [b.width, b.height],
        },
        live: { width: box.width, height: box.height, data: l.data, image: [l.width, l.height] },
      };
    },
    { baseline: pngs.baseline.toString('base64'), live: pngs.live.toString('base64'), box },
  );
}

for (const width of WIDTHS) {
  for (const colorScheme of SCHEMES) {
    test.describe(`login kicker ${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme });

      for (const p of LOGIN_PREVIEWS) {
        const name = `${p.slug}-${width}-${colorScheme}.png`;
        test(`${p.name}: the baseline's kicker is the page's`, async ({ page }) => {
          const file = `${SNAPSHOTS}${name}`;
          expect(existsSync(file), `${name} is committed`).toBe(true);
          const baseline = readFileSync(file);

          await openPreview(page, p.path);
          await pinYear(page);
          await fitViewportToPage(page);

          // The kicker's words as written (login-copy.ts); the page must draw exactly one.
          const kicker = page.getByText('Step 1 of 3', { exact: true });
          await expect(kicker).toHaveCount(1);
          const box = await kicker.boundingBox();
          if (!box) throw new Error('the kicker has no box');

          const live = await stillCapture(page);
          const size = page.viewportSize();
          if (!size) throw new Error('no viewport');
          const area = pixelBox(box, size, MARGIN);
          const pixels = await decodeArea(page, { baseline, live }, area);

          expect(pixels.baseline.image, `${name} is the size the page draws`).toEqual(
            pixels.live.image,
          );
          expect(
            differingPixels(pixels.baseline, pixels.live),
            `${name}: pixels in the kicker's area (${JSON.stringify(area)}) that differ from the page`,
          ).toBe(0);
        });
      }
    });
  }
}
