import type { CellOf, Tone } from '../../../../lib/v2/view/home-story';
import { VERDICTS } from '../../verdicts';

/** The design's pill classes, by the product's pill state. */
const TONE: Record<string, Tone> = {
  ok: 'ok',
  warn: 'thin',
  unverified: 'ch',
  bad: 'bad',
  neutral: 'wait',
};

/** A verdict's pill on Home: the product's own words for it (FACTS I2), in the design's tones. */
export const verdictCell: CellOf = (verdict) => {
  const v = VERDICTS[verdict as keyof typeof VERDICTS];
  return { tone: TONE[v.state] ?? 'wait', label: v.label };
};
