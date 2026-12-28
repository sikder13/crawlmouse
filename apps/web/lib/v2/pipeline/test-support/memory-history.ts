/**
 * A RepairHistoryStore in memory that keeps the rules of the tables `fix_originals` and `fix_rechecks`
 * as issue #627 states them, and refuses, by throwing, what the database refuses. It logs every call,
 * so a test can say that none was made, and fails the methods named in `failing`, as a missing table
 * would.
 */
import {
  addressList,
  MAX_ADDRESS_LENGTH,
  MAX_ORIGINALS,
  type RecheckLists,
} from '@crawlmouse/engine/v2/pipeline';
import type { Fix } from '@crawlmouse/types/v2';
import type { NewOriginals, OriginalsRow, RecheckRow, RepairHistoryStore } from '../history-store';

export interface HistoryWorld {
  /** The fix a row names, or undefined when there is none. */
  fix(fixId: string): Pick<Fix, 'fingerprint' | 'type'> | undefined;
  /** Whether an account keeps the fixes' site. */
  kept(): boolean;
  /** Whether a check is one of the site's. */
  check(checkId: string): boolean;
}

function refuse(why: string): never {
  throw new Error(`memoryHistory: ${why}`);
}

function wellFormed(what: string, urls: readonly string[]): void {
  if (urls.some((u) => u.length === 0 || [...u].length > MAX_ADDRESS_LENGTH)) {
    refuse(`${what}: an address outside 1 to ${MAX_ADDRESS_LENGTH} characters`);
  }
  // The bytes themselves, not the engine's own comparison, say whether the order is `collate "C"`.
  urls.forEach((u, i) => {
    if (i > 0 && Buffer.compare(Buffer.from(urls[i - 1]!), Buffer.from(u)) >= 0) {
      refuse(`${what}: not in byte order without duplicates`);
    }
  });
}

const LISTS = ['failed_urls', 'unknown_urls', 'retired_urls', 'not_rechecked_urls'] as const;

export function memoryHistory(world: HistoryWorld) {
  const originals: NewOriginals[] = [];
  const rechecks: RecheckRow[] = [];
  const calls: (keyof RepairHistoryStore)[] = [];
  const failing = new Set<keyof RepairHistoryStore>();
  const called = (method: keyof RepairHistoryStore) => {
    calls.push(method);
    if (failing.has(method)) refuse(`${method}: relation "public.fix_originals" does not exist`);
  };
  const generationsOf = (fixId: string) => originals.filter((o) => o.fix_id === fixId);

  const store: RepairHistoryStore = {
    async generations(fixIds) {
      called('generations');
      return new Map(
        fixIds.flatMap((id) => {
          const of = generationsOf(id);
          return of.length === 0 ? [] : [[id, Math.max(...of.map((o) => o.generation))] as const];
        }),
      );
    },
    async originals(of): Promise<OriginalsRow[]> {
      called('originals');
      return originals.filter((o) => of.get(o.fix_id) === o.generation).map((o) => ({ ...o }));
    },
    async latestRechecks(of) {
      called('latestRechecks');
      return [...of].flatMap(([id, generation]) => {
        const last = rechecks.filter((r) => r.fix_id === id && r.generation === generation).at(-1);
        return last === undefined ? [] : [{ ...last }];
      });
    },
    async freeze(rows) {
      called('freeze');
      for (const r of rows) {
        const before = generationsOf(r.fix_id);
        if (before.some((o) => o.generation === r.generation)) continue;
        const fix = world.fix(r.fix_id) ?? refuse(`freeze: no fix ${r.fix_id}`);
        if (!world.kept()) refuse('freeze: no account keeps the site');
        if (!world.check(r.baseline_check_id)) refuse('freeze: not a check of the site');
        if (r.fingerprint !== fix.fingerprint || r.rule_id !== fix.type) {
          refuse('freeze: another fix’s fingerprint or rule');
        }
        if (r.rule_version < 1) refuse('freeze: a rule version under 1');
        if (r.urls.length < 1 || r.urls.length > MAX_ORIGINALS) {
          refuse(`freeze: ${r.urls.length} addresses`);
        }
        wellFormed('freeze', r.urls);
        const last = before.at(-1);
        if (r.generation !== (last?.generation ?? 0) + 1)
          refuse('freeze: a generation out of turn');
        if ((last === undefined) === (r.baseline_kind === 'rule_version_change')) {
          refuse(`freeze: generation ${r.generation} is ${r.baseline_kind}`);
        }
        if (last?.rule_version === r.rule_version) refuse('freeze: the same rule version again');
        originals.push({ ...r, urls: [...r.urls] });
      }
    },
    async record(rows) {
      called('record');
      for (const r of rows) {
        const key = (o: Pick<RecheckRow, 'fix_id' | 'generation' | 'check_id'>) =>
          `${o.fix_id} ${o.generation} ${o.check_id}`;
        if (rechecks.some((o) => key(o) === key(r))) continue;
        const of =
          generationsOf(r.fix_id).find((o) => o.generation === r.generation) ??
          refuse('record: no such generation');
        if (!world.check(r.check_id)) refuse('record: not a check of the site');
        if (r.last_confirmed_check_id !== r.check_id) refuse('record: confirmed by another check');
        if (r.rule_version !== of.rule_version) refuse('record: another rule version');
        if (r.new_failures < 0) refuse('record: new_failures under 0');
        const lists: Omit<RecheckLists, 'new_failures'> = r;
        const all = LISTS.flatMap((l) => {
          wellFormed(`record ${l}`, lists[l]);
          return lists[l];
        });
        if (addressList(all).length !== all.length) refuse('record: the lists overlap');
        if (all.some((u) => !of.urls.includes(u))) refuse('record: an address not an original');
        rechecks.push({
          ...r,
          id: `a0000000-0000-4000-8000-${String(rechecks.length + 1).padStart(12, '0')}`,
          confirmed_count: 1,
        });
      }
    },
    async confirm(rows, checkId) {
      called('confirm');
      for (const r of rows) {
        const held = rechecks.find((o) => o.id === r.id) ?? refuse('confirm: no such row');
        if (
          held.last_confirmed_check_id !== r.last_confirmed_check_id ||
          held.confirmed_count !== r.confirmed_count
        ) {
          continue;
        }
        if (!world.check(checkId)) refuse('confirm: not a check of the site');
        held.last_confirmed_check_id = checkId;
        held.confirmed_count += 1;
      }
    },
  };
  return { store, originals, rechecks, calls, failing };
}
