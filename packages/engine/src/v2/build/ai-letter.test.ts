/**
 * The AI letter from Access, Readable and Signals (letter-options.md (b), CTO notes 058 and 061),
 * behind its own switch: total = (Access + Readable + Signals) × 100 / 80 on the letter scale, Quotable
 * shown and not in the score. Every figure below is worked by hand from the components given, not
 * read from the code under test.
 */
import { describe, expect, it } from 'vitest';
import { AiReadabilitySchema } from '@crawlmouse/types/v2';
import type { AccessMeasure } from '../grade/access.js';
import { aiReadability } from '../grade/ai-readability.js';
import type { Measure } from '../grade/numbers.js';
import {
  AI_LETTER_OUT_OF,
  AI_LETTER_PARTS,
  AI_LETTER_REASONS,
  aiLetter,
  type AiLetterComponents,
} from './ai-letter.js';

const point = (score: number): Measure => ({ score, range: null });
const range = (min: number, max: number): Measure => ({ score: null, range: { min, max } });
const access = (m: Measure, reason: AccessMeasure['reason'] = null): AccessMeasure => ({
  ...m,
  reason,
  scored_from: null,
});
const UNSCORED_QUOTABLE = range(0, 20);

const components = (over: Partial<AiLetterComponents> = {}): AiLetterComponents => ({
  access: access(point(37.2)),
  readable: point(30),
  quotable: UNSCORED_QUOTABLE,
  cut_short: false,
  signals: point(10),
  ...over,
});

describe('the three parts and their scale', () => {
  it('is Access, Readable and Signals, out of 40 + 30 + 10 = 80', () => {
    expect([...AI_LETTER_PARTS]).toEqual(['access', 'readable', 'signals']);
    expect(AI_LETTER_OUT_OF).toBe(80);
  });
});

describe('the total, from Access, Readable and Signals only', () => {
  it.each([
    // [access, readable, signals, total worked by hand, letter on the v1 scale]
    [37.2, 30, 10, 96.5, 'A'], // 77.2 × 1.25
    [25, 30, 5, 75, 'B'], // 60 × 1.25
    [40, 9.3, 10, 74.13, 'B-'], // 59.3 × 1.25 = 74.125, half away from zero
    [0, 0, 0, 0, 'F'],
    [40, 30, 10, 100, 'A'],
  ])('A %d + R %d + S %d gives %d, %s', (a, r, s, total, letter) => {
    const g = aiLetter(
      components({ access: access(point(a)), readable: point(r), signals: point(s) }),
    );
    expect(g).toMatchObject({ withheld: false, withheld_reasons: [], total, grade: letter });
    expect(AiReadabilitySchema.safeParse(g).success).toBe(true);
  });

  it('names the parts the total is from, with their maxima, on a given letter and a withheld one', () => {
    const parts = { access: 40, readable: 30, signals: 10 };
    expect(aiLetter(components()).total_from).toEqual(parts);
    expect(aiLetter(components({ readable: range(0, 30) })).total_from).toEqual(parts);
    expect(Object.keys(parts)).toEqual([...AI_LETTER_PARTS]);
  });

  it('leaves Quotable out of the total when it has a score', () => {
    const g = aiLetter(components({ quotable: point(20) }));
    expect(g).toMatchObject({ withheld: false, total: 96.5 });
    expect(g.components.quotable).toEqual({ score: 20, max: 20, heuristic: true, range: null });
  });

  it('keeps Quotable shown, unscored with its range, and does not withhold for it', () => {
    const g = aiLetter(components());
    expect(g.withheld).toBe(false);
    expect(g.components.quotable).toEqual({
      score: null,
      max: 20,
      heuristic: true,
      range: { min: 0, max: 20 },
    });
    // the four-part grade withholds the same components for Quotable alone
    expect(aiReadability(components()).withheld_reasons).toEqual(['quotable_unmeasured']);
  });

  it('keeps the other components exactly as the four-part grade gives them', () => {
    const four = aiReadability(components());
    const three = aiLetter(components());
    expect(three.components).toEqual(four.components);
    expect(three.scored_from_fewer_crawlers).toBe(four.scored_from_fewer_crawlers);
  });
});

describe('the withheld reasons stay categorical', () => {
  it.each([
    [
      'Access: too few crawlers measured',
      { access: access(range(0, 30), 'too_few_crawlers_measured') },
      ['too_few_crawlers_measured'],
    ],
    [
      'Access: blocked by the site’s choice',
      { access: access(range(0, 40), 'blocked_by_choice') },
      ['blocked_by_choice'],
    ],
    [
      'Readable under its floor (a range)',
      { readable: range(10.64, 24.27) },
      ['readable_unmeasured'],
    ],
    ['Signals unmeasured', { signals: range(0, 10) }, ['signals_unmeasured']],
    [
      'all three at once, in the four-part grade’s order',
      {
        access: access(range(0, 30), 'too_few_crawlers_measured'),
        readable: range(0, 30),
        signals: range(0, 10),
      },
      ['too_few_crawlers_measured', 'readable_unmeasured', 'signals_unmeasured'],
    ],
  ] as const)('%s withholds the letter', (_name, over, reasons) => {
    const g = aiLetter(components(over as Partial<AiLetterComponents>));
    expect(g).toMatchObject({ withheld: true, total: null, grade: null });
    expect(g.withheld_reasons).toEqual(reasons);
    expect(g.withheld_reasons).not.toContain('quotable_unmeasured');
    expect(AiReadabilitySchema.safeParse(g).success).toBe(true);
  });

  it('names exactly the reasons AI_LETTER_REASONS lists, over every way a part can be unscored and a crawl cut short', () => {
    const seen = new Set(
      [
        { access: access(range(0, 30), 'too_few_crawlers_measured') },
        { access: access(range(0, 40), 'blocked_by_choice') },
        { readable: range(0, 30) },
        { signals: range(0, 10) },
        { quotable: range(0, 20) },
        { cut_short: true },
      ].flatMap((over) => aiLetter(components(over)).withheld_reasons),
    );
    expect([...seen].sort()).toEqual([...AI_LETTER_REASONS].sort());
  });

  it('a component given as a range withholds the letter, and its range is kept', () => {
    const g = aiLetter(components({ readable: range(7.8, 25.8) }));
    expect(g.withheld).toBe(true);
    expect(g.components.readable).toEqual({
      score: null,
      max: 30,
      heuristic: false,
      range: { min: 7.8, max: 25.8 },
    });
  });

  it('mirrors the Access range when Access withholds', () => {
    const g = aiLetter(components({ access: access(range(0, 30), 'too_few_crawlers_measured') }));
    expect(g.access_range).toEqual({ min: 0, max: 30 });
  });
});
