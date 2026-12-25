import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WEB_ROOT, contrast, parseTokens, tokenMap } from './_lib/tokens-css';

/**
 * Issue #505 (UI-16b): the signed-in pages' surfaces, read from the tokens and the stylesheets. What
 * a browser makes of them, in Chromium and in Firefox, is tests/visual/app-surfaces.spec.ts.
 */
const decls = parseTokens();
const root = tokenMap(decls, 'root');
const dark = new Map([...root, ...tokenMap(decls, 'dark-media')]);
const css = (path: string) =>
  readFileSync(join(WEB_ROOT, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const channels = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/** OKLab lightness, 0 to 100: equal steps look equal, which WCAG contrast is not near black. */
function lightness(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return 100 * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s);
}

const value = (name: string) => dark.get(`--v2-${name}`)!.value;
/** The rail: 70% of the canvas over black, as its color-mix() declares. */
function rail(): string {
  expect(value('railbg')).toBe('color-mix(in srgb, var(--v2-bg) 70%, #000 30%)');
  const mixed = channels(value('bg')).map((c) => Math.round(c * 0.7));
  return `#${mixed.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

describe('signed-in surfaces, dark', () => {
  it('measures lightness against known values', () => {
    expect(lightness('#ffffff')).toBeCloseTo(100, 1);
    expect(lightness('#000000')).toBeCloseTo(0, 5);
    expect(lightness('#808080')).toBeCloseTo(60, 0);
  });

  it('steps up from rail to canvas to card to hover, each by at least 2 points and at most 6', () => {
    const steps = [rail(), value('bg'), value('s1'), value('s2')].map(lightness);
    for (let i = 1; i < steps.length; i += 1) {
      const step = steps[i]! - steps[i - 1]!;
      expect(step, `step ${i}`).toBeGreaterThanOrEqual(2);
      expect(step, `step ${i}`).toBeLessThanOrEqual(6);
    }
  });

  it('draws the hairline round a card, a table and the rail at 1.6:1 or more on both sides', () => {
    for (const side of [rail(), value('bg'), value('s1')]) {
      expect(contrast(value('app-line'), side), side).toBeGreaterThanOrEqual(1.6);
    }
  });

  it('draws the rule between rows at 1.35:1 or more on a card, fainter than the card’s edge', () => {
    expect(contrast(value('app-line2'), value('s1'))).toBeGreaterThanOrEqual(1.35);
    expect(lightness(value('app-line2'))).toBeLessThan(lightness(value('app-line')));
  });

  it('keeps a control’s edge stronger than a hairline', () => {
    expect(lightness(value('ctl')) - lightness(value('app-line'))).toBeGreaterThan(10);
  });

  it('gives a card no shadow', () => {
    expect(value('card-shadow')).toBe('none');
  });
});

describe('signed-in surfaces, light', () => {
  it('keeps palette 1’s hairlines: the account lines are the lines of every v2 page', () => {
    expect(root.get('--v2-app-line')?.value).toBe(root.get('--v2-line')?.value);
    expect(root.get('--v2-app-line2')?.value).toBe(root.get('--v2-line2')?.value);
    expect(root.get('--v2-card-line')?.value).toBe('var(--v2-line)');
  });
});

describe('the signed-in shell', () => {
  it('sets the three hairline tokens from the account lines, the card’s included', () => {
    // --v2-card-line resolves its var() at :root, so setting --v2-line here would not reach it.
    const frame =
      /\.frame\.frame\s*\{([^}]*)\}/.exec(css('components/v2/AccountShell.module.css'))?.[1] ?? '';
    expect(frame).toMatch(/--v2-line:\s*var\(--v2-app-line\);/);
    expect(frame).toMatch(/--v2-line2:\s*var\(--v2-app-line2\);/);
    expect(frame).toMatch(/--v2-card-line:\s*var\(--v2-app-line\);/);
  });

  it('ends a table without a rule under its last row header, as under its last cells', () => {
    expect(css('components/v2/AccountShell.module.css')).toMatch(
      /\.main table tbody tr:last-child th\s*\{\s*border-bottom: 0;\s*\}/,
    );
  });

  it('edges the dashboard’s text field as every other field, in the control colour', () => {
    const field =
      /\.inp\s*\{([^}]*)\}/.exec(
        css('components/v2/screens/dashboard-pro/ProDashboardScreen.module.css'),
      )?.[1] ?? '';
    expect(field).toMatch(/border:\s*1px solid var\(--v2-ctl\);/);
  });
});

describe('the canvas behind a v2 page', () => {
  it('is the v2 canvas and text on html and body wherever a v2 shell is on the page', () => {
    const rule =
      /html:has\(\[data-v2-shell\]\),\s*html:has\(\[data-v2-shell\]\) body\s*\{([^}]*)\}/.exec(
        css('app/globals.css'),
      )?.[1] ?? '';
    expect(rule).toMatch(/background-color:\s*var\(--v2-bg\);/);
    expect(rule).toMatch(/(?:^|[\s;])color:\s*var\(--v2-fg\);/);
  });
});
