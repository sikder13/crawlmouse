/**
 * Unsealing a Quotable draw (e1 note 027): only once the labels are committed, compare them with the
 * sealed verdicts, check by check, against the bar, and pick the owner's blind-audit sample.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';

export type Verdict = 'pass' | 'fail' | 'not_applicable' | 'unread';
export type LabelLine = { id: string; labeller: string; answers: Record<string, [string, string]> };

/** The bar: 28 of 30 on each side. A side of any other size needs the same share, and at least 30 pages. */
export const BAR = { of: 30, need: 28 } as const;
export const AUDIT_SIZE = 60;

const sha256 = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');

/** The labels file is tracked by git, and the working tree and the index hold it as HEAD does. */
export function committedLabels(path: string): { commit: string; sha256: string } {
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: dirname(path),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  try {
    git('ls-files', '--error-unmatch', '--', basename(path));
    git('diff', '--quiet', 'HEAD', '--', basename(path));
  } catch {
    throw new Error(`unseal: ${path} is not committed as it stands; commit labels.jsonl first`);
  }
  return { commit: git('rev-parse', 'HEAD').trim(), sha256: sha256(readFileSync(path)) };
}

/** The sealed verdicts, refused unless they are the ones the manifest names. */
export function sealedVerdicts(jsonl: string, expectedSha: string): Map<string, Verdict> {
  if (sha256(jsonl) !== expectedSha)
    throw new Error('unseal: the sealed verdicts do not match the sha256 in the manifest');
  const m = new Map<string, Verdict>();
  for (const line of jsonl.split('\n').filter(Boolean)) {
    const r = JSON.parse(line) as { id: string; check: string; verdict: Verdict };
    m.set(`${r.id}:${r.check}`, r.verdict);
  }
  return m;
}

/** A page's answer to one question: the answer both passes gave, 'split' when they differ, 'missing' when a pass is absent. */
export function combined(lines: LabelLine[]): Map<string, string> {
  const by = new Map<string, string[]>();
  for (const l of lines)
    for (const [check, [answer]] of Object.entries(l.answers)) {
      const k = `${l.id}:${check}`;
      by.set(k, [...(by.get(k) ?? []), answer]);
    }
  const out = new Map<string, string>();
  for (const [k, a] of by)
    out.set(k, a.length < 2 ? 'missing' : new Set(a).size === 1 ? a[0]! : 'split');
  return out;
}

export type Row = {
  check: string;
  side: 'fail' | 'pass';
  n: number;
  agree: number;
  opposite: number;
  na: number;
  unsure: number;
  split: number;
  missing: number;
  needed: number;
  met: boolean;
};

const AGREES = { fail: 'no', pass: 'yes' } as const;
const OPPOSES = { fail: 'yes', pass: 'no' } as const;

export function table(
  checks: string[],
  ids: string[],
  verdicts: Map<string, Verdict>,
  labels: Map<string, string>,
): Row[] {
  return checks.flatMap((check) =>
    (['fail', 'pass'] as const).map((side) => {
      const pages = ids.filter((id) => verdicts.get(`${id}:${check}`) === side);
      const count = (answer: string) =>
        pages.filter((id) => (labels.get(`${id}:${check}`) ?? 'missing') === answer).length;
      const n = pages.length;
      const agree = count(AGREES[side]);
      const needed = Math.ceil((n * BAR.need) / BAR.of);
      return {
        check,
        side,
        n,
        agree,
        opposite: count(OPPOSES[side]),
        na: count('na'),
        unsure: count('unsure'),
        split: count('split'),
        missing: count('missing'),
        needed,
        met: n >= BAR.of && agree >= needed,
      };
    }),
  );
}

export function tableMarkdown(rows: Row[]): string {
  const head =
    '| check | rule says | pages | label agrees | label opposite | na | unsure | passes split | missing | bar | met |\n|---|---|---|---|---|---|---|---|---|---|---|';
  const body = rows.map(
    (r) =>
      `| ${r.check} | ${r.side} | ${r.n} | ${r.agree} | ${r.opposite} | ${r.na} | ${r.unsure} | ${r.split} | ${r.missing} | ${r.needed} of ${r.n} | ${r.met ? 'yes' : 'no'} |`,
  );
  return [head, ...body].join('\n');
}

/**
 * `size` page ids for the owner's blind audit, by a shuffle seeded with the committed labels' sha256,
 * which is fixed before the verdicts are read.
 */
export function auditSample(ids: string[], seed: string, size = AUDIT_SIZE): string[] {
  const a = [...ids];
  let counter = 0;
  const next = () => parseInt(sha256(`${seed}:${counter++}`).slice(0, 12), 16) / 2 ** 48;
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a.slice(0, Math.min(size, a.length)).sort();
}
