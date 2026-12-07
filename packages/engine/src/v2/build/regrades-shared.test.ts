/**
 * At an AI-letter grade version the builder computes the fix effects twice: over the four-part AI
 * grade (detectorOutcomes), then over the letter (withEffects). Both regrade the same inputs over
 * the same fixes, so with the one Regrades gradeAssembled gives them, the second pass rebuilds no link
 * structure the first built. On the recorded check, whose fixes both passes rank alike, it builds none:
 * as many structures as at a version with one pass.
 */
import { describe, expect, it } from 'vitest';
import { recordedBuild } from '../../../fixtures/v2/build/recorded.js';
import type { Regrades } from '../grade/effects.js';
import { GRADE_VERSION } from '../grade/weights.js';
import { structureOf, structureOnce, type StructureOf } from '../grade/technical-seo.js';
import { assemble } from './assemble.js';
import { readBatches } from './batches.js';
import { gradeAssembled } from './grade.js';
import { AI_LETTER_GRADE_VERSION } from './grade-versions.js';
import type { BuildInput } from './types.js';

function buildsAt(version: string) {
  const base = recordedBuild();
  const input: BuildInput = { ...base, check: { ...base.check, grade_version: version } };
  const assembled = assemble(
    input,
    readBatches(input.batches, input.check, input.lineage.worker_release),
  );
  let n = 0;
  let asked = 0;
  const compute: StructureOf = (i) => (n++, structureOf(i));
  const once = structureOnce(compute);
  // `asked` counts each regrade's look-up through the shared Regrades, built or kept
  const regrades: Regrades = {
    structureFor: (i) => (asked++, once(i)),
    applied: new WeakMap(),
  };
  const graded = gradeAssembled(input, assembled, null, regrades);
  return { n, asked, graded };
}

describe('the fix effects at an AI-letter version, with one Regrades for both passes', () => {
  it('build as many link structures as at the version with one pass', () => {
    const one = buildsAt(GRADE_VERSION);
    const two = buildsAt(AI_LETTER_GRADE_VERSION);
    expect(one.graded.outcomes.some((o) => o.state === 'detected')).toBe(true);
    expect(one.n).toBeGreaterThanOrEqual(1);
    expect(two.n).toBe(one.n);
    // the letter pass looked its structures up in the same Regrades: it did not build them elsewhere
    expect(two.asked).toBeGreaterThan(one.asked);
  });
});
