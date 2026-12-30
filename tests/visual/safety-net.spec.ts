import { test, expect, type Page } from './pw';
import { SAFETY_NET_PATHS } from '../../apps/web/app/(v2-preview)/v2-preview/_preview/registry';
import {
  HEIGHT,
  KEPT_PAGES,
  MAIL_PREVIEWS,
  PART,
  PREVIEWS,
  SCHEMES,
  expectTheme,
  fitViewportToPage,
  openPreview,
  openV1Page,
  pinTheme,
  settleAnimations,
  settleScrollEdges,
} from './pages';
import { isThemePinned } from './theme-pin';
import { EXTRA_WIDTHS, PHASE_1B_SLUGS, SHADE_THRESHOLD, SUBPROCESSORS_SCROLL } from './kept-native';

/**
 * Issue #423, Phase 0: the safety net before v1 is removed. It changes no page; it records what the
 * pages show now, so a later phase can prove it moved nothing it did not mean to.
 *
 * 1. The previews added for live routes with no baseline (registry `SAFETY_NET_PATHS`), drawn at the
 *    four test widths visual.spec.ts does not draw (800, 1024, 1180, 1440; it draws 1280 and 390),
 *    light and dark. Their axe, focus and layout checks come from the specs that loop over the
 *    registry (a11y.spec.ts, layout.spec.ts).
 * 2. Fonts and canvas, on every preview, email preview and kept page: no element in Fraunces or
 *    Geist and no loaded face of either; on a v2 page the h1's face recorded (it fails only on a v1
 *    face) and the text in IBM Plex Sans; the computed background of <html> and <body>, with the
 *    v1 cream recorded.
 * 3. Reduced motion on each new preview: nothing runs longer than 0.01 ms.
 * 4. The non-page artefacts as PNG or HTML baselines: the social cards, the icons, the embed badge
 *    and the 404 page. The global error page is rendered with react-dom/server in
 *    apps/web/__tests__/v2/global-error-baseline.test.tsx.
 *
 * Baselines are drawn by CI's visual-shard jobs (README.md, "Update a baseline on purpose").
 */

/** The four widths visual.spec.ts does not draw (kept-native.ts); with its 1280 and 390, the six. */
const EXTRA_HEIGHT = { 800: 900, 1024: 900, 1180: 900, 1440: 900 } as const;

const NEW_PREVIEWS = PREVIEWS.filter((p) => SAFETY_NET_PATHS.includes(p.path));

/** The footer's year, pinned as visual.spec.ts pins it, so a baseline does not move on 1 January. */
async function pinYear(page: Page) {
  await page.evaluate(() => {
    document.querySelectorAll('[data-v2-year]').forEach((el) => {
      el.textContent = '2026';
    });
  });
}

// ── 1. The new previews at the four other widths ────────────────────────────────────────────────

for (const width of EXTRA_WIDTHS) {
  for (const colorScheme of SCHEMES) {
    test.describe(`safety net ${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: EXTRA_HEIGHT[width] }, colorScheme });

      for (const p of NEW_PREVIEWS) {
        test(`${p.name}`, async ({ page }) => {
          // A seat's saved theme would win over the scheme under test (theme-pin.ts).
          const pinned = isThemePinned(p.path);
          if (pinned) await pinTheme(page, colorScheme);
          await openPreview(page, p.path);
          if (pinned) await expectTheme(page, colorScheme);
          await pinYear(page);
          await fitViewportToPage(page);
          await expect(page).toHaveScreenshot(`${p.slug}-${width}-${colorScheme}.png`);
        });
      }
    });
  }
}

// ── 1b. Phase 1b's native kept pages at the four other widths ──────────────────────────────────

/**
 * Issue #425 (Phase 1b): the checker, status, legal, crawler and takedown pages, drawn natively on
 * v2. Each is checked through its kept preview (`/kept-preview/<slug>`), which `kept-preview.test.tsx`
 * holds equal to the served target. Drawn here at the four widths visual.spec.ts does not draw,
 * light and dark, as blog-v2.spec.ts draws Phase 1a's (issue #424). They sit in this spec so CI's
 * baseline proposal, which re-runs this spec's failures, redraws them.
 */
const NATIVE_PAGES = KEPT_PAGES.filter((p) =>
  (PHASE_1B_SLUGS as readonly string[]).includes(p.slug),
);

for (const width of EXTRA_WIDTHS) {
  for (const colorScheme of SCHEMES) {
    test.describe(`kept native v2 ${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: EXTRA_HEIGHT[width] }, colorScheme });
      for (const p of NATIVE_PAGES) {
        test(`${p.name}, in the v2 shell`, async ({ page }) => {
          await openPreview(page, p.v2);
          // A table that scrolls at this width is drawn with its edge shade, as the reader sees it,
          // and compared at SHADE_THRESHOLD, so the shade counts as a change (kept-native.ts).
          const shaded = p.slug === 'subprocessors';
          if (shaded) await settleScrollEdges(page, SUBPROCESSORS_SCROLL);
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

// ── 2. Fonts and canvas on every route ──────────────────────────────────────────────────────────

/** Fraunces and Geist (and Geist Mono), however next/font names the family it generates. */
const V1_FACE = /fraunces|geist/i;
/** The v1 canvas, cream #fdfaf5, as a computed colour. */
const V1_CREAM = 'rgb(253, 250, 245)';

/**
 * Kept pages whose body is still v1 markup: each kept page at its own address, which `next dev`
 * serves as v1, and in the v2 shell, where the shell is v2 and the body is the v1 page's own
 * (kept-preview/_lib/kept-renders.tsx). Their fonts and canvas are recorded and printed, not failed
 * on. A later phase that moves a page's body to v2 removes its entry here, and the check holds it.
 */
/**
 * The kept previews whose body is native v2 now, held by the check: Phase 1a's (issue #424) and
 * Phase 1b's (issue #425).
 */
const NATIVE_V2_KEPT: readonly string[] = [
  'blog',
  'blog-research',
  'blog-post',
  'guides',
  'author',
  'ai-readiness-checker',
  'status',
  'privacy',
  'terms',
  'aup',
  'subprocessors',
  'bot',
  'takedown',
];
const KNOWN_V1_BODY: readonly string[] = KEPT_PAGES.flatMap((p) =>
  NATIVE_V2_KEPT.includes(p.slug) ? [p.v1] : [p.v1, p.v2],
);

/**
 * The email previews: a message as a mail client draws it, in the faces the template names inline.
 * Not a v2 page, so its fonts and canvas are recorded, not held to the v2 faces.
 */
const MAIL_PATHS: readonly string[] = MAIL_PREVIEWS.map((p) => p.path);

interface Seen {
  v1Elements: string[];
  v1Loaded: string[];
  h1: string | null;
  text: string | null;
  html: string;
  body: string;
}

async function fontsAndCanvas(page: Page): Promise<Seen> {
  return page.evaluate(async (pattern) => {
    await document.fonts.ready;
    const v1 = new RegExp(pattern, 'i');
    const first = (el: Element | null) =>
      el ? (getComputedStyle(el).fontFamily.split(',')[0] ?? '').replace(/["']/g, '').trim() : null;
    const root =
      document.querySelector('[data-v2-shell]') ??
      document.querySelector('[data-v2-proof]') ??
      document.body;
    // Elements that draw text: the dev overlay, scripts and styles draw none of the page's own.
    const drawn = Array.from(document.body.querySelectorAll('*')).filter(
      (el) =>
        !el.closest('nextjs-portal, script, style, noscript, template') &&
        Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').trim()),
    );
    return {
      v1Elements: [
        ...new Set(
          drawn
            .filter((el) => v1.test(getComputedStyle(el).fontFamily))
            .map((el) => `${el.tagName.toLowerCase()}: ${getComputedStyle(el).fontFamily}`),
        ),
      ].slice(0, 20),
      v1Loaded: Array.from(document.fonts)
        .filter((f) => f.status === 'loaded' && v1.test(f.family))
        .map((f) => f.family.replace(/["']/g, '')),
      h1: first(root.querySelector('h1')),
      text: first(root),
      html: getComputedStyle(document.documentElement).backgroundColor,
      body: getComputedStyle(document.body).backgroundColor,
    };
  }, V1_FACE.source);
}

/** Every route the harness opens: this share's previews, email previews and kept pages. */
const ROUTES: { path: string; name: string; v1Page: boolean }[] = [
  ...PREVIEWS.map((p) => ({ path: p.path, name: p.name, v1Page: false })),
  ...MAIL_PREVIEWS.map((p) => ({ path: p.path, name: p.name, v1Page: false })),
  ...KEPT_PAGES.flatMap((p) => [
    { path: p.v1, name: `${p.name}, v1`, v1Page: true },
    { path: p.v2, name: `${p.name}, in the v2 shell`, v1Page: false },
  ]),
];

test.describe('fonts and canvas, 1280px light', () => {
  test.use({ viewport: { width: 1280, height: HEIGHT[1280] }, colorScheme: 'light' });

  for (const r of ROUTES) {
    test(`${r.name}: no Fraunces or Geist, IBM Plex on a v2 page, canvas recorded`, async ({
      page,
    }) => {
      if (r.v1Page) await openV1Page(page, r.path);
      else await openPreview(page, r.path);
      const seen = await fontsAndCanvas(page);

      // The canvas: recorded on every route, a known v1 leftover where it is cream. A failure on a
      // v2 page (below); a v1 page and an email preview are recorded only.
      const cream = [seen.html, seen.body].includes(V1_CREAM);
      test.info().annotations.push({
        type: cream ? 'v1 canvas (known leftover)' : 'canvas',
        description: `${r.path}: html ${seen.html}, body ${seen.body}`,
      });
      if (cream)
        console.log(`v1 canvas (known leftover): ${r.path} html ${seen.html} body ${seen.body}`);

      if (KNOWN_V1_BODY.includes(r.path) || MAIL_PATHS.includes(r.path)) {
        test.info().annotations.push({
          type: KNOWN_V1_BODY.includes(r.path) ? 'v1 body (known leftover)' : 'email preview',
          description: JSON.stringify({ v1Elements: seen.v1Elements, v1Loaded: seen.v1Loaded }),
        });
        if (seen.v1Elements.length || seen.v1Loaded.length)
          console.log(
            `v1 face (known leftover): ${r.path} ${JSON.stringify(seen.v1Elements)} loaded ${JSON.stringify(seen.v1Loaded)}`,
          );
        return;
      }

      expect(cream, `${r.path}: no v1 cream behind a v2 page`).toBe(false);
      expect(seen.v1Elements, `${r.path}: no element in Fraunces or Geist`).toEqual([]);
      expect(seen.v1Loaded, `${r.path}: no Fraunces or Geist face loaded`).toEqual([]);
      // The h1 face: recorded, not prescribed. Phase 0 changes no page, and the approved v2 screens
      // set no family on some h1s (they inherit the body face, IBM Plex Sans), so either IBM Plex
      // face is what the page shows now. Only a v1 face fails.
      if (seen.h1 !== null) {
        test.info().annotations.push({ type: 'h1 face', description: `${r.path}: ${seen.h1}` });
        console.log(`h1 face: ${r.path} ${seen.h1}`);
        expect(seen.h1, `${r.path}: the h1 is not a v1 face`).not.toMatch(V1_FACE);
      }
      expect(seen.text, `${r.path}: the text`).toBe('IBM Plex Sans');
    });
  }
});

// ── 3. Reduced motion on the new previews ───────────────────────────────────────────────────────

test.describe('safety net: reduced motion', () => {
  for (const p of NEW_PREVIEWS) {
    test(`${p.name}: no animation runs longer than 0.01 ms under reduced motion`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        reducedMotion: 'reduce',
        viewport: { width: 1280, height: HEIGHT[1280] },
      });
      const page = await context.newPage();
      await openPreview(page, p.path);
      const long = await page.evaluate(() =>
        document
          .getAnimations()
          .filter((a) => a.playState === 'running')
          .map((a) => {
            const t = a.effect?.getComputedTiming();
            const duration = Number(t?.duration ?? 0);
            const iterations = Number(t?.iterations ?? 1);
            const target = (a.effect as KeyframeEffect | null)?.target;
            return {
              what: `${a.constructor.name} on ${target ? target.tagName.toLowerCase() : 'none'}`,
              ms: duration * iterations,
            };
          })
          .filter((a) => !(a.ms <= 0.01)),
      );
      await context.close();
      expect(long).toEqual([]);
    });
  }
});

// ── 4. The non-page artefacts ───────────────────────────────────────────────────────────────────

/**
 * What could not be baselined here, and why. Read by the PR and by later phases.
 * - The report card `/r/<slug>/opengraph-image` reads the report's row (`getPublicReport`): the
 *   harness has no database, so there is no report to draw. Issue #426 baselines it, with the read
 *   stubbed, in apps/web/__tests__/v2/artefact-images.test.tsx, beside the client-report PDF's first
 *   page.
 * - The embed badge with a grade reads the latest report from the database likewise. The badge a
 *   domain with no report gets is drawn without one, for a domain too long to look up, and is
 *   baselined below.
 */
export const NOT_BASELINED = {
  '/r/<slug>/opengraph-image': 'needs a public report row; the harness has no database',
  '/embed/<domain> (with a grade)': 'needs a report row; the harness has no database',
} as const;

/** The social cards and icons: each route's PNG, compared as an image. */
const IMAGES = [
  { path: '/opengraph-image', name: 'artefact-og-default.png' },
  { path: '/blog/orphan-pages/opengraph-image', name: 'artefact-og-blog-orphan-pages.png' },
  { path: '/icon', name: 'artefact-icon.png' },
  { path: '/apple-icon', name: 'artefact-apple-icon.png' },
] as const;

/** A domain longer than 253 characters: the badge route answers before any database read. */
const NO_REPORT_DOMAIN = `${'a'.repeat(60)}.`.repeat(5) + 'com';

test.describe('safety net: artefacts', () => {
  // These open fixed routes, not the previews: one share draws them.
  test.skip(PART.k !== 1, 'the artefacts are drawn in the first share');

  for (const img of IMAGES) {
    test(`${img.path} as a PNG`, async ({ request }) => {
      const res = await request.get(img.path);
      expect(res.status(), img.path).toBe(200);
      expect(res.headers()['content-type'] ?? '').toContain('image/png');
      expect(await res.body()).toMatchSnapshot(img.name, { maxDiffPixelRatio: 0.002 });
    });
  }

  test('/embed/<domain> with no report: the badge HTML, and its picture', async ({
    page,
    request,
  }) => {
    const path = `/embed/${NO_REPORT_DOMAIN}`;
    const res = await request.get(path);
    expect(res.status()).toBe(400);
    expect(await res.text()).toMatchSnapshot('artefact-embed-no-report.html');
    await page.setViewportSize({ width: 600, height: 200 });
    await page.goto(path, { waitUntil: 'load' });
    await expect(page).toHaveScreenshot('artefact-embed-no-report.png');
  });

  for (const width of [1280, 390] as const) {
    for (const colorScheme of SCHEMES) {
      test(`the 404 page, ${width}px ${colorScheme}`, async ({ page }) => {
        await page.setViewportSize({ width, height: HEIGHT[width] });
        await page.emulateMedia({ colorScheme });
        const res = await page.goto('/this-page-does-not-exist-423', { waitUntil: 'load' });
        expect(res?.status()).toBe(404);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForLoadState('networkidle').catch(() => undefined);
        await settleAnimations(page);
        await pinYear(page);
        await fitViewportToPage(page);
        await expect(page).toHaveScreenshot(`artefact-404-${width}-${colorScheme}.png`);
      });
    }
  }
});
