/**
 * Issue #426, Phase 2: the v2 rule breaks and off-token surfaces it fixes.
 *
 * - A: the listed labels no longer set capitals; under components/v2 only the three marketing
 *   "coming" tags (Home, Pricing, Product) still do.
 * - B: the global error page draws only with colours tokens.css declares, at weight 600 at most, with
 *   text and button contrast of 4.5:1 or more in both schemes.
 * - C: the root, blog and report share cards and the two icons draw with v2 token colours, none of
 *   v1's cream, peach or ink, and no weight above 600; their words are unchanged. The cards set
 *   their text in IBM Plex, which they hand satori (lib/v2/share-fonts.ts).
 *
 * The PDF's fonts and colours are held in lib/v2/reports/pdf.test.ts; the Product page's chapter
 * numbering in components/v2/screens/product/product-screen.test.tsx.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/og', () => ({
  ImageResponse: class {
    constructor(
      public element: ReactElement,
      public options: { width: number; height: number },
    ) {}
  },
}));
vi.mock('@/lib/sentry-lazy', () => ({ reportToSentry: async () => null }));

const WEB = join(__dirname, '..', '..');
const TOKENS_CSS = readFileSync(join(WEB, 'styles/v2/tokens.css'), 'utf8');
const DARK_AT = TOKENS_CSS.indexOf('@media (prefers-color-scheme: dark)');
const V1_HEX = ['#fdfaf5', '#ff7849', '#1a1a18'];

/** The value tokens.css declares for `--name`, in its light :root (or its first dark block). */
function tokenValue(name: string, scheme: 'light' | 'dark'): string | undefined {
  const from = scheme === 'light' ? TOKENS_CSS.slice(0, DARK_AT) : TOKENS_CSS.slice(DARK_AT);
  return new RegExp(`--${name.replace(/^--/, '')}:\\s*([^;]+);`).exec(from)?.[1]?.trim();
}

/** Every hex colour tokens.css declares, lower case. */
const TOKEN_HEXES = new Set(
  [...TOKENS_CSS.matchAll(/#[0-9a-fA-F]{6}\b/g)].map((m) => m[0].toLowerCase()),
);

const hexesIn = (s: string) => [
  ...new Set([...s.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase())),
];

/** Weights a markup or stylesheet sets, from CSS (`font-weight:700`) and the `font:` shorthand. */
const weightsIn = (s: string) => [
  ...[...s.matchAll(/font-weight:\s*(\w+)/g)].map((m) => m[1]!),
  ...[...s.matchAll(/(?:^|[;{\s"])font:\s*(\d{3})\s/g)].map((m) => m[1]!),
];

// ── A. All-caps labels ──────────────────────────────────────────────────────────────────────────

/** The declarations of `selector`'s first rule (outside any at-rule) in a stylesheet. */
function declarations(css: string, selector: string): string {
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const at = flat.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`no rule ${selector}`);
  return flat.slice(at, flat.indexOf('}', at));
}

describe('A: the labels the issue lists set no capitals', () => {
  const css = (file: string) => readFileSync(join(WEB, 'components/v2', file), 'utf8');
  it.each([
    ['screens/login/Login.module.css', '.kicker'],
    ['screens/crawl/CrawlScreen.module.css', '.eye'],
    ['screens/trial-end/TrialEndScreen.module.css', '.teLh'],
    ['screens/agencies/AgenciesScreen.module.css', '.grades [data-v2-grade] > div:first-child'],
    ['screens/agencies/AgenciesScreen.module.css', '.plans thead th'],
    ['screens/check/CheckPageScreen.module.css', '.body .crawlerTable thead th'],
    ['longform/longform.module.css', '.body th'],
    ['longform/longform.module.css', '.narrow dt'],
    ['longform/longform.module.css', '.tocHead'],
    ['screens/pricing/Pricing.module.css', '.m2 .mat tr.grp td'],
    ['screens/pricing/Pricing.module.css', '.m2 .every .tag'],
  ])('%s %s', (file, selector) => {
    const rule = declarations(css(file), selector);
    expect(rule).not.toMatch(/text-transform/);
    // The letter-spacing that was there only for capitals went with them.
    expect(rule).not.toMatch(/letter-spacing:\s*0\.0\d+em/);
  });

  it('under components/v2, only the three marketing "coming" tags still set capitals', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.css')) files.push(p);
      }
    };
    walk(join(WEB, 'components/v2'));
    const hits = files.flatMap((f) =>
      readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('}')
        .filter((rule) => /text-transform:\s*uppercase/.test(rule))
        .map((rule) => `${relative(WEB, f)} ${rule.split('{')[0]!.trim().replace(/\s+/g, ' ')}`),
    );
    expect(hits).toEqual([
      'components/v2/screens/home/Home.module.css .m2 .k2, .m2 .pillk, .m2 .badge, .m2 .steps2 span, .m2 .coming',
      'components/v2/screens/pricing/Pricing.module.css .m2 .k2, .m2 .coming',
      'components/v2/screens/product/ProductScreen.module.css .m2 .k2, .m2 .pillk, .m2 .badge, .m2 .steps2 span, .m2 .coming',
    ]);
  });
});

// ── B. The global error page ────────────────────────────────────────────────────────────────────

/** WCAG 2 relative luminance and contrast ratio. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe('B: the global error page', () => {
  it('inlines v2 token values by name, light and dark, as tokens.css declares them', async () => {
    const { GLOBAL_ERROR_TOKENS } = await import('../../lib/v2/global-error-style');
    for (const [name, [light, dark]] of Object.entries(GLOBAL_ERROR_TOKENS)) {
      expect(tokenValue(name, 'light'), name).toBe(light);
      // --v2-focus is var(--v2-sec) in dark; its value is --v2-sec's.
      const declared = tokenValue(name, 'dark');
      const resolved = declared?.startsWith('var(')
        ? tokenValue(declared.slice(6, -1), 'dark')
        : declared;
      expect(resolved, name).toBe(dark);
    }
  });

  it('uses the fallback stack the v2 body token declares after IBM Plex', async () => {
    const { GLOBAL_ERROR_FONT } = await import('../../lib/v2/global-error-style');
    expect(tokenValue('v2-font-body', 'light')).toBe(`var(--font-plex-sans), ${GLOBAL_ERROR_FONT}`);
  });

  it('renders no weight above 600 and only colours tokens.css declares, and none of v1', async () => {
    const { default: GlobalError } = await import('../../app/global-error');
    const html = renderToStaticMarkup(
      <GlobalError error={new Error('boom')} reset={() => undefined} />,
    );
    expect(html).not.toMatch(/font-weight:\s*(700|800|900|bold)/);
    for (const w of weightsIn(html)) expect(Number(w), w).toBeLessThanOrEqual(600);
    const hexes = hexesIn(html);
    expect(hexes.length).toBeGreaterThan(4);
    for (const h of hexes) expect(TOKEN_HEXES.has(h), h).toBe(true);
    for (const v1 of ['#f26a2e', '#14161a', '#eceae6', '#f7f8fa', '#13161b'])
      expect(html.toLowerCase()).not.toContain(v1);
    // The button in acc with on-acc text, 8px radius, a focus ring.
    expect(html).toContain('background:var(--v2-acc);color:var(--v2-on-acc)');
    expect(html).toMatch(/\.gerr button\{[^}]*border-radius:8px/);
    expect(html).toContain('outline:2px solid var(--v2-focus)');
  });

  it.each([
    ['light', 0],
    ['dark', 1],
  ] as const)('%s: text and button contrast at least 4.5:1', async (_scheme, i) => {
    const { GLOBAL_ERROR_TOKENS: t } = await import('../../lib/v2/global-error-style');
    const bg = t['v2-bg'][i];
    expect(contrast(t['v2-fg'][i], bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t['v2-fg2'][i], bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t['v2-sec'][i], bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t['v2-on-acc'][i], t['v2-acc'][i])).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps its words', async () => {
    const { default: GlobalError } = await import('../../app/global-error');
    const { SUPPORT_COPY } = await import('../../lib/v2/copy/support');
    const html = renderToStaticMarkup(
      <GlobalError error={new Error('boom')} reset={() => undefined} />,
    );
    for (const words of [
      'crawlmouse',
      SUPPORT_COPY.global.title,
      SUPPORT_COPY.global.what,
      SUPPORT_COPY.error.retry,
      SUPPORT_COPY.error.support,
    ])
      expect(html).toContain(words);
  });
});

// ── C. Share cards and icons ────────────────────────────────────────────────────────────────────

type Drawn = {
  element: ReactElement;
  options: { width: number; height: number; fonts?: { name: string; weight: number }[] };
};

/** The faces a card hands satori, by family and weight. */
const facesOf = (r: unknown) => (r as Drawn).options.fonts?.map((f) => `${f.name} ${f.weight}`);
const PLEX_FACES = ['IBM Plex Sans Condensed 600', 'IBM Plex Sans 400', 'IBM Plex Mono 400'];

/** A card's text is set in IBM Plex: the families it names are Plex's, and no generic face. */
function expectPlex(markup: string) {
  const families = [...new Set([...markup.matchAll(/font-family:([^;"]+)/g)].map((m) => m[1]))];
  expect(families).toContain('IBM Plex Sans');
  expect(families).toContain('IBM Plex Sans Condensed');
  for (const f of families) expect(f).toMatch(/^IBM Plex (Sans|Sans Condensed|Mono)$/);
  expect(markup).not.toMatch(/sans-serif|serif|system-ui/);
}
const markupOf = (r: unknown) =>
  renderToStaticMarkup((r as Drawn).element)
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&');

function expectV2Image(markup: string) {
  const hexes = hexesIn(markup);
  expect(hexes.length).toBeGreaterThan(1);
  for (const h of hexes) expect(TOKEN_HEXES.has(h), h).toBe(true);
  for (const v1 of V1_HEX) expect(markup.toLowerCase()).not.toContain(v1);
  expect(markup).toContain('#f2f5fa'); // the v2 canvas
  for (const w of weightsIn(markup)) expect(Number(w), w).toBeLessThanOrEqual(600);
  expect(markup).not.toMatch(/font-family:serif|text-transform|fraunces|geist/i);
}

describe('C: the share images’ tokens', () => {
  it('SHARE_TOKENS are tokens.css’s light values', async () => {
    const { SHARE_TOKENS } = await import('../../lib/v2/social-card');
    for (const [name, value] of Object.entries(SHARE_TOKENS))
      expect(tokenValue(name, 'light'), name).toBe(value);
    expect(Object.values(SHARE_TOKENS).some((v) => V1_HEX.includes(v))).toBe(false);
  });
});

describe('C: the share cards’ faces (rule 4)', () => {
  it('are the IBM Plex TrueType files, read whole: Condensed 600, Sans 400, Mono 400', async () => {
    const { SHARE_FONT_DIR, SHARE_FONT_FILES, shareFonts } =
      await import('../../lib/v2/share-fonts');
    const { FONT_DIR } = await import('../../lib/v2/reports/pdf');
    expect(SHARE_FONT_DIR).toBe(FONT_DIR);
    const fonts = shareFonts();
    expect(fonts.map((f) => `${f.name} ${f.weight}`)).toEqual(PLEX_FACES);
    fonts.forEach((f, i) => {
      const file = readFileSync(join(WEB, SHARE_FONT_DIR, SHARE_FONT_FILES[i]!.file));
      expect(Buffer.from(f.data).equals(file), f.name).toBe(true);
      expect(f.style).toBe('normal');
    });
    // Read once for the process.
    expect(shareFonts()).toBe(fonts);
  });

  it('are traced into each card route, which reads them from disk', () => {
    const config = readFileSync(join(WEB, 'next.config.mjs'), 'utf8');
    expect(config).toContain(`'opengraph-image': ['./lib/v2/reports/fonts/IBMPlex*.ttf']`);
    expect(config).toContain(`'/og/': ['./lib/v2/reports/fonts/IBMPlex*.ttf']`);
  });
});

describe('C: the favicon and apple icon', () => {
  it.each([
    ['icon', 32],
    ['apple-icon', 180],
  ] as const)('%s: the mouse mark on the v2 canvas at %ipx, no letter', async (file, px) => {
    const mod = await import(`../../app/${file}.tsx`);
    expect(mod.size).toEqual({ width: px, height: px });
    expect(mod.contentType).toBe('image/png');
    const markup = markupOf(mod.default());
    expectV2Image(markup);
    expect(markup).toContain('<svg');
    expect(markup).toContain('viewBox="0 0 48 44"');
    expect(markup).not.toMatch(/>C</);
    expect((mod.default() as Drawn).options).toEqual({ width: px, height: px });
  });
});

describe('C: the root share card', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['', 'V1_SHARE_CARD'],
    ['1', 'V2_SHARE_CARD'],
  ] as const)('V2_CHECKS_PUBLIC=%j: %s’s words, on the v2 tokens, 1200×630', async (flag, key) => {
    vi.resetModules();
    vi.stubEnv('V2_CHECKS_PUBLIC', flag);
    const copy = (await import('../../lib/seo/site-copy'))[key];
    const og = await import('../../app/opengraph-image');
    expect(og.alt).toBe(copy.alt);
    expect(og.size).toEqual({ width: 1200, height: 630 });
    const r = og.default() as unknown as Drawn;
    expect(r.options).toMatchObject({ width: 1200, height: 630 });
    expect(facesOf(r)).toEqual(PLEX_FACES);
    const markup = markupOf(r);
    expectV2Image(markup);
    expectPlex(markup);
    for (const words of [copy.headline, copy.sub, copy.footer, 'Crawlmouse', 'crawlmouse.com'])
      expect(markup).toContain(`>${words}<`);
    expect(markup).toContain('viewBox="0 0 48 44"');
  });
});

describe('C: the blog post card', () => {
  it('the post’s title, on the v2 tokens, 1200×630, its words unchanged', async () => {
    const { POSTS_BY_SLUG } = await import('../../lib/blog/posts');
    const og = await import('../../app/blog/[slug]/opengraph-image');
    expect(og.alt).toBe('A Crawlmouse guide to internal linking and site structure');
    expect(og.size).toEqual({ width: 1200, height: 630 });
    const r = (await og.default({ params: Promise.resolve({ slug: 'orphan-pages' }) })) as unknown;
    expect((r as Drawn).options).toMatchObject({ width: 1200, height: 630 });
    expect(facesOf(r)).toEqual(PLEX_FACES);
    const markup = markupOf(r);
    expectV2Image(markup);
    expectPlex(markup);
    expect(markup).toContain(`>${POSTS_BY_SLUG.get('orphan-pages')!.title}<`);
    expect(markup).toContain('>The Crawlmouse blog<');
    expect(markup).toContain('>crawlmouse.com · internal linking, graded<');
    const none = markupOf(await og.default({ params: Promise.resolve({ slug: 'no-such-post' }) }));
    expect(none).toContain('>The Crawlmouse blog<');
  });
});
