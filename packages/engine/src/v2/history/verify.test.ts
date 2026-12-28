/**
 * Verification with the repair history on (issue #627), through buildCheck: a fix that has originals
 * is verified only when every one of them passed under the same rule version. Each case is also built
 * without the history, where the lifecycle verifies the fix, so the history is what holds it open.
 */
import { describe, expect, it } from 'vitest';
import type { CrawlPage, LinkEdge } from '@crawlmouse/types/v2';
import { recordedBuild } from '../../../fixtures/v2/build/recorded.js';
import { crawlRow, edge, oneBatchBuild, SITE } from '../../../fixtures/v2/build/rows.js';
import { fixWithHistory } from '../../../fixtures/v2/diff/builders.js';
import { buildCheck } from '../build/build.js';
import type { BuildInput } from '../build/types.js';
import { fingerprintKey, fingerprintOf } from '../detectors/fingerprint.js';
import { builtHistory, type OriginalsGeneration } from './index.js';

const HOME = 'https://repair.lab.crawlmouse.com';
const TARGET = `${HOME}/old-price`;
const NAMES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
const ORIGINALS = NAMES.map((n) => `${HOME}/${n}`);

const { fix: drafted, events } = fixWithHistory(1, 'marked_done', { type: 'redirect_chain' });
/** A redirect_chain fix marked done: ten pages linked to an address that redirected twice. */
const FIX = {
  ...drafted,
  site_id: SITE,
  fingerprint: fingerprintOf(fingerprintKey('redirect_chain', TARGET)),
};
const generation = (over: Partial<OriginalsGeneration> = {}): OriginalsGeneration => ({
  fix_id: FIX.id,
  fingerprint: FIX.fingerprint,
  rule_id: 'redirect_chain',
  generation: 1,
  rule_version: 1,
  urls: ORIGINALS,
  verified: false,
  ...over,
});

const row = (url: string, links_out: number): CrawlPage =>
  crawlRow({ url, outcome: 'fetched', status: 200, links_out });

/** A check on which the target answers at once; `timedOut` originals gave no answer. */
function recheck(timedOut: readonly string[], extra: Partial<BuildInput> = {}): BuildInput {
  const reads = ORIGINALS.filter((u) => !timedOut.includes(u));
  const edges: LinkEdge[] = [
    ...ORIGINALS.map((u) => edge(HOME, u)),
    ...reads.map((u) => edge(u, TARGET)),
  ];
  const pages = [
    row(HOME, ORIGINALS.length),
    row(TARGET, 0),
    ...reads.map((u) => row(u, 1)),
    ...timedOut.map((url) => crawlRow({ url, outcome: 'failed' })),
  ];
  return { ...oneBatchBuild(HOME, pages, edges), fixes: [FIX], events, ...extra };
}
const built = (input: BuildInput) => {
  const b = buildCheck(input);
  return { ...b, fix: b.fixes.find((f) => f.id === FIX.id)! };
};

describe('verification with the originals known', () => {
  it('9 of 10 passed and one timed out: the fix stays open', () => {
    const input = recheck([ORIGINALS[9]!]);
    expect(built(input).fix.status, 'without the history').toBe('verified_resolved');

    const b = built({ ...input, repair_history: [generation()] });
    expect(b.repair_history!.rechecks).toMatchObject([
      { state: 'partial', failed_urls: [], unknown_urls: [ORIGINALS[9]], not_rechecked_urls: [] },
    ]);
    expect(b.fix.status).not.toBe('verified_resolved');
    expect(b.fix.rank).not.toBeNull();
    expect(b.fix_events.map((e) => e.kind)).not.toContain('verified');
  });

  it('10 of 10 passed: it is verified', () => {
    const b = built(recheck([], { repair_history: [generation()] }));
    expect(b.repair_history!.rechecks).toMatchObject([{ state: 'verified', new_failures: 0 }]);
    expect(b.fix.status).toBe('verified_resolved');
    expect(b.fix_events.map((e) => e.kind)).toContain('verified');
  });

  it('every original passed under another rule version: it is not verified', () => {
    const b = built(recheck([], { repair_history: [generation({ rule_version: 7 })] }));
    expect(b.repair_history!.rechecks).toMatchObject([
      { state: 'incomparable', originals_rule_version: 7, rule_version: 1 },
    ]);
    expect(b.repair_history!.rechecks[0]!.unknown_urls).toEqual(ORIGINALS);
    expect(b.fix.status).not.toBe('verified_resolved');
  });

  it('an original gone for good keeps it from verifying, and is told apart from a failure', () => {
    const input = recheck([]);
    const pages = [
      ...input.batches.flatMap((b) => (b as { pages: CrawlPage[] }).pages),
      crawlRow({ url: `${HOME}/gone`, outcome: 'fetched', status: 404 }),
    ];
    const edges = (input.batches[0] as { link_edges: LinkEdge[] }).link_edges;
    const b = built({
      ...oneBatchBuild(HOME, pages, edges),
      fixes: [FIX],
      events,
      repair_history: [generation({ urls: [...ORIGINALS, `${HOME}/gone`] })],
    });
    expect(b.repair_history!.rechecks[0]).toMatchObject({
      state: 'partial',
      failed_urls: [],
      retired_urls: [`${HOME}/gone`],
    });
    expect(b.fix.status).not.toBe('verified_resolved');
  });

  it('a fix with no originals keeps the lifecycle’s own answer', () => {
    const b = built(recheck([ORIGINALS[9]!], { repair_history: [] }));
    expect(b.repair_history!.rechecks).toEqual([]);
    expect(b.fix.status).toBe('verified_resolved');
  });
});

describe('what the built check carries', () => {
  it('has no repair_history when the input had none, and is otherwise the same check', () => {
    const off = buildCheck(recordedBuild());
    expect('repair_history' in off).toBe(false);
    const { repair_history, ...on } = buildCheck({ ...recordedBuild(), repair_history: [] });
    expect(on).toEqual(off);
    // Every detected fix's own list, of the length the fix counts.
    const lengths = new Map(repair_history!.affected.map((a) => [a.fingerprint, a.urls.length]));
    expect(off.fixes.length).toBeGreaterThan(5);
    for (const f of off.fixes) expect(lengths.get(f.fingerprint), f.type).toBe(f.affected_pages);
  });

  it('keeps no address list on a fix or in diff_inputs', () => {
    const b = buildCheck({ ...recordedBuild(), repair_history: [] });
    for (const f of b.fixes) expect(Object.keys(f)).not.toContain('affected_urls');
    expect(Object.keys(b.diff_inputs).sort()).toEqual(
      Object.keys(buildCheck(recordedBuild()).diff_inputs).sort(),
    );
  });

  it('says every original failed when the same check is read again', () => {
    const { affected } = buildCheck({ ...recordedBuild(), repair_history: [] }).repair_history!;
    const generations = affected.map(
      (a, i): OriginalsGeneration => ({
        fix_id: `f0000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        fingerprint: a.fingerprint,
        rule_id: a.rule_id,
        generation: 1,
        rule_version: a.rule_version,
        urls: a.urls,
        verified: false,
      }),
    );
    const { rechecks } = buildCheck({
      ...recordedBuild(),
      repair_history: generations,
    }).repair_history!;
    expect(rechecks).toHaveLength(affected.length);
    for (const [i, r] of rechecks.entries()) {
      expect(r.failed_urls, affected[i]!.rule_id).toHaveLength(affected[i]!.urls.length);
      expect(r.new_failures).toBe(0);
    }
  });

  it('counts a failing page outside the originals', () => {
    const url = `${HOME}/k`;
    const record = {
      type: 'orphan_pages',
      fingerprint: FIX.fingerprint,
      state: 'detected',
      affected_urls: [url, url],
    };
    const { rechecks } = builtHistory([generation({ rule_id: 'orphan_pages' })], {
      records: [{ family: 'structure', record } as never],
      pages: [],
      assembled: { content: new Map(), edges: [], access_tests: [] },
      empty_roots: new Set(),
      rows: new Map(),
      render: null,
    });
    expect(rechecks[0]).toMatchObject({
      state: 'partial',
      failed_urls: [],
      not_rechecked_urls: ORIGINALS,
      new_failures: 1,
    });
  });
});
