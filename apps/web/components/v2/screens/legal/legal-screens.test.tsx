/**
 * Issue #425: the long-form screen and the pages drawn on it (privacy, terms, AUP, subprocessors,
 * /bot, /takedown's frame), the status screen and the checker screen, read from their render and
 * their source. Their words are held to v1's page by `app/(v2-kept)/kept-pages.test.tsx`; this file
 * holds the template's behaviour and the design rules the issue names for the new code.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LongformScreen, RAIL_FROM } from './LongformScreen';
import { PrivacyScreen } from './PrivacyScreen';
import { TermsScreen } from './TermsScreen';
import { AboutScreen } from './AboutScreen';
import { AupScreen } from './AupScreen';
import { SubprocessorsScreen } from './SubprocessorsScreen';
import { BotScreen } from './BotScreen';
import { ContactScreen } from './ContactScreen';
import { StatusScreen } from '../status/StatusScreen';
import { AiReadinessCheckerScreen } from '../ai-readiness/AiReadinessCheckerScreen';
import lf from '../../longform/longform.module.css';
import { KEPT_PREVIEW_INDEX } from '../../../../app/(v2-preview)/kept-preview/_lib/kept-index';
import {
  EXTRA_WIDTHS,
  PHASE_1B_SLUGS,
  SHADE_THRESHOLD,
  SUBPROCESSORS_SCROLL,
} from '../../../../../../tests/visual/kept-native';

vi.mock('next/navigation', async (actual) => ({
  ...(await actual<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => vi.stubEnv('V2_CHECKS_PUBLIC', '1'));
afterEach(() => vi.unstubAllEnvs());

const docOf = (el: ReactElement) =>
  new JSDOM(`<body>${renderToStaticMarkup(el)}</body>`).window.document;
const words = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

const sections = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ heading: `Part ${i + 1}`, body: <p>Body {i + 1}</p> }));

describe('LongformScreen', () => {
  it(`draws the contents rail and its disclosure from ${RAIL_FROM} sections`, () => {
    const doc = docOf(<LongformScreen title="T" sections={sections(RAIL_FROM)} />);
    const rail = doc.querySelector('[data-v2-contents="rail"]')!;
    const disclosure = doc.querySelector('[data-v2-contents="disclosure"]')!;
    expect([...rail.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '#part-1',
      '#part-2',
      '#part-3',
    ]);
    expect(disclosure.tagName).toBe('DETAILS');
    expect(disclosure.hasAttribute('open')).toBe(false);
    expect(words(disclosure.querySelector('summary'))).toBe(`On this page (${RAIL_FROM})`);
    expect([...doc.querySelectorAll('main h2')].map((h) => h.id)).toEqual([
      'part-1',
      'part-2',
      'part-3',
    ]);
  });

  it(`draws neither below ${RAIL_FROM} sections, and the narrow column`, () => {
    const doc = docOf(<LongformScreen title="T" sections={sections(RAIL_FROM - 1)} />);
    expect(doc.querySelector('[data-v2-contents]')).toBeNull();
    expect(doc.querySelector('[data-v2-longform]')!.className).toMatch(/norail/);
  });

  it('puts the date line, or the lead, under the title in the header; the intro first in the body', () => {
    const doc = docOf(
      <LongformScreen title="T" updated="Last updated: x" lead="Lead" intro={<p>Intro</p>} />,
    );
    const header = doc.querySelector('main > header')!;
    expect([...header.children].map((c) => c.tagName)).toEqual(['H1', 'P', 'P']);
    expect(words(header.querySelector('[data-v2-updated]'))).toBe('Last updated: x');
    expect(words(doc.querySelector('main > header + div > p'))).toBe('Intro');
  });

  // tests/visual/fonts.spec.ts reads the page's text face from `main p:not([data-v2-updated])` and
  // the date line, which is data set in Plex Mono, from `[data-v2-updated]`. This holds those
  // selectors to the elements they mean on each dated page.
  it.each([
    ['privacy', PrivacyScreen],
    ['terms', TermsScreen],
    ['aup', AupScreen],
    ['subprocessors', SubprocessorsScreen],
  ])('marks %s’s date line, so the first prose paragraph is the text', (_, Screen) => {
    const doc = docOf(<Screen />);
    const dated = doc.querySelectorAll('main [data-v2-updated]');
    expect(dated).toHaveLength(1);
    expect(words(dated[0]!)).toMatch(/^Last updated: /);
    expect(doc.querySelector('main p')).toBe(dated[0]);
    const prose = doc.querySelector('main p:not([data-v2-updated])')!;
    expect(prose.closest('header, details, nav')).toBeNull();
    expect(words(prose).length).toBeGreaterThan(80);
  });

  // A `<code>` that no long-form rule reaches falls to the global `code` face, v1's Geist Mono
  // (tests/visual/fonts.spec.ts and safety-net.spec.ts, /bot's lead). The containers are read from
  // the stylesheet's own `.<container> code` rules that set the v2 mono face.
  it.each([
    ['privacy', PrivacyScreen],
    ['terms', TermsScreen],
    ['aup', AupScreen],
    ['subprocessors', SubprocessorsScreen],
    ['bot', BotScreen],
  ])('sets each code sample on %s in a container whose code rule is v2 mono', (_, Screen) => {
    const css = strip(readFileSync(join(__dirname, '../../longform/longform.module.css'), 'utf8'));
    const containers = new Set<string>();
    for (const [, selectors, block] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!/font-family\s*:\s*var\(--v2-font-mono\)/.test(block!)) continue;
      for (const sel of selectors!.split(',')) {
        const m = /^\s*\.([\w-]+)\s+code\s*$/.exec(sel);
        if (m) containers.add(m[1]!);
      }
    }
    expect(containers.size).toBeGreaterThan(0);
    const doc = docOf(<Screen />);
    const codes = [...doc.querySelectorAll('main code')];
    for (const code of codes) {
      const reached = [...containers].some((c) => lf[c] && code.closest(`.${lf[c]}`));
      expect(reached, `"${words(code)}" is outside ${[...containers].join(', ')}`).toBe(true);
    }
  });

  it('has code samples in /bot’s header, so the check above covers the lead', () => {
    const doc = docOf(<BotScreen />);
    const lead = [...doc.querySelectorAll('main > header code')].map(words);
    expect(lead).toEqual(['Crawlmouse/2.0', 'CrawlmouseBot']);
  });

  // PR #482 review: at 390px the vendor table ran past its box with nothing to say it scrolls, so
  // the Region column read as cut off. The table opts into Table's `shade`: the strips that mark
  // the edge it continues past sit beside its scroll region.
  it('shades the edge the subprocessors table scrolls past', () => {
    const doc = docOf(<SubprocessorsScreen />);
    const table = doc.querySelector('main table[aria-label="Subprocessors"]')!;
    const region = table.closest('[data-v2-scroll-region]')!;
    const wrap = region.parentElement!;
    expect(wrap.className).toMatch(/_shade_/);
    expect([...wrap.children].map((c) => c.getAttribute('class')!.match(/_(\w+)_/)![1])).toEqual([
      'scroll',
      'edgeStart',
      'edgeEnd',
    ]);
    expect([...table.querySelectorAll('thead th')].map((th) => words(th))).toEqual([
      'Subprocessor',
      'Purpose',
      'Data',
      'Region',
    ]);
  });

  // tests/visual waits on this selector for the shade's mark before it captures the page.
  it('names the subprocessors table’s shaded scroll region in the visual harness’s selector', () => {
    const doc = docOf(<SubprocessorsScreen />);
    const found = doc.querySelectorAll(SUBPROCESSORS_SCROLL);
    expect(found).toHaveLength(1);
    expect(found[0]!.querySelector('table[aria-label="Subprocessors"]')).not.toBeNull();
    expect(found[0]!.parentElement!.className).toMatch(/_shade_/);
  });

  it('boxes a boxed section with its heading inside', () => {
    const doc = docOf(
      <LongformScreen title="T" sections={[{ heading: 'One', body: <p>a</p>, boxed: true }]} />,
    );
    const box = doc.querySelector('[data-v2-box]')!;
    expect(box.firstElementChild!.tagName).toBe('H2');
    expect(box.className).toMatch(/box/);
  });

  it('sits directly in the v2 shell, with no v1 wrapper', () => {
    const doc = docOf(<LongformScreen title="T" />);
    expect(doc.querySelector('[data-v2-shell] > [data-v2-legal][data-v2-native]')).not.toBeNull();
    expect(doc.querySelector('[data-v1-content]')).toBeNull();
  });
});

/** The class names acceptance criterion 1 lists, none of which these pages may carry. */
const V1_MARKERS =
  /\b(?:bg-cream|font-display|text-ink|border-oat|text-peach|bg-oat|rounded-card|bg-white|font-bold)\b/;

const SCREENS: [string, () => ReactElement][] = [
  ['privacy', () => <PrivacyScreen />],
  ['terms', () => <TermsScreen />],
  ['aup', () => <AupScreen />],
  ['subprocessors', () => <SubprocessorsScreen />],
  ['bot', () => <BotScreen />],
  ['about', () => <AboutScreen />],
  ['contact', () => <ContactScreen />],
  ['status', () => <StatusScreen report={{ version: '1.2.3', commit: 'abc1234' } as never} />],
  ['ai-readiness-checker', () => <AiReadinessCheckerScreen />],
];

describe.each(SCREENS)('the %s screen', (_name, render) => {
  it('carries no v1 class, one h1, one main, and a heading in each section', () => {
    const html = renderToStaticMarkup(render());
    expect(html).not.toMatch(V1_MARKERS);
    const doc = new JSDOM(`<body>${html}</body>`).window.document;
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(doc.querySelectorAll('main')).toHaveLength(1);
    expect(doc.querySelector('[data-v2-shell] > [data-v2-native]')).not.toBeNull();
  });

  it('has at most one orange element, the primary action, and it is a button', () => {
    const doc = docOf(render());
    const primary = doc.querySelectorAll('[data-v2-primary]');
    expect(primary.length).toBeLessThanOrEqual(1);
    for (const el of primary) expect(el.tagName).toBe('BUTTON');
  });

  it('draws no arrow on a link and no emoji', () => {
    const doc = docOf(render());
    for (const a of doc.querySelectorAll('a')) expect(words(a)).not.toMatch(/[→↗»←]/);
    const content = doc.querySelector('[data-v2-native]')!;
    expect(words(content).length).toBeGreaterThan(100);
    expect(words(content)).not.toMatch(/\p{Emoji_Presentation}/u);
  });
});

describe('the checker screen', () => {
  it('has the one orange element: its submit', () => {
    const doc = docOf(<AiReadinessCheckerScreen />);
    const primary = doc.querySelectorAll('[data-v2-primary]');
    expect(primary).toHaveLength(1);
    expect(primary[0]!.getAttribute('type')).toBe('submit');
    expect(primary[0]!.closest('form')?.getAttribute('aria-label')).toBe('Start an audit');
  });
});

/** The new code's files: the screens, their styles, and the long-form template's own files. */
const DIRS = [__dirname, join(__dirname, '../status'), join(__dirname, '../ai-readiness')];
const NEW_FILES = [
  ...DIRS.flatMap((d) =>
    readdirSync(d)
      .filter((f) => /\.(tsx|css)$/.test(f) && !/\.test\./.test(f))
      .map((f) => join(d, f)),
  ),
  join(__dirname, '../../longform/toc.ts'),
  join(__dirname, '../../longform/ContentsRail.tsx'),
];
const STYLES = [
  ...NEW_FILES.filter((f) => f.endsWith('.css')),
  join(__dirname, '../../longform/longform.module.css'),
];
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

describe('the new code keeps the design rules (acceptance criteria 3, 9, 12)', () => {
  it('reads the files it checks', () => {
    expect(NEW_FILES.filter((f) => f.endsWith('.css')).length).toBeGreaterThanOrEqual(3);
    expect(NEW_FILES.filter((f) => f.endsWith('.tsx')).length).toBeGreaterThanOrEqual(8);
  });

  it.each(NEW_FILES)('%s: no raw hex, gradient, glass, uppercase or infinite motion', (file) => {
    const text = strip(readFileSync(file, 'utf8'));
    expect(text).not.toMatch(/#[0-9a-f]{3,8}\b(?![-\w])/i);
    expect(text).not.toMatch(/(?:linear|radial|conic)-gradient\(|backdrop-filter/);
    expect(text).not.toMatch(/uppercase/);
    expect(text).not.toMatch(/\binfinite\b/);
  });

  it.each(STYLES)(
    '%s: no weight of 700 or more, in `font-weight` or the `font` shorthand',
    (file) => {
      const css = strip(readFileSync(file, 'utf8'));
      expect(css).not.toMatch(/font-weight\s*:\s*(?:[7-9]00|bold|bolder)/);
      expect(css).not.toMatch(/\bfont\s*:\s*(?:[7-9]00|bold)\b/);
    },
  );

  it('the long-form spinner is still under reduced motion: it stops, and the label stays', () => {
    const css = strip(readFileSync(join(__dirname, '../../longform/longform.module.css'), 'utf8'));
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toMatch(/\.spin\s*\{[^}]*animation:\s*none/);
  });

  it('the contents label is sentence case: no all-caps eyebrow in the long-form styles', () => {
    const css = strip(readFileSync(join(__dirname, '../../longform/longform.module.css'), 'utf8'));
    expect(css).not.toMatch(/text-transform\s*:\s*uppercase/);
  });
});

// The visual baselines (criterion 7): the eight pages at the six test widths, light and dark.
// visual.spec.ts draws 1280 and 390; safety-net.spec.ts draws the other four, in its own block, so
// CI's baseline proposal (which re-runs that spec's failures) redraws them.
describe('the eight native pages’ visual baselines', () => {
  const VISUAL = join(__dirname, '../../../../../../tests/visual');
  const source = (f: string) => readFileSync(join(VISUAL, f), 'utf8');
  /** safety-net.spec.ts's block for these pages: from its list of them to the next section. */
  const nativeBlock = () => {
    const spec = source('safety-net.spec.ts');
    const start = spec.indexOf('const NATIVE_PAGES = KEPT_PAGES.filter(');
    expect(start).toBeGreaterThan(-1);
    const end = spec.indexOf('// ── 2.', start);
    expect(end).toBeGreaterThan(start);
    return spec.slice(start, end);
  };

  it('the four extra widths live only in safety-net.spec.ts, not a spec of their own', () => {
    expect(existsSync(join(VISUAL, 'kept-native-v2.spec.ts'))).toBe(false);
    const spec = source('safety-net.spec.ts');
    expect(spec).toMatch(/import \{[^}]*\bEXTRA_WIDTHS\b[^}]*\} from '\.\/kept-native'/);
    expect(spec).toMatch(/import \{[^}]*\bPHASE_1B_SLUGS\b[^}]*\} from '\.\/kept-native'/);
    expect(nativeBlock()).toContain('(PHASE_1B_SLUGS as readonly string[]).includes(p.slug)');
  });

  it('names the eight kept previews this issue rebuilt, each once', () => {
    expect([...PHASE_1B_SLUGS].sort()).toEqual(
      [
        'aup',
        'ai-readiness-checker',
        'bot',
        'privacy',
        'status',
        'subprocessors',
        'takedown',
        'terms',
      ].sort(),
    );
    const kept = KEPT_PREVIEW_INDEX.map((p) => p.slug);
    for (const slug of PHASE_1B_SLUGS) expect(kept).toContain(slug);
  });

  it('draws the four widths visual.spec.ts does not, making the six test widths', () => {
    expect([...EXTRA_WIDTHS, 1280, 390].sort((a, b) => a - b)).toEqual([
      390, 800, 1024, 1180, 1280, 1440,
    ]);
    const spec = nativeBlock();
    expect(spec).toMatch(/for \(const width of EXTRA_WIDTHS\)/);
    expect(spec).toMatch(/for \(const colorScheme of SCHEMES\)/);
    expect(spec).toMatch(
      /toHaveScreenshot\(\s*`kept-\$\{p\.slug\}-v2-\$\{width\}-\$\{colorScheme\}\.png`/,
    );
    expect(source('pages.ts')).toMatch(/export const SCHEMES = \['light', 'dark'\]/);
  });

  // The shade's mark is set after load; a capture taken before it showed the phone table bare.
  it('waits for the subprocessors table’s scroll-edge mark before each capture, required at 390', () => {
    const visual = source('visual.spec.ts');
    const kept = visual.slice(visual.indexOf('for (const p of KEPT_PAGES)'));
    const wait = kept.indexOf('settleScrollEdges(page, SUBPROCESSORS_SCROLL, width === 390)');
    expect(wait).toBeGreaterThan(-1);
    const capture = kept.search(/toHaveScreenshot\(\s*`kept-\$\{p\.slug\}-v2-/);
    expect(capture).toBeGreaterThan(-1);
    expect(wait).toBeLessThan(capture);
    const extra = nativeBlock();
    const extraWait = extra.indexOf('settleScrollEdges(page, SUBPROCESSORS_SCROLL)');
    expect(extraWait).toBeGreaterThan(-1);
    expect(extraWait).toBeLessThan(extra.indexOf('toHaveScreenshot('));
  });

  // CI run on 4aac23767: the 390px capture drew the shade and still passed against baselines drawn
  // before it. The wait was not the cause: at Playwright's default per-pixel threshold (0.2), no
  // column of the shade's gradient counts as a changed pixel. The pixel distance below is
  // pixelmatch's, as Playwright 1.60 runs it (playwright-core coreBundle.js, `colorDelta`).
  describe('the subprocessors captures see the edge shade', () => {
    const tokens = readFileSync(join(__dirname, '../../../../styles/v2/tokens.css'), 'utf8');
    /** A token's hex value in the light block (`:root`) or in the dark one. */
    const hexOf = (name: string, scheme: 'light' | 'dark') => {
      const all = [...tokens.matchAll(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'gi'))];
      const hit = scheme === 'light' ? all[0] : all.at(-1);
      expect(hit, `${name} (${scheme}) in tokens.css`).toBeDefined();
      const h = hit![1]!;
      return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
    };
    const share = Number(/--v2-table-shade:[^;]*var\(--v2-fg\)\s*(\d+)%/.exec(tokens)?.[1]) / 100;
    const width = Number(
      /\.edgeEnd\s*\{[^}]*width:\s*(\d+)px/.exec(
        readFileSync(join(__dirname, '../../Table.module.css'), 'utf8'),
      )?.[1],
    );
    type Rgb = [number, number, number];
    const yiq = ([r, g, b]: Rgb) => [
      r * 0.29889531 + g * 0.58662247 + b * 0.11448223,
      r * 0.59597799 - g * 0.2741761 - b * 0.32180189,
      r * 0.21147017 - g * 0.52261711 + b * 0.31114694,
    ];
    const counts = (a: Rgb, b: Rgb, threshold: number) => {
      const [y1, i1, q1] = yiq(a);
      const [y2, i2, q2] = yiq(b);
      const d = 0.5053 * (y1! - y2!) ** 2 + 0.299 * (i1! - i2!) ** 2 + 0.1957 * (q1! - q2!) ** 2;
      return d > 35215 * threshold * threshold;
    };
    /** How many of the strip's columns, drawn over `surface`, count as changed at `threshold`. */
    const changedColumns = (surface: Rgb, fg: Rgb, threshold: number) =>
      Array.from({ length: width }, (_, x) => {
        const alpha = share * (1 - (x + 0.5) / width);
        const px = surface.map((c, k) => Math.round(c + (fg[k]! - c) * alpha)) as Rgb;
        return counts(px, surface, threshold);
      }).filter(Boolean).length;

    it('reads the shade from the tokens and the table', () => {
      expect(share).toBe(0.22);
      expect(width).toBe(14);
    });

    for (const scheme of ['light', 'dark'] as const) {
      for (const surface of ['--v2-s1', '--v2-bg']) {
        it(`${scheme}, on ${surface}: no column counts at 0.2, most do at SHADE_THRESHOLD`, () => {
          const fg = hexOf('--v2-fg', scheme);
          const bg = hexOf(surface, scheme);
          expect(changedColumns(bg, fg, 0.2)).toBe(0);
          expect(changedColumns(bg, fg, SHADE_THRESHOLD)).toBeGreaterThanOrEqual(width / 2);
        });
      }
    }

    it('is stricter than the default, so no check is loosened', () => {
      expect(SHADE_THRESHOLD).toBeGreaterThan(0);
      expect(SHADE_THRESHOLD).toBeLessThan(0.2);
    });

    it('compares each subprocessors capture at SHADE_THRESHOLD', () => {
      const visual = source('visual.spec.ts');
      const kept = visual.slice(visual.indexOf('for (const p of KEPT_PAGES)'));
      for (const block of [kept, nativeBlock()]) {
        expect(block).toContain("const shaded = p.slug === 'subprocessors';");
        expect(block).toContain('shaded ? { threshold: SHADE_THRESHOLD } : {}');
      }
    });
  });
});
