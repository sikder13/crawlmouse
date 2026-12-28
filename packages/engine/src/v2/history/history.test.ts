/** The repair history's pure parts (issue #627): the rule versions, the stored lists, the partition. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FixTypeSchema } from '@crawlmouse/types/v2';
import {
  addressList,
  byByteOrder,
  everyOriginalPassed,
  MAX_ADDRESS_LENGTH,
  MAX_ORIGINALS,
  originalsList,
  partitionOriginals,
  RULE_VERSIONS,
  type OriginalStatus,
  type RepairState,
} from './index.js';

const at = (name: string) => `https://repair.lab.crawlmouse.com/${name}`;

describe('the rule versions', () => {
  it('names every fix type once, and nothing else', () => {
    expect(Object.keys(RULE_VERSIONS).sort()).toEqual([...FixTypeSchema.options].sort());
  });

  it('is 2 for the three rules that changed, and 1 for every other', () => {
    const second = Object.entries(RULE_VERSIONS).filter(([, v]) => v === 2);
    expect(second.map(([type]) => type).sort()).toEqual([
      'canonical_mismatch',
      'client_rendered_template',
      'js_only_navigation',
    ]);
    expect(RULE_VERSIONS.hreflang_gap).toBe(1);
    expect(new Set(Object.values(RULE_VERSIONS))).toEqual(new Set([1, 2]));
  });
});

describe('the stored address lists', () => {
  // U+FF5E is EF BD 9E in UTF-8 and U+1F400 is F0 9F 90 80, so the bytes put U+FF5E first. In UTF-16
  // U+1F400 starts with D83D, so JavaScript's `<` puts it first.
  const TILDE = at('\uff5e');
  const RAT = at('\u{1f400}');

  it('are in UTF-8 byte order where JavaScript’s own order differs', () => {
    expect([TILDE, RAT].sort()).toEqual([RAT, TILDE]);
    expect(addressList([RAT, TILDE])).toEqual([TILDE, RAT]);
  });

  it('compare as their bytes do', () => {
    const text = fc.string({ unit: 'binary', maxLength: 8 });
    fc.assert(
      fc.property(text, text, (a, b) => {
        expect(Math.sign(byByteOrder(a, b))).toBe(Buffer.compare(Buffer.from(a), Buffer.from(b)));
      }),
    );
  });

  it('hold an address once, as it was spelled', () => {
    expect(addressList([at('B'), at('a/'), at('B'), at('a')])).toEqual([
      at('B'),
      at('a'),
      at('a/'),
    ]);
  });

  it('are refused whole when empty, too long or holding an address out of bounds', () => {
    const many = Array.from({ length: MAX_ORIGINALS }, (_, i) => at(`p-${i}`));
    expect(originalsList(many)).toHaveLength(MAX_ORIGINALS);
    expect(originalsList([...many, at('one-more')])).toBeNull();
    // The bound is on the addresses, not on how often one was reported.
    expect(originalsList([...many, many[0]!])).toHaveLength(MAX_ORIGINALS);
    expect(originalsList([])).toBeNull();
    expect(originalsList([at('a'), ''])).toBeNull();
    const longest = at('x'.repeat(MAX_ADDRESS_LENGTH - at('').length));
    expect(originalsList([longest])).toEqual([longest]);
    expect(originalsList([at('a'), `${longest}x`])).toBeNull();
  });

  it('count an address in characters, as Postgres does, not in UTF-16 units', () => {
    const rats = '\u{1f400}'.repeat(MAX_ADDRESS_LENGTH);
    expect(rats.length).toBe(2 * MAX_ADDRESS_LENGTH);
    expect(originalsList([rats])).toEqual([rats]);
  });
});

/** The issue's fixture, as given. */
const FIXTURE = {
  rule: 'server-price',
  originalRuleVersion: '1',
  originalFailures: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
  baselineOtherPassingPages: 40,
  checks: [
    {
      id: 'partial',
      version: '1',
      pass: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'],
      fail: [],
      unknown: ['J'],
      expected: ['partial', 9, 0, 1],
    },
    {
      id: 'verified',
      version: '1',
      pass: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
      fail: [],
      unknown: [],
      expected: ['verified', 10, 0, 0],
    },
    {
      id: 'reopened',
      previous: 'verified',
      version: '1',
      pass: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'],
      fail: ['J'],
      unknown: [],
      expected: ['reopened', 9, 1, 0],
    },
    {
      id: 'scope_changed',
      version: '1',
      pass: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'K'],
      fail: [],
      unknown: ['J'],
      expected: ['partial', 9, 0, 1],
    },
    {
      id: 'rule_changed',
      version: '2',
      pass: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
      fail: [],
      unknown: [],
      expected: ['incomparable', 0, 0, 10],
    },
  ],
} as const;

const ORIGINALS = FIXTURE.originalFailures.map(at);
const seen = (names: readonly string[], status: OriginalStatus) =>
  names.map((n) => ({ url: at(n), status }));

function partition(
  observations: { url: string; status: OriginalStatus }[],
  over: { rule_version?: number; previous?: RepairState | null } = {},
) {
  return partitionOriginals({
    originals: ORIGINALS,
    originals_rule_version: Number(FIXTURE.originalRuleVersion),
    rule_version: 1,
    previous: null,
    observations,
    ...over,
  });
}
type Result = ReturnType<typeof partition>;
/** Passed is stored nowhere: what the four lists leave. */
const passedOf = (r: Result) =>
  ORIGINALS.length -
  r.failed_urls.length -
  r.unknown_urls.length -
  r.retired_urls.length -
  r.not_rechecked_urls.length;

describe('partitionOriginals', () => {
  describe.each(FIXTURE.checks)('the fixture’s $id', (c) => {
    const observations = [
      ...seen(c.pass, 'passed'),
      ...seen(c.fail, 'failed'),
      ...seen(c.unknown, 'unknown'),
    ];
    const over = {
      rule_version: Number(c.version),
      previous: 'previous' in c ? c.previous : null,
    };
    const tuple = (r: Result) => [
      r.state,
      passedOf(r),
      r.failed_urls.length,
      r.unknown_urls.length,
    ];

    it(`is ${c.expected.join(', ')}`, () => {
      expect(tuple(partition(observations, over))).toEqual(c.expected);
    });

    it('is the same with the 40 other healthy pages in the check', () => {
      const healthy = Array.from({ length: FIXTURE.baselineOtherPassingPages }, (_, i) =>
        at(`healthy-${i}`),
      ).map((url) => ({ url, status: 'passed' as const }));
      expect(partition([...healthy, ...observations], over)).toEqual(partition(observations, over));
    });
  });

  it('counts a failing address outside the originals, and names it in no list', () => {
    const r = partition([
      ...seen(FIXTURE.originalFailures, 'passed'),
      ...seen(['K', 'L'], 'failed'),
      ...seen(['M'], 'unknown'),
    ]);
    expect(r).toEqual({
      state: 'verified',
      failed_urls: [],
      unknown_urls: [],
      retired_urls: [],
      not_rechecked_urls: [],
      new_failures: 2,
    });
  });

  it('puts each status in its own list, and is not verified while one is left', () => {
    for (const [status, list] of [
      ['failed', 'failed_urls'],
      ['unknown', 'unknown_urls'],
      ['retired', 'retired_urls'],
      ['not_rechecked', 'not_rechecked_urls'],
    ] as const) {
      const r = partition([
        ...seen(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'], 'passed'),
        ...seen(['J'], status),
      ]);
      expect(r.state, status).toBe('partial');
      expect(r[list], status).toEqual([at('J')]);
      expect(passedOf(r), status).toBe(9);
      expect(everyOriginalPassed(r), status).toBe(false);
    }
    expect(everyOriginalPassed(partition(seen(FIXTURE.originalFailures, 'passed')))).toBe(true);
  });

  it('is reopened only where an original fails after a verified check', () => {
    const nine = seen(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'], 'passed');
    const failing = [...nine, ...seen(['J'], 'failed')];
    expect(partition(failing, { previous: 'partial' }).state).toBe('partial');
    expect(partition(failing, { previous: 'reopened' }).state).toBe('partial');
    expect(partition([...nine, ...seen(['J'], 'unknown')], { previous: 'verified' }).state).toBe(
      'partial',
    );
  });

  it('refuses a repeated or conflicting status, a missing one, and originals that are not a set', () => {
    const all = seen(FIXTURE.originalFailures, 'passed');
    expect(() => partition([...all, ...seen(['A'], 'passed')])).toThrow(/reported twice/);
    expect(() => partition([...all, ...seen(['A'], 'failed')])).toThrow(/passed and failed/);
    expect(() => partition([...all, ...seen(['K', 'K'], 'failed')])).toThrow(/reported twice/);
    expect(() => partition(all.filter((o) => o.url !== at('C')))).toThrow(/C has no status/);
    const base = { originals_rule_version: 1, rule_version: 1, previous: null, observations: all };
    expect(() => partitionOriginals({ ...base, originals: [] })).toThrow(/no originals/);
    expect(() => partitionOriginals({ ...base, originals: [...ORIGINALS, at('A')] })).toThrow(
      /listed twice/,
    );
  });

  it('gives each original one place, in byte order, whatever the statuses and their order', () => {
    const status = fc.constantFrom<OriginalStatus>(
      'passed',
      'failed',
      'unknown',
      'retired',
      'not_rechecked',
    );
    const names = fc.uniqueArray(fc.string({ unit: 'binary', minLength: 1, maxLength: 4 }), {
      minLength: 1,
      maxLength: 12,
    });
    fc.assert(
      fc.property(names, fc.array(status, { minLength: 12, maxLength: 12 }), (urls, statuses) => {
        const observations = urls.map((url, i) => ({ url, status: statuses[i]! }));
        const r = partitionOriginals({
          originals: urls,
          originals_rule_version: 1,
          rule_version: 1,
          observations: [...observations].reverse(),
          previous: null,
        });
        const lists = [r.failed_urls, r.unknown_urls, r.retired_urls, r.not_rechecked_urls];
        for (const l of lists) {
          expect(l).toEqual([...l].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
        }
        expect(lists.flat().sort()).toEqual(
          observations
            .filter((o) => o.status !== 'passed')
            .map((o) => o.url)
            .sort(),
        );
        expect(r.state === 'verified').toBe(
          statuses.every((s, i) => i >= urls.length || s === 'passed'),
        );
      }),
    );
  });
});
