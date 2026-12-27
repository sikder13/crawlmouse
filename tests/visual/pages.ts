import { expect, type Page } from './pw';
import { PREVIEWS as REGISTRY } from '../../apps/web/app/(v2-preview)/v2-preview/_preview/registry';
import { MAIL_PREVIEW_INDEX as MAIL_REGISTRY } from '../../apps/web/lib/v2/mail/templates/preview-index';
import { KEPT_PREVIEW_INDEX as KEPT_REGISTRY } from '../../apps/web/app/(v2-preview)/kept-preview/_lib/kept-index';
import { THEME_STORE } from '../../apps/web/lib/theme-boot';
import { owner, parsePart } from './part';
import { CANVAS } from './theme-pin';

/** '/v2-preview/screens/home' -> 'screen-home'; '/v2-preview/button' -> 'button'. */
export const slugOf = (path: string) =>
  path
    .replace('/v2-preview/', '')
    .replace(/^screens\//, 'screen-')
    .replace(/\//g, '-');

/**
 * Every page the harness checks: each preview, and a screen that plays a recording once at each
 * of its moments, opened paused there. `orange` is how many orange elements it should show.
 */
const ALL_PREVIEWS = REGISTRY.flatMap((p) =>
  p.moments
    ? p.moments.map((m) => ({
        path: `${p.path}${m.query}`,
        name: `${p.name} (${m.name})`,
        kind: p.kind,
        slug: `${slugOf(p.path)}-${m.name}`,
        orange: m.orange,
        accents: m.accents ?? p.accents,
      }))
    : [{ ...p, slug: slugOf(p.path), orange: p.orange ?? (p.kind === 'screen' ? 1 : null) }],
);

/**
 * Every email template's preview page (`apps/web/lib/v2/mail/templates/preview-index.ts`), screenshotted at
 * a mail client's widths: 600 px, the layout's column, and 390 px, a phone.
 */
const ALL_MAIL_PREVIEWS = MAIL_REGISTRY.map((p) => ({
  path: `/mail-preview/${p.slug}`,
  name: `Mail: ${p.name}`,
  slug: `mail-${p.slug}`,
}));
/**
 * Each kept v1 public page (CC-36 D3, `apps/web/app/(v2-preview)/kept-preview/_lib/kept-index.ts`)
 * in both states: `v1`, its own address, which `next dev` serves as v1 (the harness does not set
 * V2_CHECKS_PUBLIC), and `v2`, its preview in the v2 shell. The two go to the same share, by `v1`.
 */
const ALL_KEPT_PAGES = KEPT_REGISTRY.map((p) => ({ ...p, v2: `/kept-preview/${p.slug}` }));

/** This job's share of the routes (part.ts): every route unless VISUAL_PART is set. */
export const PART = parsePart(process.env.VISUAL_PART);
export const ownsPath = owner(
  [...ALL_PREVIEWS, ...ALL_MAIL_PREVIEWS, ...ALL_KEPT_PAGES.map((p) => ({ path: p.v1 }))].map(
    (p) => p.path,
  ),
  PART,
  // The routes the ONCE_SPECS open were pinned to the first share while those specs ran there. They
  // now run in the visual-once jobs, which warm their own routes, so the shares are dealt evenly.
);
export const PREVIEWS = ALL_PREVIEWS.filter((p) => ownsPath(p.path));
export const MAIL_PREVIEWS = ALL_MAIL_PREVIEWS.filter((p) => ownsPath(p.path));
export const KEPT_PAGES = ALL_KEPT_PAGES.filter((p) => ownsPath(p.v1));

export const MAIL_WIDTHS = [600, 390] as const;
export const MAIL_HEIGHT = { 600: 900, 390: 844 } as const;

export const WIDTHS = [1280, 390] as const;
/** The layout checks add 1000px, the narrowest desktop width DESIGN-LOCK §7.1 renders. */
export const LAYOUT_WIDTHS = [1280, 1000, 390] as const;
export const SCHEMES = ['light', 'dark'] as const;
export const HEIGHT = { 1280: 900, 1000: 900, 390: 844 } as const;

/**
 * Open a preview and bring it to the state it is checked in: fonts loaded, every finite animation
 * finished (a check that runs mid-fade sees half-transparent text), and on a page with the keep
 * bar, the bar revealed the way a reader reveals it, by scrolling.
 */
export async function openPreview(page: Page, path: string) {
  const res = await page.goto(path, { waitUntil: 'load' });
  expect(res?.status(), `${path} should be served in development`).toBe(200);
  await page.evaluate(() => document.fonts.ready);
  // A dev server whose cache lost its layout CSS serves the page unstyled with a 200; every check
  // on such a page would be about the wrong page.
  const token = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--v2-bg').trim(),
  );
  expect(token, `${path}: the design tokens are loaded`).not.toBe('');
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await settleAnimations(page);
  if (await page.locator('[data-v2-keep]').count()) {
    await expect
      .poll(
        async () => {
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          return page.locator('[data-v2-keep="open"]').count();
        },
        { message: 'the keep bar opens once the reader scrolls', timeout: 20_000 },
      )
      .toBe(1);
  }
}

/** Store `scheme` as the browser's theme choice before the page's own scripts run (theme-pin.ts). */
export async function pinTheme(page: Page, scheme: keyof typeof CANVAS) {
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [
    THEME_STORE,
    scheme,
  ] as const);
}

/** Fail unless the page wears `scheme`, so a capture is not saved under the other theme's name. */
export async function expectTheme(page: Page, scheme: keyof typeof CANVAS) {
  await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
  const canvas = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--v2-bg').trim(),
  );
  expect(canvas, `the canvas is the ${scheme} theme's`).toBe(CANVAS[scheme]);
}

/**
 * Open a kept v1 page at its own address and bring it to rest: fonts loaded, the network quiet
 * (its header asks for the session), every finite animation finished. It loads no v2 tokens, so
 * `openPreview`'s check for them does not apply.
 */
export async function openV1Page(page: Page, path: string) {
  const res = await page.goto(path, { waitUntil: 'load' });
  expect(res?.status(), `${path} should be served in development`).toBe(200);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await settleAnimations(page);
}

/**
 * Wait until the scroll regions `selector` matches have marked their far edge the way the reader
 * sees it: `data-v2-more-end` on each region that continues past its right edge, and on no other.
 * ScrollRegion sets the mark in an effect after hydration, so a capture taken at load shows a
 * shaded table with no shade. With `overflows`, at least one region must carry the mark: a phone
 * width where the table is known to scroll, so a shade that never appears fails rather than waits
 * out its time and passes on the bare table.
 */
export async function settleScrollEdges(page: Page, selector: string, overflows = false) {
  if (overflows) {
    await expect(
      page.locator(`${selector}[data-v2-more-end]`),
      `${selector}: the scroll-edge mark is set`,
    ).not.toHaveCount(0, { timeout: 10_000 });
  }
  await expect
    .poll(
      () =>
        page.evaluate(
          (sel) =>
            Array.from(document.querySelectorAll<HTMLElement>(sel)).every(
              (el) =>
                el.hasAttribute('data-v2-more-end') ===
                el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
            ),
          selector,
        ),
      { message: `${selector}: the scroll-edge mark matches the overflow`, timeout: 10_000 },
    )
    .toBe(true);
}

/** The large map's preview. Its canvas renderer is a lazy chunk behind an empty placeholder. */
const CANVAS_PREVIEW = '/v2-preview/screens/map/large';

/**
 * Wait until the canvas preview has its canvas, and each visible canvas has drawn at its own size and
 * held its pixels. The chunk can arrive after `networkidle`, whose timeout openPreview ignores, and the
 * canvas repaints in the frame after a resize, which clears it. Either way a capture can hold an empty
 * or stale map. A canvas that never settles is an error rather than a screenshot of half a drawing.
 */
export async function settleCanvases(page: Page) {
  if (new URL(page.url()).pathname === CANVAS_PREVIEW) {
    await page.locator('canvas').first().waitFor({ state: 'visible', timeout: 30_000 });
  }
  await page.evaluate(async () => {
    const canvases = [...document.querySelectorAll('canvas')].filter(
      (c) => c.clientWidth > 0 && c.clientHeight > 0,
    );
    if (canvases.length === 0) return;
    const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
    const dpr = window.devicePixelRatio || 1;
    const blank = (c: HTMLCanvasElement) => {
      const empty = document.createElement('canvas');
      empty.width = c.width;
      empty.height = c.height;
      return empty.toDataURL();
    };
    let last = '';
    let held = 0;
    for (const end = performance.now() + 10_000; performance.now() < end; ) {
      await frame();
      await frame();
      const drawn = canvases.every(
        (c) =>
          c.width === Math.round(c.clientWidth * dpr) &&
          c.height === Math.round(c.clientHeight * dpr) &&
          c.toDataURL() !== blank(c),
      );
      const now = canvases.map((c) => c.toDataURL()).join('|');
      held = drawn && now === last ? held + 1 : 0;
      if (held >= 2) return;
      last = now;
    }
    throw new Error('a canvas did not finish drawing');
  });
}

/**
 * Wait until every animation on the page that has an end has reached it, and none has started for
 * three looks 100ms apart. One wait is not enough: a theme applied on mount (SeatTheme,
 * ThemeControl) can land after the network is quiet, and it starts the controls' .15s colour
 * transitions then; a check read inside one sees a colour between the two themes' (CI run
 * 48032381341, Reports, Agency at 1280px: no orange at all).
 */
export async function settleAnimations(page: Page) {
  await page.evaluate(async () => {
    const finite = () =>
      document
        .getAnimations()
        .filter(
          (a) =>
            a.playState !== 'finished' &&
            Number.isFinite(Number(a.effect?.getComputedTiming().endTime)),
        );
    const pause = () => new Promise((resolve) => setTimeout(resolve, 100));
    let quiet = 0;
    for (let look = 0; look < 50 && quiet < 3; look += 1) {
      const running = finite();
      if (running.length === 0) quiet += 1;
      else {
        quiet = 0;
        await Promise.all(running.map((a) => a.finished.catch(() => undefined)));
      }
      await pause();
    }
  });
}

/**
 * The site's accent oranges as computed colours: --v2-acc and its hover, --v2-acc2, the approved
 * Home's light-palette accent (#f0602a, Home.module.css), and the accent's hue darkened for text on
 * the light canvas (#b43a0d, the hand-offs' fix for small accent text, on Home's Pro pill).
 */
export const ORANGES = [
  'rgb(255, 120, 73)',
  'rgb(255, 131, 82)',
  'rgb(240, 96, 42)',
  'rgb(180, 58, 13)',
];

/**
 * Grow the viewport to the page's full height, so one ordinary capture holds the whole page and a
 * sticky element sits where the page ends. The harness does not use Playwright's fullPage mode:
 * in Chromium it left the Home stage's two grade cards out of the image, while an ordinary capture
 * of the same page, and of a viewport this tall, both show them (measured while building CC-21).
 */
export async function fitViewportToPage(page: Page) {
  const size = page.viewportSize();
  if (!size) throw new Error('no viewport');
  // A page at least a screen tall (the crawl screen's main) would grow with the viewport and never
  // settle: its minimum is fixed first at what the first screen made it, in pixels.
  await page.evaluate(() =>
    document.querySelectorAll('main').forEach((m) => {
      m.style.minHeight = getComputedStyle(m).minHeight;
    }),
  );
  for (let i = 0; i < 4; i++) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    if (height === page.viewportSize()?.height) {
      await settleCanvases(page);
      return;
    }
    await page.setViewportSize({ width: size.width, height });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
  }
  throw new Error('the page height did not settle after resizing the viewport');
}
