/**
 * Compare one area of two screenshots pixel for pixel. The whole-page check (visual.spec.ts) lets
 * 0.2% of a page's pixels differ, which is more than a short line of text: on /login at 390px light
 * the kicker drawn in capitals and the kicker drawn as written differ by about 297 pixels of
 * 390x2208, about 0.03%, so a baseline that still drew the old capitals passed. This module is what
 * a strict check of a small area uses instead: no tolerance at all inside the area.
 */

export type Box = { x: number; y: number; width: number; height: number };

/** Decoded pixels of one area, RGBA, row by row. */
export type Pixels = { width: number; height: number; data: ArrayLike<number> };

/**
 * An element's CSS box grown by `margin` pixels on each side, rounded outward to whole pixels and
 * cut to the image. Rounding outward keeps a glyph's anti-aliased edge inside the area.
 */
export function pixelBox(box: Box, image: { width: number; height: number }, margin: number): Box {
  const x0 = Math.max(0, Math.floor(box.x - margin));
  const y0 = Math.max(0, Math.floor(box.y - margin));
  const x1 = Math.min(image.width, Math.ceil(box.x + box.width + margin));
  const y1 = Math.min(image.height, Math.ceil(box.y + box.height + margin));
  if (x1 <= x0 || y1 <= y0) {
    throw new Error(
      `the area ${JSON.stringify(box)} is outside the ${image.width}x${image.height} image`,
    );
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * How many pixels differ between two areas of the same size: a pixel counts when any of its four
 * channels differs at all. Areas of different sizes are an error, not a count.
 */
export function differingPixels(a: Pixels, b: Pixels): number {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`areas differ in size: ${a.width}x${a.height} and ${b.width}x${b.height}`);
  }
  const n = a.width * a.height;
  if (a.data.length !== n * 4 || b.data.length !== n * 4) {
    throw new Error('pixel data does not match the area size');
  }
  let count = 0;
  for (let i = 0; i < n * 4; i += 4) {
    if (
      a.data[i] !== b.data[i] ||
      a.data[i + 1] !== b.data[i + 1] ||
      a.data[i + 2] !== b.data[i + 2] ||
      a.data[i + 3] !== b.data[i + 3]
    ) {
      count += 1;
    }
  }
  return count;
}
