/**
 * The fixes of an account's sites as the signed-in pages read them (issue #567): without their
 * packets. A packet is most of a fix row's bytes (23 MB of 25 MB on an account with 3,113 fixes). The
 * site page asks which fixes of the page it shows have one (`packetedAmong`), and Trial ending counts
 * those that do (`packetedFixIds`): both need ids alone. The packets are read for the site page's
 * "Copy all as one prompt" when it is pressed (`withPackets`, issue #683).
 *
 * The account pages read a page of each site's fixes and the ones they name (`accountFixes`, issue
 * #572). Settings, Trial ending and Reports read every fix (settings-dataset.ts).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { FixSchema, type Change, type Check, type Fix, type FixEvent } from '@crawlmouse/types/v2';
import {
  FIXES_PER_PAGE,
  fixesBefore,
  onFixPage,
  OPEN_STATES,
  ranksOfPage,
  type FixesLeftOut,
  type OpenState,
} from '../fix-page';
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

/** The most `verified` events one page view reads, to find the fixes its proof lines name. */
const VERIFIED_READ = 1000;

export interface AccountFixes {
  fixes: Fix[];
  events: FixEvent[];
  /** By site id, what the read left out; a site read whole has no entry. */
  leftOut: Record<string, FixesLeftOut>;
}

export interface FixesAsked {
  /** The sites' checks and changes, already read: they name the fixes a page speaks of. */
  checks: readonly Pick<Check, 'id' | 'site_id'>[];
  changes: readonly Change[];
  /** The page of live fixes read besides the first (`?page=` on the site page). */
  page?: number;
  /** Every fix a change names, for the change log and the alerts, which link each one. */
  everyChange?: boolean;
}

/**
 * The fixes an account page speaks of, and no others (issue #572). For each site:
 *  - its first FIXES_PER_PAGE live fixes by rank, and page `page` of them;
 *  - the fixes marked done, which the "waiting for a re-check" lines name;
 *  - the fixes its later checks' changes and its verified events name, newest first, at most
 *    FIXES_PER_PAGE of them besides those above.
 * A fix's events are read only when its status is not `open`: status follows the events, and no
 * event leaves a fix open, so an open fix has none. A site with more live fixes than one page has
 * them counted, not read, so a page can still say how many there are.
 */
export async function accountFixes(
  { records, admin }: { records: CheckReader; admin: SupabaseClient },
  siteIds: readonly string[],
  { checks, changes, page = 1, everyChange = false }: FixesAsked,
): Promise<AccountFixes> {
  const read = async (column: string, ids: readonly string[], options: ReadOptions) =>
    (await rowsById(records, 'site_fixes', column, ids, { columns: FIX_COLUMNS, ...options })).map(
      (r) => fixFromRow({ ...r, packet: null }),
    );
  // One rank past the first page says whether the site has more.
  const past = FIXES_PER_PAGE + 1;
  const ranks = [...new Set([...ranksOfPage(1), past, ...ranksOfPage(page)])].map(String);
  const [ranked, marked, verified] = await Promise.all([
    read('site_id', siteIds, { whereIn: { rank: ranks } }),
    read('site_id', siteIds, { where: { status: 'marked_done' } }),
    records.rows(
      'fix_events',
      'check_id',
      checks.map((c) => c.id),
      {
        where: { kind: 'verified' },
        columns: ['fix_id', 'check_id', 'at'],
        limit: VERIFIED_READ,
      },
    ),
  ]);
  const held = new Map(
    [...ranked.filter((f) => onFixPage(f, 1) || onFixPage(f, page)), ...marked].map((f) => [
      f.id,
      f,
    ]),
  );

  const siteOf = new Map(checks.map((c) => [c.id, c.site_id]));
  const named = [
    // A first audit's rows open every fix at once and are drawn as one entry, so they name none,
    // unless a notification was sent for the row.
    ...changes
      .filter((c) => c.previous_check_id !== null || c.notified !== null)
      .flatMap((c) =>
        c.fix_id === null
          ? []
          : [
              {
                id: c.fix_id,
                site: c.site_id,
                at: Date.parse(c.detected_at),
                first: c.subject === 'crawler_access',
                keep: everyChange,
              },
            ],
      ),
    ...verified.map((e) => ({
      id: e.fix_id as string,
      site: siteOf.get(e.check_id as string)!,
      at: Date.parse(e.at as string),
      first: false,
      keep: false,
    })),
  ].sort((a, b) => b.at - a.at || +b.first - +a.first);
  const asked = new Set<string>();
  const taken = new Map<string, number>();
  for (const n of named) {
    if (held.has(n.id) || asked.has(n.id)) continue;
    const before = taken.get(n.site) ?? 0;
    if (before >= FIXES_PER_PAGE && !n.keep) continue;
    asked.add(n.id);
    taken.set(n.site, before + 1);
  }
  // At most one row an id, so a request's own length is its limit.
  for (const f of await read('id', [...asked], { limit: IDS_PER_REQUEST })) held.set(f.id, f);

  const unread = new Set(
    verified
      .filter((e) => !held.has(e.fix_id as string))
      .map((e) => siteOf.get(e.check_id as string)),
  );
  const leftOut: Record<string, FixesLeftOut> = {};
  await Promise.all(
    siteIds.map(async (id) => {
      const top = ranked.filter((f) => f.site_id === id && f.rank! <= past);
      const more = top.length >= past || top.some((f) => f.rank === past);
      const live = more ? await countLive(admin, id) : null;
      const proven = unread.has(id) || verified.length >= VERIFIED_READ;
      if (live !== null || proven) leftOut[id] = { live, proven };
    }),
  );

  const fixes = [...held.values()];
  const events = await eventsOfFixes(
    records,
    fixes.filter((f) => f.status !== 'open'),
  );
  return { fixes, events, leftOut };
}

/** How many live fixes a site has: a fix has a rank exactly while it is not resolved. */
async function countLive(admin: SupabaseClient, siteId: string): Promise<number> {
  const { count, error } = await admin
    .from('site_fixes')
    .select('id', { count: 'exact', head: true })
    .eq('site_id', siteId)
    .not('rank', 'is', null);
  if (error || count === null)
    throw new Error(`accountFixes: counting site_fixes failed: ${error?.message ?? 'no count'}`);
  return count;
}

/** How many of a site's live fixes are in each state an open finding can be in. */
export async function countLiveByState(
  admin: SupabaseClient,
  siteId: string,
): Promise<Record<OpenState, number>> {
  const counts = await Promise.all(
    OPEN_STATES.map(async (state) => {
      const { count, error } = await admin
        .from('site_fixes')
        .select('id', { count: 'exact', head: true })
        .eq('site_id', siteId)
        .eq('status', state)
        .not('rank', 'is', null);
      if (error || count === null)
        throw new Error(
          `countLiveByState: counting site_fixes failed: ${error?.message ?? 'no count'}`,
        );
      return [state, count] as const;
    }),
  );
  return Object.fromEntries(counts) as Record<OpenState, number>;
}

/** Page `page` of a site's live fixes in rank order, those in `state` alone when it is given. */
export async function livePage(
  admin: SupabaseClient,
  siteId: string,
  page: number,
  state: OpenState | null,
): Promise<Fix[]> {
  let asked = admin
    .from('site_fixes')
    .select(FIX_COLUMNS.join(', '))
    .eq('site_id', siteId)
    .not('rank', 'is', null);
  if (state !== null) asked = asked.eq('status', state);
  const { data, error } = await asked
    .order('rank')
    .range(fixesBefore(page), fixesBefore(page + 1) - 1);
  if (error) throw new Error(`livePage: site_fixes read failed: ${error.message}`);
  return (data as unknown as Row[]).map((r) => fixFromRow({ ...r, packet: null }));
}

/** How many of `siteId`'s fixes one of `checkIds` was the first to see. The database counts them. */
export async function countFirstSeenBy(
  admin: SupabaseClient,
  siteId: string,
  checkIds: readonly string[],
): Promise<number> {
  const chunks: string[][] = [];
  for (let i = 0; i < checkIds.length; i += IDS_PER_REQUEST)
    chunks.push(checkIds.slice(i, i + IDS_PER_REQUEST));
  const counts = await Promise.all(
    chunks.map(async (ids) => {
      const { count, error } = await admin
        .from('site_fixes')
        .select('id', { count: 'exact', head: true })
        .eq('site_id', siteId)
        .in('first_seen_check_id', ids);
      if (error || count === null)
        throw new Error(
          `countFirstSeenBy: counting site_fixes failed: ${error?.message ?? 'no count'}`,
        );
      return count;
    }),
  );
  return counts.reduce((sum, n) => sum + n, 0);
}

/** The `verified` and `reopened` events of `checkIds`: what those checks measured of known fixes. */
export async function measuredEvents(
  records: CheckReader,
  checkIds: readonly string[],
): Promise<FixEvent[]> {
  const rows = await rowsById(records, 'fix_events', 'check_id', checkIds, {
    whereIn: { kind: ['verified', 'reopened'] },
  });
  return rows.map(fixEventFromRow);
}

/** The fixes `ids` name, each with `packet: null` whether or not one is stored. */
export async function fixesById(records: CheckReader, ids: readonly string[]): Promise<Fix[]> {
  // At most one row an id, so a request's own length is its limit.
  const rows = await rowsById(records, 'site_fixes', 'id', ids, {
    columns: FIX_COLUMNS,
    limit: IDS_PER_REQUEST,
  });
  return rows.map((r) => fixFromRow({ ...r, packet: null }));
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

/** Which of the fixes `ids` have a packet stored. The packets themselves are not read. */
export async function packetedAmong(
  records: CheckReader,
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  // At most one row an id, so a request's own length is its limit.
  const rows = await rowsById(records, 'site_fixes', 'id', ids, {
    columns: ['id'],
    notNull: 'packet',
    limit: IDS_PER_REQUEST,
  });
  return new Set(rows.map((r) => r.id as string));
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
