import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AI_LETTER_OUT_OF } from './ai-letter.js';
import { gradeVersionOf } from './grade-versions.js';
import { READABLE_FLOOR, READABLE_POINT_GRADE_VERSION } from './readable-point.js';
import { renderBuildSpec, SPEC_URL } from './spec.js';

describe('docs/specs/v2/20a-check-builder.md', () => {
  it('is exactly what the code and the recorded fixture render it to', () => {
    expect(readFileSync(SPEC_URL, 'utf8')).toBe(renderBuildSpec());
  });
});

describe('the Readable-point grade version (CTO notes 058 and 059)', () => {
  it('is documented with the version, the switch and each floor the code holds', () => {
    const spec = renderBuildSpec();
    expect(spec).toContain('## The Readable-point grade version');
    expect(spec).toContain('V2_READABLE_POINT');
    expect(spec).toContain(`\`${READABLE_POINT_GRADE_VERSION}\``);
    expect(spec).toContain(`${READABLE_FLOOR.min_covered_share * 100}%`);
    expect(spec).toContain(`fewer than ${READABLE_FLOOR.min_measured_pages} pages`);
    expect(spec).toContain(`${READABLE_FLOOR.large_group_share * 100}% or more`);
    expect(spec).toContain('`without_js.readable`');
  });
});

describe('the AI-letter grade versions (CTO notes 058 and 061)', () => {
  it('are documented with the switch, each version, the formula and what withholds the letter', () => {
    const spec = renderBuildSpec();
    expect(spec).toContain('## The AI-letter grade versions');
    expect(spec).toContain('V2_AI_LETTER_THREE_PARTS');
    for (const s of SETTINGS) expect(spec).toContain(`\`${gradeVersionOf(s)}\``);
    expect(spec).toContain(`× 100 / ${AI_LETTER_OUT_OF}`);
    expect(spec).toContain('`ai_readability.total_from`');
    expect(spec).toContain('`check_not_scored`');
    for (const r of [
      'too_few_crawlers_measured',
      'blocked_by_choice',
      'readable_unmeasured',
      'signals_unmeasured',
    ])
      expect(spec).toContain(`\`${r}\``);
  });
});

const SETTINGS = [
  { readablePoint: false, aiLetter: false },
  { readablePoint: true, aiLetter: false },
  { readablePoint: false, aiLetter: true },
  { readablePoint: true, aiLetter: true },
];
