/**
 * A persisted check read back (CC-20b D12): FixtureDataset's collections, with provenance "measured"
 * (Q2), parsed whole with FixtureDatasetSchema's fields and that provenance. A view reads it with the
 * site's earlier checks added (`loadCheckWithHistory`, below), which the fixes it holds name.
 *
 * What it holds: the check; its site, with the client report from report_schedules; its page results,
 * link edges, access tests and changes; the site's fixes first seen by this check or a check queued
 * before it, to the millisecond, with every event of those fixes; the lineages its rows name; its
 * usage event. A fix row holds the fix's current state, so a check older than the site's latest reads
 * back its fixes as they stand now. accounts and seats are empty by design: a contract Account is
 * built from tables this reader does not read (CC-01's), and the screens take the viewer's account
 * from the viewer. alert_rules, reports, withheld and engine_derived are empty: none is a check's.
 *
 * Rows come back from the database in no order, so each collection is put in a stated one: pages by
 * URL and edges by from and to URL (the builder's orders), fixes by number (the diff's), events by
 * their fix's number then time, access tests and usage events by id, changes naming no fix first and
 * then by their fix's number, lineages with the check's own (grading) first. No column records the
 * builder's order of access tests or the diff's order of changes. A check with no earlier graded check
 * has only rows of fixes (changeRows in packages/engine/src/v2/diff/diff.ts), which come back in the
 * diff's order; a later check's crawler, robots.txt, grade and deploy rows come back by subject, user
 * agent and place, which can differ from it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { FixtureDatasetSchema, instant, type Fix } from '@crawlmouse/types/v2';
import { z } from 'zod';
import {
  accessTestFromRow,
  changeFromRow,
  checkFromRow,
  fixEventFromRow,
  fixFromRow,
  lineageFromRow,
  linkEdgeFromRow,
  pageResultFromRow,
  siteFromRow,
  usageEventFromRow,
} from './rows';
import type { CheckDataset, CheckReader, ReadTable } from './types';

const CheckDatasetSchema = FixtureDatasetSchema.extend({ provenance: z.literal('measured') });

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Whether a screen reads the check's link edges: a screen reads only what it draws (e1 note 030).
 * `none` leaves `link_edges` empty, for a screen that draws no link (the fix page); `all` reads every
 * edge. A reader that shows any link figure needs `all`: linksFacts compares each page's links with
 * the edges held from it (`linksNotAllHeld`), which no subset of the graph can answer.
 */
export type EdgeRead = 'all' | 'none';

export async function loadCheck(
  read: CheckReader,
  checkId: string,
  edges: EdgeRead = 'all',
): Promise<CheckDataset> {
  const [checkRow] = await read.rows('checks', 'id', [checkId]);
  if (!checkRow) throw new Error(`loadCheck: check ${checkId} not found`);
  // Refused on the stored status before the row is parsed: a check in flight is not read back.
  if (checkRow.status !== 'finished' && checkRow.status !== 'partial')
    throw new Error(
      `loadCheck: check ${checkId} is ${String(checkRow.status)}; only a finished or partial check is read back`,
    );
  const check = checkFromRow(checkRow);
  const siteId = check.site_id;
  const [siteRows, schedules, siteChecks, pages, edgeList, tests, fixRows, changeRows, usageRows] =
    await Promise.all([
      read.rows('sites', 'id', [siteId]),
      read.rows('report_schedules', 'site_id', [siteId]),
      read.rows('checks', 'site_id', [siteId]),
      read.rows('page_results', 'check_id', [checkId]),
      edges === 'none' ? Promise.resolve([]) : read.rows('link_edges', 'check_id', [checkId]),
      read.rows('access_tests', 'check_id', [checkId]),
      read.rows('site_fixes', 'site_id', [siteId]),
      read.rows('changes', 'check_id', [checkId]),
      read.rows('usage_events', 'check_id', [checkId]),
    ]);
  const [siteRow] = siteRows;
  if (!siteRow) throw new Error(`loadCheck: site ${siteId} of check ${checkId} not found`);

  const until = instant(check.queued_at);
  const asOfThisCheck = new Set(
    siteChecks
      .map(checkFromRow)
      .filter((c) => instant(c.queued_at) <= until)
      .map((c) => c.id),
  );
  const fixes = fixRows
    .map(fixFromRow)
    .filter((f) => asOfThisCheck.has(f.first_seen_check_id))
    .sort((a, b) => a.number - b.number);
  const numberOf = new Map(fixRows.map(fixFromRow).map((f: Fix) => [f.id, f.number]));
  const number = (fixId: string | null) =>
    fixId === null ? -Infinity : (numberOf.get(fixId) ?? Infinity);

  const lineageIds = [
    ...new Set(
      [checkRow, ...pages, ...edgeList, ...tests]
        .map((r) => r.lineage_id)
        .filter(Boolean) as string[],
    ),
  ];
  const [eventRows, lineageRows] = await Promise.all([
    read.rows(
      'fix_events',
      'fix_id',
      fixes.map((f) => f.id),
    ),
    read.rows('measurement_lineages', 'id', lineageIds),
  ]);
  const grading = checkRow.lineage_id;

  return CheckDatasetSchema.parse({
    provenance: 'measured',
    as_of: check.finished_at,
    description: `${siteRow.host}: check ${check.id}, ${check.status} at ${check.finished_at}.`,
    engine_derived: [],
    accounts: [],
    seats: [],
    sites: [siteFromRow({ ...siteRow, report_schedules: schedules })],
    checks: [check],
    page_results: pages.map(pageResultFromRow).sort((a, b) => byText(a.url, b.url)),
    link_edges: edgeList
      .map(linkEdgeFromRow)
      .sort((a, b) => byText(a.from_url, b.from_url) || byText(a.to_url, b.to_url)),
    access_tests: tests.map(accessTestFromRow).sort((a, b) => byText(a.id, b.id)),
    fixes,
    fix_events: eventRows
      .map(fixEventFromRow)
      .sort(
        (a, b) =>
          number(a.fix_id) - number(b.fix_id) ||
          instant(a.at) - instant(b.at) ||
          byText(a.id, b.id),
      ),
    changes: changeRows
      .map(changeFromRow)
      .sort(
        (a, b) =>
          number(a.fix_id) - number(b.fix_id) ||
          byText(a.subject, b.subject) ||
          byText(a.ua ?? '', b.ua ?? '') ||
          byText(a.where, b.where) ||
          byText(a.id, b.id),
      ),
    alert_rules: [],
    reports: [],
    lineages: lineageRows
      .map(lineageFromRow)
      .sort((a, b) => +(b.id === grading) - +(a.id === grading) || byText(a.id, b.id)),
    usage_events: usageRows.map(usageEventFromRow).sort((a, b) => byText(a.id, b.id)),
    withheld: [],
  });
}

/**
 * `dataset`, loadCheck's dataset of `checkId`, with `checks` its site's checks queued at or before it
 * (to the millisecond, as loadCheck keeps fixes), in the order they were queued, then by id. This is
 * what a view of the check reads: the views look a fix's first-seen check up by id (`fixesAsOf`) and
 * read `checks` as the site's history, and loadCheck holds the fixes first seen at those checks with
 * its own check alone. `siteCheckRows` are the site's `checks` rows.
 */
export function withSiteHistory(
  dataset: CheckDataset,
  checkId: string,
  siteCheckRows: readonly Record<string, unknown>[],
): CheckDataset {
  const own = dataset.checks.find((c) => c.id === checkId);
  if (!own) throw new Error(`withSiteHistory: check ${checkId} is not in its dataset`);
  const until = instant(own.queued_at);
  const checks = siteCheckRows
    .map(checkFromRow)
    .filter((c) => instant(c.queued_at) <= until)
    .sort((a, b) => instant(a.queued_at) - instant(b.queued_at) || byText(a.id, b.id));
  return CheckDatasetSchema.parse({ ...dataset, checks });
}

/**
 * A check as its views read it: loadCheck's dataset with its site's earlier checks
 * (`withSiteHistory`). The audit page, its files and the public report each read this.
 */
export async function loadCheckWithHistory(
  read: CheckReader,
  checkId: string,
): Promise<CheckDataset> {
  const dataset = await loadCheck(read, checkId);
  const siteId = dataset.checks[0]!.site_id;
  return withSiteHistory(dataset, checkId, await read.rows('checks', 'site_id', [siteId]));
}

/** Each table's primary key: the order every page is read in, so pages neither overlap nor skip. */
const KEY: Record<ReadTable, readonly string[]> = {
  checks: ['id'],
  sites: ['id'],
  report_schedules: ['site_id'],
  accounts: ['id'],
  seats: ['id'],
  page_results: ['check_id', 'url_hash', 'check_month'],
  link_edges: ['check_id', 'from_hash', 'to_hash', 'check_month'],
  crawl_batches: ['check_id', 'batch'],
  access_tests: ['id', 'check_month'],
  site_fixes: ['id'],
  fix_events: ['id'],
  changes: ['id'],
  measurement_lineages: ['id'],
  usage_events: ['id'],
};
/** Rows asked for per request. PostgREST answers at most its max-rows setting (1,000 on Supabase). */
const PAGE = 1000;
/** Values per `in` filter, which travels in the URL. */
const VALUES_PER_REQUEST = 100;
/**
 * A whole check's link edges are read in this many lanes at once, one a range of `from_hash` (a hex
 * SHA-256), each page after the last row's key rather than at an offset. Offset pages make the
 * database count past every earlier row again: on 199,999 edges, 201 offset pages one after another
 * took 35.6 s, and 16 keyset lanes 4.9 s, read from the same machine (e1 note 030).
 */
const EDGE_LANES = 16;
const HEX = '0123456789abcdef';

/** A whole check's link edges, by keyset in EDGE_LANES lanes of `from_hash`, each to an empty page. */
async function edgesByKeyset(sb: SupabaseClient, checkId: string) {
  const lanes = Array.from({ length: EDGE_LANES }, (_, i) => {
    const lo = HEX[(i * HEX.length) / EDGE_LANES]!;
    const hi = i + 1 < EDGE_LANES ? HEX[((i + 1) * HEX.length) / EDGE_LANES]! : null;
    return { lo, hi };
  });
  const out = await Promise.all(
    lanes.map(async ({ lo, hi }) => {
      const rows: Record<string, unknown>[] = [];
      let after: { from: string; to: string } | null = null;
      for (;;) {
        let query = sb.from('link_edges').select('*').eq('check_id', checkId).gte('from_hash', lo);
        if (hi !== null) query = query.lt('from_hash', hi);
        // A check's edges are one per (from_hash, to_hash): check_month is the check's own.
        if (after)
          query = query.or(
            `from_hash.gt.${after.from},and(from_hash.eq.${after.from},to_hash.gt.${after.to})`,
          );
        const { data, error } = await query.order('from_hash').order('to_hash').limit(PAGE);
        if (error) throw new Error(`loadCheck: reading link_edges: ${error.code} ${error.message}`);
        const page = data as Record<string, unknown>[];
        // An empty page ends the lane, as for the offset reader: a server row cap below PAGE still
        // returns every row.
        if (page.length === 0) return rows;
        rows.push(...page);
        const last = page[page.length - 1]!;
        after = { from: String(last.from_hash), to: String(last.to_hash) };
      }
    }),
  );
  return out.flat();
}

/**
 * A CheckReader over supabase-js. Each list is read page after page, in primary-key order, until a
 * page comes back empty, so a server row cap below PAGE still returns every row; the values are
 * sent VALUES_PER_REQUEST at a time. An error throws, naming the table.
 */
export function supabaseCheckReader(sb: SupabaseClient): CheckReader {
  return {
    async rows(table, column, values) {
      if (table === 'link_edges' && column === 'check_id' && values.length === 1)
        return edgesByKeyset(sb, values[0]!);
      const out: Record<string, unknown>[] = [];
      for (let i = 0; i < values.length; i += VALUES_PER_REQUEST) {
        const chunk = values.slice(i, i + VALUES_PER_REQUEST);
        for (let from = 0; ; ) {
          let query = sb.from(table).select('*').in(column, chunk);
          for (const key of KEY[table]) query = query.order(key);
          const { data, error } = await query.range(from, from + PAGE - 1);
          if (error) throw new Error(`loadCheck: reading ${table}: ${error.code} ${error.message}`);
          if (data.length === 0) break;
          out.push(...(data as Record<string, unknown>[]));
          from += data.length;
        }
      }
      return out;
    },
  };
}
