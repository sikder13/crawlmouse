/**
 * The fixes of an account's sites as the signed-in pages read them (issue #567): without their
 * packets. A packet is most of a fix row's bytes (23 MB of 25 MB on an account with 3,113 fixes), and
 * the site page is the one page of these that shows any (`withPackets`). Trial ending counts the fixes
 * that have one, which needs their ids alone (`packetedFixIds`).
 */
import { FixSchema, type Fix, type FixEvent } from '@crawlmouse/types/v2';
import { fixEventFromRow, fixFromRow } from '../pipeline/rows';
import type { CheckReader, ReadOptions, ReadTable } from '../pipeline/types';

type Row = Record<string, unknown>;

/** The contract's fix columns, the packet left out. */
export const FIX_COLUMNS: readonly string[] = Object.keys(FixSchema.shape).filter(
  (c) => c !== 'packet',
);

/** Ids asked for in one request, the most the reader puts in one, and how many requests run at once. */
const IDS_PER_REQUEST = 100;
const LANES = 8;

/**
 * The rows whose `column` is one of `ids`, in the order of `ids`' requests. The reader asks for a
 * long list 100 ids after another; here LANES such requests run at once.
 */
async function rowsById(
  records: CheckReader,
  table: ReadTable,
  column: string,
  ids: readonly string[],
  options?: ReadOptions,
): Promise<Row[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += IDS_PER_REQUEST)
    chunks.push(ids.slice(i, i + IDS_PER_REQUEST));
  const answers: Row[][] = [];
  let next = 0;
  const lane = async () => {
    while (next < chunks.length) {
      const at = next++;
      answers[at] = await records.rows(table, column, chunks[at]!, options);
    }
  };
  await Promise.all(Array.from({ length: Math.min(LANES, chunks.length) }, lane));
  return answers.flat();
}

/** Every fix of `siteIds`, each with `packet: null` whether or not one is stored. */
export async function fixesWithoutPackets(
  records: CheckReader,
  siteIds: readonly string[],
): Promise<Fix[]> {
  const rows = await records.rows('site_fixes', 'site_id', siteIds, { columns: FIX_COLUMNS });
  return rows.map((r) => fixFromRow({ ...r, packet: null }));
}

export async function eventsOfFixes(
  records: CheckReader,
  fixes: readonly Pick<Fix, 'id'>[],
): Promise<FixEvent[]> {
  const ids = fixes.map((f) => f.id);
  return (await rowsById(records, 'fix_events', 'fix_id', ids)).map(fixEventFromRow);
}

/** `d` with the stored packet on each fix `wanted` picks; its other fixes as they are. */
export async function withPackets<D extends { fixes: Fix[] }>(
  records: CheckReader,
  d: D,
  wanted: (f: Fix) => boolean,
): Promise<D> {
  const ids = d.fixes.filter(wanted).map((f) => f.id);
  const rows = await rowsById(records, 'site_fixes', 'id', ids, { columns: ['id', 'packet'] });
  const packetOf = new Map(rows.map((r) => [r.id, r.packet]));
  return {
    ...d,
    fixes: d.fixes.map((f) =>
      packetOf.has(f.id) ? fixFromRow({ ...f, packet: packetOf.get(f.id) }) : f,
    ),
  };
}

/** The ids of `siteIds`' fixes that have a packet stored. The packets themselves are not read. */
export async function packetedFixIds(
  records: CheckReader,
  siteIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const rows = await records.rows('site_fixes', 'site_id', siteIds, {
    columns: ['id'],
    notNull: 'packet',
  });
  return new Set(rows.map((r) => r.id as string));
}
