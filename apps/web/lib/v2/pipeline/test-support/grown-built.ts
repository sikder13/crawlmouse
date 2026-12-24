/**
 * The recorded check with one part of its final payload grown (issue #492): the shapes a big site's
 * save can take, for the staged save's tests (persist.test.ts, scripts/db/persist-large-result.test.ts).
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Check, Fix } from '@crawlmouse/types/v2';
import { persistCalls } from '../persist';
import type { PersistInput } from '../types';

/** Where the bulk is: many fixes, `diff_inputs`, one result column of the check, or one fix's row. */
export const GROWN_SHAPES = ['fixes', 'diff_inputs', 'crawlers', 'one_fix'] as const;
export type GrownShape = (typeof GROWN_SHAPES)[number];

/** The UTF-8 bytes of `value`'s JSON. */
export const jsonBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));

/**
 * At least `bytes` of text that does not compress away, different for each `seed`, with characters of
 * two, three and four bytes in it, so a cut by bytes falls inside one.
 */
export function text(bytes: number, seed: string): string {
  const lines: string[] = [];
  for (let size = 0, i = 0; size < bytes; i++) {
    const line = `é–🐭 ${createHash('sha256').update(`${seed}:${i}`).digest('hex')}\n`;
    lines.push(line);
    size += Buffer.byteLength(line);
  }
  return lines.join('');
}

/** `fix` with `bytes` more in its packet's context, in lines of a few KB. */
function heavier(fix: Fix, bytes: number, seed: string): Fix {
  const lines = Array.from({ length: Math.ceil(bytes / 4_096) }, (_, i) =>
    text(Math.min(bytes, 4_096), `${seed}:${i}`),
  );
  return {
    ...fix,
    packet: { ...fix.packet!, context: [...fix.packet!.context, ...lines] },
  };
}

/** `n` more fixes of the site, each with `bytes` in its packet, numbered and ranked after its own. */
export function moreFixes(fixes: readonly Fix[], n: number, bytes: number): Fix[] {
  const template = fixes.find((f) => f.packet !== null && f.rank !== null)!;
  return Array.from({ length: n }, (_, i) => ({
    ...heavier(template, bytes, `fix ${i}`),
    id: randomUUID(),
    fingerprint: createHash('sha256').update(`grown ${i}`).digest('hex').slice(0, 16),
    number: 10_000 + i,
    rank: 10_000 + i,
  }));
}

/** `input` with `bytes` more JSON in the part `shape` names. */
export function grownInput(input: PersistInput, shape: GrownShape, bytes: number): PersistInput {
  const { built } = input;
  const withBuilt = (over: Partial<PersistInput['built']>): PersistInput => ({
    ...input,
    built: { ...built, ...over },
  });
  switch (shape) {
    case 'fixes': {
      const each = 8_192;
      const one = jsonBytes(moreFixes(built.fixes, 1, each)[0]);
      return withBuilt({
        fixes: [...built.fixes, ...moreFixes(built.fixes, Math.ceil(bytes / one), each)],
      });
    }
    case 'diff_inputs':
      return withBuilt({
        diff_inputs: { ...built.diff_inputs, robots_txt: text(bytes, 'robots.txt') },
      });
    case 'crawlers': {
      const row = (i: number) => ({
        template_key: `/${createHash('sha256').update(`t${i}`).digest('hex')}/{slug}`,
        verdict: 'allowed' as const,
        status: 200,
      });
      const more = Array.from({ length: Math.ceil(bytes / jsonBytes(row(0))) }, (_, i) => row(i));
      const crawlers = built.check.crawlers.map((c, i) =>
        i === 0 ? { ...c, by_template: [...c.by_template, ...more] } : c,
      ) as Check['crawlers'];
      return withBuilt({ check: { ...built.check, crawlers } });
    }
    case 'one_fix': {
      const at = built.fixes.findIndex((f) => f.packet !== null);
      return withBuilt({
        fixes: built.fixes.map((f, i) => (i === at ? heavier(f, bytes, 'one fix') : f)),
      });
    }
  }
}

/** The bytes of the final payload of `input`, as the one call before issue #492 sent it. */
export const payloadBytes = (input: PersistInput): number => jsonBytes(persistCalls(input).payload);
