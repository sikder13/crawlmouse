import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/registry';
import { LOGIN_SCREENSHOT, isLoginPreview } from '../../../../tests/visual/login-compare';

// visual.spec.ts compares the /login captures with LOGIN_SCREENSHOT over the whole-page options of
// playwright.config.ts. These run Playwright's own image comparator (the one toHaveScreenshot
// calls) on a synthetic page the size of /login at 390px light, with a change on one line of the
// order of the measured capitals-vs-sentence-case difference (region.ts: about 297 pixels of
// 390x2208).

const HERE = fileURLToPath(new URL('.', import.meta.url));
const VISUAL = resolve(HERE, '../../../../tests/visual');
const WEB = resolve(HERE, '../..');

// playwright-core is reached through @playwright/test, the dependency apps/web declares.
const fromTest = createRequire(
  createRequire(join(WEB, 'package.json')).resolve('@playwright/test/package.json'),
);
type Compare = (
  actual: Buffer,
  expected: Buffer,
  options?: object,
) => { errorMessage: string } | null;
const { utils } = fromTest('playwright-core/lib/coreBundle') as {
  utils: { getComparator: (mime: string) => Compare };
};
const { PNG } = fromTest('playwright-core/lib/utilsBundle') as {
  PNG: { sync: { write: (png: unknown) => Buffer } } & (new (o: {
    width: number;
    height: number;
  }) => { data: Buffer });
};
const compare = utils.getComparator('image/png');

/** The options playwright.config.ts gives every toHaveScreenshot, read from the config. */
function configScreenshotOptions(): Record<string, unknown> {
  const config = readFileSync(join(VISUAL, 'playwright.config.ts'), 'utf8');
  const block = config.match(/toHaveScreenshot:\s*\{([^}]*)\}/);
  if (!block) throw new Error('playwright.config.ts sets no toHaveScreenshot options');
  const ratio = block[1]!.match(/maxDiffPixelRatio:\s*([0-9.]+)/);
  expect(block[1]).not.toMatch(/\bthreshold\b|maxDiffPixels\b/);
  return { maxDiffPixelRatio: Number(ratio![1]) };
}

const W = 390;
const H = 2208;
const CANVAS = [0xf2, 0xf5, 0xfa];
const INK = [0x0e, 0x1a, 0x2f];

/**
 * A page of canvas with solid 3x11 ink strokes along one line, starting at `x0` every `step`
 * pixels: two kickers drawn with different strokes and spacing, as capitals and lower case are.
 */
function page(strokes: { x0: number; step: number; count: number }): Buffer {
  const png = new PNG({ width: W, height: H });
  for (let i = 0; i < W * H; i++) {
    png.data.set([...CANVAS, 255], i * 4);
  }
  for (let s = 0; s < strokes.count; s++) {
    for (let dy = 0; dy < 11; dy++) {
      for (let dx = 0; dx < 3; dx++) {
        const x = strokes.x0 + s * strokes.step + dx;
        png.data.set([...INK, 255], ((140 + dy) * W + x) * 4);
      }
    }
  }
  return PNG.sync.write(png);
}

const sentenceCase = page({ x0: 24, step: 6, count: 11 });
const capitals = page({ x0: 24, step: 9, count: 11 });

describe('the /login comparison in visual.spec.ts', () => {
  const whole = configScreenshotOptions();
  const login = { ...whole, ...LOGIN_SCREENSHOT };

  it('the synthetic kicker change is kicker-sized, under the whole-page allowance', () => {
    // Pixels that differ between the two pages: the strokes that do not share a position. Both
    // step by a multiple of 3 from x 24, so strokes either coincide (x 24, 42, 60, 78) or are apart.
    const differ = 2 * (11 - 4) * 3 * 11;
    expect(differ).toBe(462);
    expect(differ).toBeLessThan(W * H * (whole.maxDiffPixelRatio as number));
  });

  it('passes the kicker change with the whole-page options alone: why /login needs its own', () => {
    expect(compare(capitals, sentenceCase, whole)).toBeNull();
  });

  it('fails the kicker change with the /login options', () => {
    expect(compare(capitals, sentenceCase, login)?.errorMessage).toMatch(/pixels .* are different/);
  });

  it('fails the kicker change on the per-pixel count even when the ratio is left as configured', () => {
    expect(LOGIN_SCREENSHOT).not.toHaveProperty('maxDiffPixelRatio');
    expect(compare(capitals, sentenceCase, { ...whole, threshold: 0 })).toBeNull();
    expect(compare(capitals, sentenceCase, login)).not.toBeNull();
  });

  it('passes identical renders with the /login options', () => {
    expect(compare(sentenceCase, page({ x0: 24, step: 6, count: 11 }), login)).toBeNull();
    expect(compare(capitals, capitals, login)).toBeNull();
  });

  it('only narrows the whole-page comparison', () => {
    expect(LOGIN_SCREENSHOT.threshold).toBeLessThan(0.2); // pixelmatch's default, which the config keeps
    expect(LOGIN_SCREENSHOT.maxDiffPixels).toBeLessThanOrEqual(
      W * H * (whole.maxDiffPixelRatio as number),
    );
    expect(Object.keys(LOGIN_SCREENSHOT).sort()).toEqual(['maxDiffPixels', 'threshold']);
  });
});

/**
 * The one comparison option visual.spec.ts may set outside LOGIN_SCREENSHOT: the Subprocessors
 * kept-page capture at SHADE_THRESHOLD (kept-native.ts), chosen by its slug.
 */
const SUBPROCESSORS_SHADE = 'shaded ? { threshold: SHADE_THRESHOLD } : {}';
const SUBPROCESSORS_SHADED = "const shaded = p.slug === 'subprocessors';";

/**
 * Comparison options in visual.spec.ts other than the /login LOGIN_SCREENSHOT call and the one
 * Subprocessors SHADE_THRESHOLD use. Returns the offending matches; empty when there are none.
 */
function otherOptions(spec: string): string[] {
  const shade = spec.split(SUBPROCESSORS_SHADE).length - 1;
  if (shade !== 1) return [`${shade} Subprocessors SHADE_THRESHOLD uses, expected 1`];
  const rest = spec.replace(SUBPROCESSORS_SHADE, '');
  return rest.match(/maxDiffPixel\w*|\bthreshold\b\s*[:,}]/g) ?? [];
}

describe('which captures visual.spec.ts compares with the /login options', () => {
  const spec = readFileSync(join(VISUAL, 'visual.spec.ts'), 'utf8');

  it('is every /login preview and no other page', () => {
    const login = PREVIEWS.filter((p) => isLoginPreview(p.path)).map((p) => p.path);
    expect(login).toContain('/v2-preview/screens/login');
    expect(login.length).toBe(8);
    expect(login.every((p) => p.startsWith('/v2-preview/screens/login'))).toBe(true);
    expect(isLoginPreview('/v2-preview/screens/login-other')).toBe(false);
    expect(isLoginPreview('/v2-preview/screens/signup')).toBe(false);
  });

  it('passes LOGIN_SCREENSHOT to the /login captures only, and no other option anywhere', () => {
    expect(spec).toMatch(
      /if \(isLoginPreview\(p\.path\)\) await expect\(page\)\.toHaveScreenshot\(name, LOGIN_SCREENSHOT\);\s*else await expect\(page\)\.toHaveScreenshot\(name\);/,
    );
    expect(spec.match(/LOGIN_SCREENSHOT\)/g)).toHaveLength(1);
    expect(otherOptions(spec)).toEqual([]);
  });

  it('allows SHADE_THRESHOLD on the Subprocessors kept-page capture only', () => {
    expect(spec).toContain(SUBPROCESSORS_SHADED);
    expect(spec.split(SUBPROCESSORS_SHADE)).toHaveLength(2);
    expect(spec).toMatch(
      /toHaveScreenshot\(\s*`kept-\$\{p\.slug\}-v2-\$\{width\}-\$\{colorScheme\}\.png`,\s*shaded \? \{ threshold: SHADE_THRESHOLD \} : \{\},\s*\);/,
    );
  });

  it('fails when another option is added anywhere in visual.spec.ts', () => {
    const mutated = [
      // a threshold on another capture
      spec.replace(
        'toHaveScreenshot(`footer-${width}-${colorScheme}.png`)',
        'toHaveScreenshot(`footer-${width}-${colorScheme}.png`, { threshold: 0.3 })',
      ),
      // a threshold on the other preview captures
      spec.replace(
        'else await expect(page).toHaveScreenshot(name);',
        'else await expect(page).toHaveScreenshot(name, { threshold: 0.3 });',
      ),
      // an option on the /login captures beside LOGIN_SCREENSHOT
      spec.replace(
        'toHaveScreenshot(name, LOGIN_SCREENSHOT)',
        'toHaveScreenshot(name, { ...LOGIN_SCREENSHOT, threshold: 0.3 })',
      ),
      // a ratio or a pixel count on a mail capture
      spec.replace(
        'toHaveScreenshot(`${p.slug}-${width}-${colorScheme}.png`)',
        'toHaveScreenshot(`${p.slug}-${width}-${colorScheme}.png`, { maxDiffPixelRatio: 0.5 })',
      ),
      spec.replace(
        'toHaveScreenshot(`${p.slug}-${width}-${colorScheme}.png`)',
        'toHaveScreenshot(`${p.slug}-${width}-${colorScheme}.png`, { maxDiffPixels: 900 })',
      ),
      // a second SHADE_THRESHOLD use, or the shorthand form
      spec.replace(
        'toHaveScreenshot(`kept-${p.slug}-v1-${width}.png`)',
        'toHaveScreenshot(`kept-${p.slug}-v1-${width}.png`, shaded ? { threshold: SHADE_THRESHOLD } : {})',
      ),
      spec.replace(
        'toHaveScreenshot(`kept-${p.slug}-v1-${width}.png`)',
        'toHaveScreenshot(`kept-${p.slug}-v1-${width}.png`, { threshold })',
      ),
    ];
    for (const m of mutated) {
      expect(m).not.toBe(spec);
      expect(otherOptions(m)).not.toEqual([]);
    }
  });
});
