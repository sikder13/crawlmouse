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
import { FixtureDatasetSchema, instant, type Check } from '@crawlmouse/types/v2';
import { z } from 'zod';
import { shownFixes, type FixRead, type ShownFixes } from './load-fixes';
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
import { errorLinkTargets } from '../view/segment/links-facts';
import type { CheckDataset, CheckReader, ReadOptions, ReadTable } from './types';

const CheckDatasetSchema = FixtureDatasetSchema.extend({ provenance: z.literal('measured') });

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Which of a check's link edges a screen reads: a screen reads only what it draws (e1 notes 030, 031).
 * - `all`: every edge, for the link map, the exports and the reports.
 * - `into-errors`: what `linksFacts` reads (the overview's links door, every segment's tab row): the
 *   edges into the URLs where pages answered an error (`errorLinkTargets`), and one more edge when the
 *   check recorded any. The count it reads of the whole graph is stored on the check
 *   (`coverage.links_not_all_held`); a check stored before that was kept reads every edge instead.
 *   Its `link_edges` is then not the link graph.
 * - `overview`: `into-errors`, and never the whole graph (issue #584): for a check stored before the
 *   count was kept, the overview leaves the count out (`linksFacts` `uncounted`).
 * - `none`: no edge, for a screen that draws no link (the fix page).
 */
export type EdgeRead = 'all' | 'into-errors' | 'overview' | 'none';

/**
 * `reading`, started now and awaited later: should it fail before then, or never be awaited because an
 * earlier read failed first, its error is not left unhandled. Awaiting it throws that error as before.
 */
export function held<T>(reading: Promise<T>): Promise<T> {
  reading.catch(() => undefined);
  return reading;
}

/** The edges `need` asks for of a check with `pages`, whose coverage counted `counted` (or did not). */
async function edgeRows(
  read: CheckReader,
  checkId: string,
  need: EdgeRead,
  counted: unknown,
  pages: Promise<Record<string, unknown>[]>,
): Promise<Record<string, unknown>[]> {
  if (need === 'none') return [];
  if (need === 'all' || (need === 'into-errors' && typeof counted !== 'number'))
    return read.rows('link_edges', 'check_id', [checkId]);
  // Needs no page, so it is read beside them; a failed read of the pages is still the one thrown.
  const one = held(read.rows('link_edges', 'check_id', [checkId], { limit: 1 }));
  // The worker stores a link's target in the engine's spelling, and errorLinkTargets lists both the
  // recorded and the spelled URL, so a filter on to_url finds every edge linksFacts lists.
  const targets = errorLinkTargets((await pages).map(pageResultFromRow));
  const [into, any] = await Promise.all([
    read.rows('link_edges', 'to_url', targets, { where: { check_id: checkId } }),
    one,
  ]);
  const key = (r: Record<string, unknown>) => `${String(r.from_url)}\n${String(r.to_url)}`;
  const seen = new Set(into.map(key));
  return [...into, ...any.filter((r) => !seen.has(key(r)))];
}

/** Every fix of the site first seen by this check or one queued before it, whole, and their events. */
async function everyFix(
  read: CheckReader,
  check: Check,
  siteChecks: Promise<readonly Check[]>,
): Promise<ShownFixes> {
  const [rows, checks] = await Promise.all([
    read.rows('site_fixes', 'site_id', [check.site_id]),
    siteChecks,
  ]);
  const until = instant(check.queued_at);
  const asOfThisCheck = new Set(
    checks.filter((c) => instant(c.queued_at) <= until).map((c) => c.id),
  );
  const fixes = rows.map(fixFromRow).filter((f) => asOfThisCheck.has(f.first_seen_check_id));
  const events = await read.rows(
    'fix_events',
    'fix_id',
    fixes.map((f) => f.id),
  );
  return { fixes, events: events.map(fixEventFromRow) };
}

/** The lineages `rows` name, each once. */
const lineagesOf = (rows: readonly Record<string, unknown>[]): string[] => [
  ...new Set(rows.map((r) => r.lineage_id).filter(Boolean) as string[]),
];

/** `edges` and `fixes`: what the page shows of each (EdgeRead; load-fixes.ts FixRead). */
export async function loadCheck(
  read: CheckReader,
  checkId: string,
  edges: EdgeRead = 'all',
  fixes: FixRead = 'all',
): Promise<CheckDataset> {
  return (await loadCheckParts(read, checkId, edges, fixes)).dataset;
}

/** What a caller of `loadCheckParts` has read already, so that it is not read again. */
export interface HeldRows {
  /** The check's own row. */
  check: Record<string, unknown>;
  /** Its site's row. */
  site: Record<string, unknown>;
  /** The site's `checks` rows, being read. */
  siteChecks: Promise<Record<string, unknown>[]>;
}

/** `loadCheck`, with which fixes have a packet when `fixes` leaves the packets unread. */
export async function loadCheckParts(
  read: CheckReader,
  checkId: string,
  edges: EdgeRead,
  fixRead: FixRead,
  known?: HeldRows,
): Promise<{ dataset: CheckDataset; packeted?: ReadonlySet<string> }> {
  const checkRow = known?.check ?? (await read.rows('checks', 'id', [checkId]))[0];
  if (!checkRow) throw new Error(`loadCheck: check ${checkId} not found`);
  // Refused on the stored status before the row is parsed: a check in flight is not read back.
  if (checkRow.status !== 'finished' && checkRow.status !== 'partial')
    throw new Error(
      `loadCheck: check ${checkId} is ${String(checkRow.status)}; only a finished or partial check is read back`,
    );
  const check = checkFromRow(checkRow);
  const siteId = check.site_id;
  const pagesRead = read.rows('page_results', 'check_id', [checkId]);
  const siteChecks = (known?.siteChecks ?? read.rows('checks', 'site_id', [siteId])).then((rows) =>
    rows.map(checkFromRow),
  );
  const changesRead = read
    .rows('changes', 'check_id', [checkId])
    .then((rows) => rows.map(changeFromRow));
  const testsRead = read.rows('access_tests', 'check_id', [checkId]);
  // The lineages the check, its pages and its access tests name, read as soon as those are here. The
  // edges, which are read after the pages, name the pages' own as a rule.
  const lineagesRead = held(
    Promise.all([pagesRead, testsRead]).then(async ([ownPages, ownTests]) => {
      const ids = lineagesOf([checkRow, ...ownPages, ...ownTests]);
      return { ids, rows: await read.rows('measurement_lineages', 'id', ids) };
    }),
  );
  const [siteRows, schedules, pages, edgeList, tests, shown, changes, usageRows] =
    await Promise.all([
      known ? [known.site] : read.rows('sites', 'id', [siteId]),
      read.rows('report_schedules', 'site_id', [siteId]),
      pagesRead,
      edgeRows(
        read,
        checkId,
        edges,
        (checkRow.coverage as { links_not_all_held?: unknown } | null)?.links_not_all_held,
        pagesRead,
      ),
      testsRead,
      fixRead === 'all'
        ? everyFix(read, check, siteChecks)
        : shownFixes(read, fixRead, check, siteChecks, changesRead),
      changesRead,
      read.rows('usage_events', 'check_id', [checkId]),
    ]);
  const [siteRow] = siteRows;
  if (!siteRow) throw new Error(`loadCheck: site ${siteId} of check ${checkId} not found`);

  const fixes = [...shown.fixes].sort((a, b) => a.number - b.number);
  const numberOf = new Map(fixes.map((f) => [f.id, f.number]));
  const number = (fixId: string | null) =>
    fixId === null ? -Infinity : (numberOf.get(fixId) ?? Infinity);

  const { ids: lineageIds, rows: lineagesHere } = await lineagesRead;
  const edgeLineages = lineagesOf(edgeList).filter((id) => !lineageIds.includes(id));
  const lineageRows = [
    ...lineagesHere,
    ...(await read.rows('measurement_lineages', 'id', edgeLineages)),
  ];
  const grading = checkRow.lineage_id;

  const dataset = CheckDatasetSchema.parse({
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
    fix_events: [...shown.events].sort(
      (a, b) =>
        number(a.fix_id) - number(b.fix_id) || instant(a.at) - instant(b.at) || byText(a.id, b.id),
    ),
    changes: [...changes].sort(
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
  return { dataset, ...(shown.packeted && { packeted: shown.packeted }) };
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
  // Each row is parsed already: the dataset's by loadCheck, the checks above. A big check's edges and
  // pages are not parsed a second time.
  return { ...dataset, checks };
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
 *
 * `counted` has the first page say how many rows match, so a list that fits it is not asked for a
 * second page. A list that does not, or an answer with no count, is read to its empty page as above.
 * It is for an account's lists, which are short: the database counts what the filter matches.
 */
export function supabaseCheckReader(
  sb: SupabaseClient,
  { counted = false }: { counted?: boolean } = {},
): CheckReader {
  return {
    async rows(table, column, values, options: ReadOptions = {}) {
      const { where = {}, whereIn = {}, limit, columns, notNull } = options;
      const plain =
        Object.keys(where).length === 0 &&
        Object.keys(whereIn).length === 0 &&
        limit === undefined &&
        columns === undefined &&
        notNull === undefined;
      if (plain && table === 'link_edges' && column === 'check_id' && values.length === 1)
        return edgesByKeyset(sb, values[0]!);
      const out: Record<string, unknown>[] = [];
      for (let i = 0; i < values.length; i += VALUES_PER_REQUEST) {
        if (limit !== undefined && out.length >= limit) break;
        const chunk = values.slice(i, i + VALUES_PER_REQUEST);
        for (let from = 0; ; ) {
          const list = columns?.join(', ') ?? '*';
          const asksCount = counted && limit === undefined && from === 0;
          let query = (
            asksCount
              ? sb.from(table).select(list, { count: 'exact' })
              : sb.from(table).select(list)
          ).in(column, chunk);
          for (const [k, v] of Object.entries(where)) query = query.eq(k, v);
          for (const [k, v] of Object.entries(whereIn)) query = query.in(k, [...v]);
          if (notNull !== undefined) query = query.not(notNull, 'is', null);
          for (const key of KEY[table]) query = query.order(key);
          if (limit !== undefined) {
            const { data, error } = await query.limit(limit - out.length);
            if (error)
              throw new Error(`loadCheck: reading ${table}: ${error.code} ${error.message}`);
            out.push(...(data as unknown as Record<string, unknown>[]));
            break;
          }
          const { data, error, count } = await query.range(from, from + PAGE - 1);
          if (error) throw new Error(`loadCheck: reading ${table}: ${error.code} ${error.message}`);
          if (data.length === 0) break;
          out.push(...(data as unknown as Record<string, unknown>[]));
          if (asksCount && count === data.length) break;
          from += data.length;
        }
      }
      return out;
    },
  };
}
