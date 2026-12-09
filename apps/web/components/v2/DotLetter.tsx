/**
 * A grade drawn as a 7×9 dot matrix, lit dots against dim unlit cells, one pitch for every letter.
 * `withheld` draws an empty cell: no letter is asserted. The letter is also its accessible name, so
 * the dots are not read out one by one. It holds no styles: the caller names the class of the svg and
 * of a lit dot (the approved product page's readout, the shared report's grade cards).
 */
// prettier-ignore
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  A: ['0011100', '0110110', '1100011', '1100011', '1111111', '1100011', '1100011', '1100011', '1100011'],
  B: ['1111110', '1100011', '1100011', '1100011', '1111110', '1100011', '1100011', '1100011', '1111110'],
  C: ['0111110', '1100011', '1100000', '1100000', '1100000', '1100000', '1100000', '1100011', '0111110'],
  D: ['1111100', '1100110', '1100011', '1100011', '1100011', '1100011', '1100011', '1100110', '1111100'],
  F: ['1111111', '1100000', '1100000', '1100000', '1111110', '1100000', '1100000', '1100000', '1100000'],
  '+': ['00000', '00000', '00100', '00100', '11111', '00100', '00100', '00000', '00000'],
  '-': ['00000', '00000', '00000', '00000', '11111', '00000', '00000', '00000', '00000'],
  ' ': ['0000000', '0000000', '0000000', '0000000', '0000000', '0000000', '0000000', '0000000', '0000000'],
};

const ROWS = 9;
const PITCH = 10;
const RADIUS = 4.55;
const GAP = 1;

/** The glyphs a grade is drawn from; throws on a character no glyph draws. */
function glyphsOf(text: string): (readonly string[])[] {
  if (text === 'withheld') return [GLYPHS[' ']!];
  return [...text.replace('−', '-')].map((ch) => {
    if (!Object.hasOwn(GLYPHS, ch)) throw new Error(`The readout draws no "${ch}" (in "${text}")`);
    return GLYPHS[ch]!;
  });
}

export function DotLetter({
  text,
  className,
  onClassName,
}: {
  text: string;
  className?: string;
  onClassName?: string;
}) {
  const circles: { x: number; y: number; on: boolean }[] = [];
  let x0 = 0;
  for (const glyph of glyphsOf(text)) {
    glyph.forEach((row, y) =>
      [...row].forEach((v, x) => circles.push({ x: x0 + x, y, on: v === '1' })),
    );
    x0 += glyph[0]!.length + GAP;
  }
  const width = (x0 - GAP) * PITCH;
  return (
    <svg
      className={className}
      viewBox={`0 0 ${width} ${ROWS * PITCH}`}
      role="img"
      aria-label={text === 'withheld' ? 'Grade withheld' : `Grade ${text.replace('-', '−')}`}
    >
      {circles.map((c) => (
        <circle
          key={`${c.x}-${c.y}`}
          cx={c.x * PITCH + PITCH / 2}
          cy={c.y * PITCH + PITCH / 2}
          r={RADIUS}
          className={c.on ? onClassName : undefined}
        />
      ))}
    </svg>
  );
}
