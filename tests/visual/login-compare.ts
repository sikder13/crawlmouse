/**
 * How visual.spec.ts compares the /login captures with their baselines.
 *
 * The whole-page options (playwright.config.ts) let 0.2% of a page's pixels differ. On /login at
 * 390px light the kicker drawn in capitals and the kicker drawn as written differ by about 297
 * pixels of 390x2208 (region.ts), under the 1,722 pixels that 0.2% allows, so a stale /login
 * baseline passed and CI's baseline redraw, which redraws only failed captures, never redrew it.
 *
 * A lower per-pixel `threshold` alone cannot fail it: Playwright fails a capture only when the
 * pixels counted as different exceed the smaller of `maxDiffPixels` and `maxDiffPixelRatio` times
 * the image's pixels, so the ratio's allowance still holds. The /login captures therefore also set
 * `maxDiffPixels: 0`. Both values only narrow the whole-page comparison: `maxDiffPixelRatio` and
 * the other options stay as playwright.config.ts sets them.
 *
 * `threshold: 0` counts a pixel whose colour changed at all (pixelmatch still sets aside the pixels
 * it reads as anti-aliasing); `maxDiffPixels: 0` lets none of them through. An identical render
 * counts 0 and passes.
 */
export const LOGIN_SCREENSHOT = { threshold: 0, maxDiffPixels: 0 } as const;

/** The /login preview pages: the screen and each of its states. */
export function isLoginPreview(path: string): boolean {
  return path === '/v2-preview/screens/login' || path.startsWith('/v2-preview/screens/login/');
}
