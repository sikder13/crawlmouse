/**
 * The Readable sample line and the floor reasons (CTO note 058, condition 3), rendered from the check's
 * own `without_js.readable`: every count in the sentence is the record's, and a floor is named only
 * when the record says it held.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { READABLE_FLOOR } from '@crawlmouse/engine/v2/pipeline';
import type { Check } from '@crawlmouse/types/v2';
import { READABLE_FLOOR_COPY, readableSampleSentence } from './sentences';

type Sample = NonNullable<NonNullable<Check['without_js']>['readable']>;
const sample = (o: Partial<Sample> = {}): Sample => ({
  measured_pages: 22,
  graded_pages: 52,
  groups_measured: 10,
  groups_total: 10,
  covered_pages: 52,
  below_floor: { coverage: false, renders: false, large_group: false },
  large_groups: [],
  ...o,
});
const check = (readable?: Sample) =>
  ({
    without_js: readable ? { site_text_share: 0.9, readable } : { site_text_share: 0.9 },
  }) as Pick<Check, 'without_js'>;

describe('the Readable sample line', () => {
  it('pins the floors the copy names to the engine’s', () => {
    expect(READABLE_FLOOR_COPY).toEqual(READABLE_FLOOR);
  });

  it('says what a point was measured on', () => {
    expect(readableSampleSentence(check(sample()))).toBe(
      'Readable measured on 22 of 52 pages across 10 of 10 groups.',
    );
  });

  it('names the coverage floor with the record’s counts', () => {
    expect(
      readableSampleSentence(
        check(
          sample({
            measured_pages: 16,
            graded_pages: 270,
            groups_measured: 9,
            groups_total: 14,
            covered_pages: 108,
            below_floor: { coverage: true, renders: false, large_group: false },
          }),
        ),
      ),
    ).toBe(
      'Readable measured on 16 of 270 pages across 9 of 14 groups, so it is shown as a range: covered under 50% (the measured groups hold 108 of the 270 pages).',
    );
  });

  it('names the render floor, in the singular for one page and one group', () => {
    expect(
      readableSampleSentence(
        check(
          sample({
            measured_pages: 1,
            graded_pages: 9,
            groups_measured: 1,
            groups_total: 2,
            covered_pages: 8,
            below_floor: { coverage: false, renders: true, large_group: false },
          }),
        ),
      ),
    ).toBe(
      'Readable measured on 1 of 9 pages across 1 of 2 groups, so it is shown as a range: fewer than 5 renders (1 page measured, and 1 of the 2 groups has none).',
    );
  });

  it('names both floors when both held', () => {
    expect(
      readableSampleSentence(
        check(
          sample({
            measured_pages: 2,
            graded_pages: 150,
            groups_measured: 2,
            groups_total: 7,
            covered_pages: 3,
            below_floor: { coverage: true, renders: true, large_group: false },
          }),
        ),
      ),
    ).toBe(
      'Readable measured on 2 of 150 pages across 2 of 7 groups, so it is shown as a range: covered under 50% (the measured groups hold 3 of the 150 pages); fewer than 5 renders (2 pages measured, and 5 of the 7 groups have none).',
    );
  });

  it('names the large-group floor, each section with the record’s counts', () => {
    expect(
      readableSampleSentence(
        check(
          sample({
            measured_pages: 22,
            graded_pages: 202,
            groups_measured: 10,
            groups_total: 10,
            covered_pages: 202,
            below_floor: { coverage: false, renders: false, large_group: true },
            large_groups: [
              { key: '/products/{slug}', pages: 142, measured: 1 },
              { key: '/collections/{slug}', pages: 41, measured: 0 },
            ],
          }),
        ),
      ),
    ).toBe(
      'Readable measured on 22 of 202 pages across 10 of 10 groups, so it is shown as a range: a large section was measured on one page (/products/{slug}: 142 of the 202 pages); a large section was measured on no page (/collections/{slug}: 41 of the 202 pages).',
    );
  });

  it('still names the large-group floor when the record lists no section', () => {
    expect(
      readableSampleSentence(
        check(sample({ below_floor: { coverage: false, renders: false, large_group: true } })),
      ),
    ).toBe(
      'Readable measured on 22 of 52 pages across 10 of 10 groups, so it is shown as a range: a large section was measured on fewer than 2 pages.',
    );
  });

  it('says nothing for a check graded at another version, or with no share', () => {
    expect(readableSampleSentence(check())).toBeNull();
    expect(readableSampleSentence({ without_js: null })).toBeNull();
  });

  it('is built from the record: each count it prints is one the record holds, and a floor is named exactly when it held (property)', () => {
    const n = fc.nat({ max: 3000 });
    fc.assert(
      fc.property(
        n,
        n,
        n,
        n,
        n,
        fc.boolean(),
        fc.boolean(),
        n,
        fc.constantFrom(0, 1),
        (a, b, c, d, e, cov, ren, lp, lm) => {
          const large = lp % 2 === 1;
          const s = sample({
            measured_pages: a,
            graded_pages: b,
            groups_measured: c,
            groups_total: d,
            covered_pages: e,
            below_floor: { coverage: cov, renders: ren, large_group: large },
            large_groups: large ? [{ key: '/k/{slug}', pages: lp, measured: lm }] : [],
          });
          const line = readableSampleSentence(check(s))!;
          expect(line).toContain(
            `measured on ${a.toLocaleString('en-US')} of ${b.toLocaleString('en-US')} page`,
          );
          expect(line).toContain(
            `across ${c.toLocaleString('en-US')} of ${d.toLocaleString('en-US')} group`,
          );
          expect(line.includes('covered under 50%')).toBe(cov);
          expect(line.includes('fewer than 5 renders')).toBe(ren);
          expect(line.includes('a large section was measured')).toBe(large);
          if (large) expect(line).toContain(`(/k/{slug}: ${lp.toLocaleString('en-US')} of the`);
          expect(line.includes('shown as a range')).toBe(cov || ren || large);
        },
      ),
    );
  });
});
