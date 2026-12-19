import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ONCE_SPECS } from '../../../../tests/visual/part';
import { differingPixels, pixelBox } from '../../../../tests/visual/region';

// tests/visual/login-kicker.spec.ts compares the kicker's area of each committed /login baseline
// with the page, with no tolerance: the whole-page check's 0.2% let baselines that still drew the
// kicker in capitals pass. These hold the comparison it relies on to "any changed channel counts".

const VISUAL = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../tests/visual');

const area = (width: number, height: number, fill: number[]) => ({
  width,
  height,
  data: Array.from({ length: width * height }, () => fill).flat(),
});

describe('differingPixels', () => {
  it('is 0 for identical areas', () => {
    expect(differingPixels(area(3, 2, [10, 20, 30, 255]), area(3, 2, [10, 20, 30, 255]))).toBe(0);
  });

  it.each([0, 1, 2, 3])('counts a pixel that differs by 1 in channel %i', (channel) => {
    const a = area(3, 2, [10, 20, 30, 255]);
    const b = area(3, 2, [10, 20, 30, 255]);
    const data = [...b.data];
    data[4 * 4 + channel] = data[4 * 4 + channel]! - 1;
    expect(differingPixels(a, { ...b, data })).toBe(1);
  });

  it('counts every differing pixel, not just whether one differs', () => {
    expect(differingPixels(area(4, 3, [0, 0, 0, 255]), area(4, 3, [255, 255, 255, 255]))).toBe(12);
  });

  it('refuses areas of different sizes', () => {
    expect(() => differingPixels(area(3, 2, [0, 0, 0, 0]), area(2, 3, [0, 0, 0, 0]))).toThrow(
      /differ in size/,
    );
  });

  it('refuses pixel data shorter than its area', () => {
    expect(() =>
      differingPixels(area(3, 2, [0, 0, 0, 0]), { width: 3, height: 2, data: [] }),
    ).toThrow(/does not match/);
  });
});

describe('pixelBox', () => {
  it('grows the box by the margin and rounds outward', () => {
    expect(
      pixelBox({ x: 10.4, y: 20.6, width: 50.2, height: 15.1 }, { width: 390, height: 900 }, 4),
    ).toEqual({ x: 6, y: 16, width: 59, height: 24 });
  });

  it('cuts the box to the image', () => {
    expect(
      pixelBox({ x: 1, y: 2, width: 400, height: 10 }, { width: 390, height: 900 }, 4),
    ).toEqual({ x: 0, y: 0, width: 390, height: 16 });
  });

  it('refuses a box outside the image', () => {
    expect(() =>
      pixelBox({ x: 500, y: 0, width: 10, height: 10 }, { width: 390, height: 900 }, 0),
    ).toThrow(/outside/);
  });
});

describe('login-kicker.spec.ts', () => {
  const source = readFileSync(join(VISUAL, 'login-kicker.spec.ts'), 'utf8');

  it('runs in every share, over the /login previews that share owns', () => {
    expect(ONCE_SPECS as readonly string[]).not.toContain('login-kicker.spec.ts');
    expect(source).toMatch(/\bPREVIEWS\b/);
  });

  it('allows no differing pixel in the kicker area and sets no tolerance', () => {
    expect(source).toMatch(/differingPixels\([^)]*\)[\s\S]{0,200}\)\.toBe\(0\)/);
    expect(source).not.toMatch(/maxDiffPixel|threshold/);
  });

  it('reads the committed baselines and never writes one', () => {
    expect(source).toContain('__snapshots__');
    expect(source).not.toMatch(/writeFile|toHaveScreenshot|toMatchSnapshot/);
  });
});
