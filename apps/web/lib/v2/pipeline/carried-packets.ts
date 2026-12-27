/**
 * The packets of the fixes a build carries over (issue #571). A build reads the site's fixes without
 * their packets (store.ts `fixes`), and the save writes every column of each fix it is given, the
 * packet too. A fix this check found has the packet the build wrote for it. One it did not find, and
 * returns for its state or its rank alone, has only the stored one, which is read here, by id, and
 * put back before the built check is saved.
 */
import type { Fix } from '@crawlmouse/types/v2';
import type { PipelineStore } from './store';

/** Whether check `checkId` found the fix, and so wrote its packet (the engine's diff.ts `measured`). */
const foundBy = (checkId: string, f: Fix): boolean =>
  f.last_state === 'detected' && f.last_measured_check_id === checkId;

/**
 * `fixes`, as check `checkId` built them, with the stored packet on each one it did not find. Throws
 * when such a fix has no row, rather than let the save write it without a packet.
 */
export async function withCarriedPackets(
  store: Pick<PipelineStore, 'packets'>,
  checkId: string,
  fixes: readonly Fix[],
): Promise<Fix[]> {
  const packets = await store.packets(fixes.filter((f) => !foundBy(checkId, f)).map((f) => f.id));
  return fixes.map((f) => {
    if (foundBy(checkId, f)) return f;
    const packet = packets.get(f.id);
    if (packet === undefined) throw new Error(`carried packets: fix ${f.id} has no row`);
    return { ...f, packet };
  });
}
