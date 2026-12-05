import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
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
