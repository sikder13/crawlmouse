/**
 * The grade readout of the approved Home: a 7×9 dot matrix per glyph, lit dots against dim unlit
 * ones. `withheld` draws an empty cell, so no letter is asserted. Pure, so the server draws the
 * finished letter and the page's script only animates it.
 */
const ROWS = 9;
const GAP = 1;
const PITCH = 10;
const RADIUS = 4.55;

const GLYPHS: Record<string, readonly string[]> = {
  A: [
    '0011100',
    '0110110',
    '1100011',
    '1100011',
    '1111111',
    '1100011',
    '1100011',
    '1100011',
    '1100011',
  ],
  B: [
    '1111110',
    '1100011',
    '1100011',
    '1100011',
    '1111110',
    '1100011',
    '1100011',
    '1100011',
    '1111110',
  ],
  C: [
    '0111110',
    '1100011',
    '1100000',
    '1100000',
    '1100000',
    '1100000',
    '1100000',
    '1100011',
    '0111110',
  ],
  D: [
    '1111100',
    '1100110',
    '1100011',
    '1100011',
    '1100011',
    '1100011',
    '1100011',
    '1100110',
    '1111100',
  ],
  F: [
    '1111111',
    '1100000',
    '1100000',
    '1100000',
    '1111110',
    '1100000',
    '1100000',
    '1100000',
    '1100000',
  ],
  '+': ['00000', '00000', '00100', '00100', '11111', '00100', '00100', '00000', '00000'],
  '-': ['00000', '00000', '00000', '00000', '11111', '00000', '00000', '00000', '00000'],
  ' ': [
    '0000000',
    '0000000',
    '0000000',
    '0000000',
    '0000000',
    '0000000',
    '0000000',
    '0000000',
    '0000000',
  ],
};

export interface Dot {
  cx: number;
  cy: number;
  /** Lit in the glyph. */
  on: boolean;
  row: number;
}

export interface Readout {
  viewBox: string;
  r: number;
  dots: Dot[];
  label: string;
}

/** `text`: a grade ("B", "A-", "B+", "A−") or "withheld". */
export function readout(text: string): Readout {
  const glyphs = text === 'withheld' ? [' '] : [...text.replace('−', '-')];
  const dots: Dot[] = [];
  let x0 = 0;
  for (const ch of glyphs) {
    const g = GLYPHS[ch];
    if (!g) throw new Error(`No readout glyph for ${JSON.stringify(ch)}`);
    g.forEach((line, y) =>
      [...line].forEach((v, x) =>
        dots.push({
          cx: (x0 + x) * PITCH + PITCH / 2,
          cy: y * PITCH + PITCH / 2,
          on: v === '1',
          row: y,
        }),
      ),
    );
    x0 += g[0]!.length + GAP;
  }
  const width = (x0 - GAP) * PITCH;
  return {
    viewBox: `0 0 ${width} ${ROWS * PITCH}`,
    r: RADIUS,
    dots,
    label: text === 'withheld' ? 'Grade withheld' : `Grade ${text.replace('-', '−')}`,
  };
}

export const READOUT_ROWS = ROWS;
