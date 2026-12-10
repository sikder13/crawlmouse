import { test, expect, type Page } from './pw';
import { HEIGHT, openPreview } from './pages';

/**
 * PR 0 (notes 087, 094, 095, 096): the public header Home, Product and Pricing share.
 *
 * - One header: the same face, size and colours on the three pages (Q1's finding: /product's header
 *   was Geist in another colour while Home's and Pricing's were Plex).
 * - The file's bar (`.hdrbar`): sticky, glass (`saturate(1.4) blur(14px)` over 72% of the canvas), and
 *   a `--line2` rule along its bottom once the page has scrolled past 8px, eased over .3s.
 * - The wordmark's "mouse" is readable on the light canvas (it measured 2.46:1).
 * - The header slot: "Log in" for a reader with no session, "Dashboard" (note 107) for
 *   one with a session cookie, in the same box, so nothing moves when it resolves. The HTML a crawler
 *   gets is the signed-out header, with no link to the dashboard in it.
 *
 * Home and Pricing are their preview routes (the harness serves "/" and "/pricing" as v1 without the
 * public flags); /product is the real route.
 */
const PAGES = [
  ['Home', '/v2-preview/screens/home'],
  ['Product', '/product'],
  ['Pricing', '/v2-preview/screens/pricing'],
] as const;

/** The files' values written out: `--line2` of palette 1, and the canvas the bar's glass mixes. */
const FILE = {
  light: { line2: 'rgb(227, 233, 242)', bg: [243, 246, 251] },
  dark: { line2: 'rgb(27, 40, 66)', bg: [11, 19, 34] },
} as const;

/** A session cookie's shape (`sb-<ref>-auth-token`); its value is never read by the header. */
const SESSION = { name: 'sb-127-auth-token', value: 'base64-e30' };

async function readHeader(page: Page) {
  return page.evaluate(() => {
    const header = document.querySelector('[data-v2-shell] > header') as HTMLElement;
    const pick = (e: Element | null, keys: string[]) => {
      if (!e) return null;
      const c = getComputedStyle(e);
      return Object.fromEntries(keys.map((k) => [k, c.getPropertyValue(k)]));
    };
    const type = ['font-family', 'font-size', 'font-weight', 'color'];
    return {
      nav: pick(header.querySelector('nav a'), type),
      wordmark: pick(header.querySelector('[data-v2-wordmark]'), type),
      mouse: pick(header.querySelector('[data-v2-wordmark] > span'), ['color']),
      login: pick(header.querySelector('a[href="/login"]'), [
        ...type,
        'background-color',
        'border-top-color',
      ]),
      bar: pick(header, [
        'position',
        'top',
        'backdrop-filter',
        'background-color',
        'border-bottom-color',
        'transition-property',
        'transition-duration',
      ]),
    };
  });
}

/** WCAG contrast of two sRGB colours. */
function contrast(a: number[], b: number[]) {
  const lum = (c: number[]) => {
    const [r, g, bl] = c.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
const rgb = (s: string) =>
  s
    .match(/\d+(\.\d+)?/g)!
    .slice(0, 3)
    .map(Number);

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1280, 390] as const) {
    test.describe(`the public header, ${scheme}, ${width}px`, () => {
      test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme: scheme });

      test('Home, Product and Pricing draw one header: the same face, size and colours', async ({
        page,
      }) => {
        const reads: Record<string, Awaited<ReturnType<typeof readHeader>>> = {};
        for (const [name, path] of PAGES) {
          await openPreview(page, path);
          reads[name] = await readHeader(page);
        }
        expect(reads.Home!.nav!['font-family']).toMatch(/Plex/);
        expect(reads.Product, 'Product against Home').toEqual(reads.Home);
        expect(reads.Pricing, 'Pricing against Home').toEqual(reads.Home);
      });

      // One test per page: each loads one page, so a slow first build of one route cannot spend
      // the time of all three.
      for (const [name, path] of PAGES)
        test(`${name}: the bar is sticky glass, and draws its bottom rule once the page has scrolled`, async ({
          page,
        }) => {
          await openPreview(page, path);
          const top = (await readHeader(page)).bar!;
          expect(top.position, name).toBe('sticky');
          expect(top.top, name).toBe('0px');
          expect(top['backdrop-filter'], name).toBe('saturate(1.4) blur(14px)');
          // `color(srgb r g b / a)` gives each channel from 0 to 1.
          const mix = top['background-color']!.match(/[\d.]+/g)!
            .slice(0, 3)
            .map((v) => Math.round(Number(v) * 255));
          expect(mix, `${name}: the glass is the canvas`).toEqual([...FILE[scheme].bg]);
          expect(top['background-color'], name).toMatch(/\/ 0\.72\)$/);
          expect(top['border-bottom-color'], `${name}: no rule at the top`).toBe(
            'rgba(0, 0, 0, 0)',
          );
          expect(top['transition-property'], name).toContain('border-color');
          expect(top['transition-duration'], name).toContain('0.3s');

          await page.evaluate(() => window.scrollTo(0, 400));
          await expect
            .poll(async () => (await readHeader(page)).bar!['border-bottom-color'], {
              message: `${name}: the rule once scrolled`,
            })
            .toBe(FILE[scheme].line2);
          const box = await page.locator('[data-v2-shell] > header').boundingBox();
          expect(box!.y, `${name}: the bar stays at the top`).toBe(0);

          await page.evaluate(() => window.scrollTo(0, 0));
          await expect
            .poll(async () => (await readHeader(page)).bar!['border-bottom-color'])
            .toBe('rgba(0, 0, 0, 0)');
        });
    });
  }
}

test.describe('the wordmark on the light canvas', () => {
  test.use({ viewport: { width: 1280, height: HEIGHT[1280] }, colorScheme: 'light' });

  test('"mouse" reads at 4.5:1 or more on each of the three pages', async ({ page }) => {
    for (const [name, path] of PAGES) {
      await openPreview(page, path);
      const mouse = rgb((await readHeader(page)).mouse!.color!);
      expect(contrast(mouse, [...FILE.light.bg]), name).toBeGreaterThanOrEqual(4.5);
    }
  });
});

test.describe('the header slot', () => {
  test.use({ viewport: { width: 1280, height: HEIGHT[1280] } });

  for (const [name, path] of PAGES) {
    test(`${name}: "Log in" with no session, "Dashboard" with one, in the same box`, async ({
      page,
    }) => {
      const slot = page.locator('[data-v2-shell] > header [data-v2-header-slot]');

      await openPreview(page, path);
      await expect(slot.getByRole('link', { name: 'Log in', exact: true })).toBeVisible();
      await expect(slot.getByRole('link', { name: 'Dashboard', exact: true })).toHaveCount(0);
      if (name === 'Home')
        await expect(slot.getByRole('link', { name: 'Start free', exact: true })).toBeVisible();
      const out = await slot.boundingBox();

      // The server's middleware drops a session it cannot validate, so the cookie is written in the
      // page before its scripts run: what a browser holding a live session has when the slot mounts.
      await page.addInitScript(
        ([name, value]) => {
          document.cookie = `${name}=${value}; path=/`;
        },
        [SESSION.name, SESSION.value] as const,
      );
      await openPreview(page, path);
      const dashboard = slot.getByRole('link', { name: 'Dashboard', exact: true });
      await expect(dashboard).toBeVisible();
      await expect(dashboard).toHaveAttribute('href', '/dashboard');
      await expect(slot.getByRole('link', { name: 'Log in', exact: true })).toHaveCount(0);
      await expect(slot.getByRole('link', { name: 'Start free', exact: true })).toHaveCount(0);
      expect(await slot.boundingBox(), 'the slot keeps its box').toEqual(out);
    });

    test(`${name}: the HTML a crawler gets is the signed-out header`, async ({ request }) => {
      const html = await (await request.get(path)).text();
      const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
      expect(header).toContain('href="/login"');
      expect(header).not.toContain('/dashboard');
      expect(header).not.toMatch(/>Sites</);
      expect(header).not.toMatch(/>Dashboard</);
    });
  }
});
