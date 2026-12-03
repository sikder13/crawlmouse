/**
 * keep-held.ts: the count is set only on a graded check where it is absent, guarded in the update
 * itself, and a failure is answered, never thrown (a page never fails for it).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { keepLinksHeld } from './keep-held';

type Call = { op: string; args: unknown[] };

/** A supabase-js stand-in: each chain is recorded; `answers` gives each awaited chain's result in turn. */
function fake(answers: unknown[]) {
  const chains: Call[][] = [];
  let k = 0;
  const sb = {
    from(table: string) {
      const chain: Call[] = [{ op: 'from', args: [table] }];
      chains.push(chain);
      const q: Record<string, unknown> = {};
      for (const op of ['select', 'eq', 'in', 'is', 'update'])
        q[op] = (...args: unknown[]) => (chain.push({ op, args }), q);
      q.maybeSingle = (...args: unknown[]) => (chain.push({ op: 'maybeSingle', args }), q);
      q.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
        const a = answers[k++];
        return a instanceof Error
          ? Promise.reject(a).then(ok, bad)
          : Promise.resolve(a).then(ok, bad);
      };
      return q;
    },
  } as unknown as Pick<SupabaseClient, 'from'>;
  return { sb, chains };
}

const coverage = { pages_crawled: 3, jobs: null };

describe('keepLinksHeld', () => {
  it('sets the count on a graded check that lacks it, the update guarded on its absence', async () => {
    const { sb, chains } = fake([
      { data: { coverage }, error: null },
      { data: [{ id: 'c' }], error: null },
    ]);
    expect(await keepLinksHeld(sb, 'c', 4)).toBe('kept');
    expect(chains[1]).toEqual([
      { op: 'from', args: ['checks'] },
      { op: 'update', args: [{ coverage: { ...coverage, links_not_all_held: 4 } }] },
      { op: 'eq', args: ['id', 'c'] },
      { op: 'in', args: ['status', ['finished', 'partial']] },
      { op: 'is', args: ['coverage->links_not_all_held', null] },
      { op: 'select', args: ['id'] },
    ]);
  });

  it('writes nothing where the count is already there', async () => {
    const { sb, chains } = fake([
      { data: { coverage: { ...coverage, links_not_all_held: 0 } }, error: null },
    ]);
    expect(await keepLinksHeld(sb, 'c', 4)).toBe('already');
    expect(chains).toHaveLength(1);
  });

  it('a count stored between its read and its write is left as it is: the guard matched no row', async () => {
    const { sb } = fake([
      { data: { coverage }, error: null },
      { data: [], error: null },
    ]);
    expect(await keepLinksHeld(sb, 'c', 4)).toBe('already');
  });

  it('answers a failure, and never throws: a page does not fail for it', async () => {
    expect(await keepLinksHeld(fake([{ data: null, error: { code: '500' } }]).sb, 'c', 4)).toBe(
      'failed',
    );
    expect(
      await keepLinksHeld(
        fake([
          { data: { coverage }, error: null },
          { data: null, error: { code: '42501' } },
        ]).sb,
        'c',
        4,
      ),
    ).toBe('failed');
    expect(await keepLinksHeld(fake([new Error('network')]).sb, 'c', 4)).toBe('failed');
  });
});
