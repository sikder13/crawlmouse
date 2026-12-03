/** quotable/unseal-lib.ts: counting each side against the bar, the sealed verdicts and the committed labels. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditSample, combined, committedLabels, sealedVerdicts, table } from './unseal-lib.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'unseal-'));

describe('unsealing', () => {
  const ids = Array.from({ length: 32 }, (_, i) => `p${String(i + 1).padStart(3, '0')}`);

  it('counts each side against the bar, both passes agreeing, from verdicts and labels built by hand', () => {
    // q: pages 1–30 fail, 31–32 pass. Labels: 27 say no on both passes, 1 yes, 1 na, 1 split; both passing pages yes.
    const verdicts = new Map(ids.map((id, i) => [`${id}:q`, i < 30 ? 'fail' : 'pass'] as const));
    const answer = (i: number): [string, string] =>
      i < 27
        ? ['no', 'no']
        : i === 27
          ? ['yes', 'yes']
          : i === 28
            ? ['na', 'na']
            : i === 29
              ? ['no', 'yes']
              : ['yes', 'yes'];
    const lines = ids.flatMap((id, i) =>
      [0, 1].map((p) => ({
        id,
        labeller: `m pass ${p + 1}`,
        answers: { q: [answer(i)[p]!, ''] as [string, string] },
      })),
    );
    const rows = table(['q'], ids, verdicts, combined(lines));
    expect(rows[0]).toEqual({
      check: 'q',
      side: 'fail',
      n: 30,
      agree: 27,
      opposite: 1,
      na: 1,
      unsure: 0,
      split: 1,
      missing: 0,
      needed: 28,
      met: false,
    });
    expect(rows[1]).toMatchObject({ side: 'pass', n: 2, agree: 2, met: false });
    lines[29 * 2 + 1]!.answers.q[0] = 'no';
    expect(table(['q'], ids, verdicts, combined(lines))[0]).toMatchObject({
      agree: 28,
      split: 0,
      met: true,
    });
  });

  // The bar, worked out by hand: n × 28 / 30, rounded up. 61 → 56.93 → 57; 163 → 152.13 → 153;
  // 129 → 120.4 → 121; 30 → 28 exactly. Rounding down would give 56, 152 and 120.
  const sideOf = (n: number, agreeing: number) => {
    const pageIds = Array.from({ length: n }, (_, i) => `p${String(i + 1).padStart(3, '0')}`);
    const verdicts = new Map(pageIds.map((id) => [`${id}:q`, 'fail'] as const));
    const lines = pageIds.flatMap((id, i) =>
      [1, 2].map((p) => ({
        id,
        labeller: `pass ${p}`,
        answers: { q: [i < agreeing ? 'no' : 'yes', ''] as [string, string] },
      })),
    );
    return table(['q'], pageIds, verdicts, combined(lines))[0]!;
  };

  it.each([
    [61, 57],
    [163, 153],
    [129, 121],
    [30, 28],
  ])('a side of %i pages needs %i agreeing', (n, needed) => {
    expect(sideOf(n, 0).needed).toBe(needed);
  });

  it('61 pages: 56 agreeing does not meet the bar, 57 does', () => {
    expect(sideOf(61, 56).met).toBe(false);
    expect(sideOf(61, 57).met).toBe(true);
  });

  it('a page with one pass only is missing, not agreed', () => {
    const c = combined([{ id: 'p001', labeller: 'm pass 1', answers: { q: ['yes', ''] } }]);
    expect(c.get('p001:q')).toBe('missing');
  });

  it('refuses verdicts whose sha256 is not the manifest’s', () => {
    const jsonl = '{"id":"p001","check":"q","verdict":"pass"}\n';
    expect(() => sealedVerdicts(jsonl, 'f'.repeat(64))).toThrow(/do not match/);
  });

  it('refuses labels that are not committed as they stand', () => {
    const repo = tmp();
    const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
    git('init', '-q');
    git('config', 'user.email', 't@t.test');
    git('config', 'user.name', 't');
    const p = join(repo, 'labels.jsonl');
    writeFileSync(p, '{"id":"p001"}\n');
    expect(() => committedLabels(p)).toThrow(/not committed/);
    git('add', 'labels.jsonl');
    git('commit', '-q', '-m', 'labels');
    expect(committedLabels(p).commit).toMatch(/^[0-9a-f]{40}$/);
    writeFileSync(p, '{"id":"p002"}\n');
    expect(() => committedLabels(p)).toThrow(/not committed/);
  });

  it('draws 60 distinct pages, the same for the same seed and different for another', () => {
    const many = Array.from({ length: 291 }, (_, i) => `p${String(i + 1).padStart(3, '0')}`);
    const a = auditSample(many, 'a'.repeat(64));
    expect(a).toHaveLength(60);
    expect(new Set(a).size).toBe(60);
    expect(auditSample(many, 'a'.repeat(64))).toEqual(a);
    expect(auditSample(many, 'b'.repeat(64))).not.toEqual(a);
  });
});
