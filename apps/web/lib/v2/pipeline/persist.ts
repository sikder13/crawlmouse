/**
 * The one writer of a built check (CC-20b D5). The database holds few of the contract's rules (owner
 * ruling 1; RULES_AT_WRITE in apps/web/__tests__/helpers/v2-contract-storage.ts), so every row is
 * parsed again here with its contract schema, and each page joined to the vantage its crawl row
 * carried, before anything is sent.
 *
 * A built check at the page cap measured 5.00 MiB as one request, over the 2 MB bound the owner set
 * (Q11). Its page rows and link edges are written first, in pieces of at most PIECE_ROWS rows and
 * CHUNK_BYTES of JSON, each piece its own request and statement (F-330: one statement for all of them
 * passed production's 8 s `statement_timeout`). A persist step writes at most PIECES_PER_STEP pieces
 * (`persistStep`), so a dense site's rows take several steps, none near the route's time.
 *
 * The other fields are saved in pieces too (issue #492: a big site's fixes alone passed that timeout
 * inside persist_built_check, the one call that wrote them all). `stagedPersist` cuts them: rows by
 * stage_check_rows (the fixes in smaller pieces than the rest, FIX_PIECE_BYTES and FIX_PIECE_ROWS,
 * issue #568), a row too large for one piece by stage_check_row_slice, the check, its result columns
 * and the small fields as text by stage_check_text. begin_staged_persist then holds what is
 * staged to the numbers it is given, each piece is flushed by a statement of its own, the fixes before
 * their events and changes, and finish_staged_check, which takes the check's id, marks it finished.
 * The save is many statements and not one transaction; until the last the check is running, so the
 * read-back refuses it. An attempt clears what an earlier one staged and stages again; a row already
 * written is written the same, and once the check is finished staging answers false and
 * finish_staged_check {written: false}: a retried step changes nothing.
 *
 * One big save at a time (issue #574): a save of more than BIG_SAVE_PIECES pieces writes only while it
 * holds the save lease, one row of the database, and a second one is answered `waiting` until the
 * first has finished (`takeLease`). A write that takes over SLOW_WRITE_MS is followed by a pause.
 *
 * The watermark (CC-26b D5, migration 20261112000001): the build reads the site's fixes and their
 * events minutes before persist runs, and a member can mark a fix done in between. The staged `read`
 * names, per fix the build read, the last event it read (`readOfFixes`), and the flushes withhold
 * every row of this check about a fix whose last event is now another. finish_staged_check answers
 * the verifications the flushes wrote, and each is captured as `fix_closed` (questions.md Q6).
 *
 * `openReplay` puts a check that failed persist_failed back to running from its stored built file,
 * unless the database refuses (begin_staged_persist with `replay`); the persist steps then save it as
 * they save any check (steps/replay.ts).
 *
 * The one-writer guard in persist.test.ts fails when a non-test file under apps/web, inngest, scripts,
 * packages or infra, other than those it lists, writes these tables or calls one of the functions
 * above, as the guard's header defines a write: read from the TypeScript AST, a `from(…)` of one of
 * the tables whose result is not at once `.select`ed, or an `rpc(…)` of such a function, the name
 * worked out from literals, `const`s and relative imports; and in SQL, an INSERT, UPDATE or DELETE.
 * A name it cannot work out (a parameter, say) it does not see. The guard:
 * pnpm --filter @crawlmouse/web exec vitest run lib/v2/pipeline/persist.test.ts -t "one-writer|only code"
 */
import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import {
  AccessTestSchema,
  ChangeSchema,
  CheckSchema,
  CrawlPageSchema,
  FixEventSchema,
  FixSchema,
  LinkEdgeSchema,
  MeasurementLineageSchema,
  PageResultSchema,
  UsageEventSchema,
  instant,
  type CrawlPage,
  type Fix,
  type FixEvent,
  type LinkEdge,
} from '@crawlmouse/types/v2';
import { z } from 'zod';
import {
  SERVER_EVENTS,
  sendWithoutRequest,
  type Sender,
  type ServerEvents,
} from '../account/events';
import { sendFixVerified, type ReadVerifiedFacts } from './fix-verified';
import { DiffInputsSchema, withCoverageAdded } from './rows';
import type {
  FixRead,
  FlushedCollection,
  FlushedColumn,
  PageVantage,
  PersistDb,
  PersistInput,
  CheckIdentity,
  PersistOutcome,
  ReplayRefusal,
  ResultColumn,
  SlicedCollection,
  StagedCollection,
  StagedText,
} from './types';

/** The function that makes a month's partitions (migration 003), called before the edges (F-330). */
export const PARTITIONS_RPC = 'v2_premake_month_partitions';
/** The functions that save the rest of a check in pieces (issue #492). */
export const STAGE_RPC = 'stage_check_rows';
export const STAGE_TEXT_RPC = 'stage_check_text';
export const STAGE_SLICE_RPC = 'stage_check_row_slice';
export const CLEAR_STAGED_RPC = 'clear_staged_check';
export const BEGIN_RPC = 'begin_staged_persist';
export const FLUSH_CHUNK_RPC = 'flush_check_chunk';
export const FLUSH_SLICE_RPC = 'flush_check_row_slice';
export const FLUSH_COLUMN_RPC = 'flush_check_column';
export const FINISH_RPC = 'finish_staged_check';
/**
 * The most JSON one piece carries: half the 2 MB request bound (Q11), and what the staging functions
 * accept: a piece of rows by its jsonb text (`jsonbBytes`), a slice by its decoded bytes.
 */
export const CHUNK_BYTES = 1024 * 1024;
/** The most bytes of JSON text one slice carries: its base64 is then CHUNK_BYTES characters. */
export const SLICE_BYTES = (CHUNK_BYTES / 4) * 3;
/** The check's result columns, each staged as text of its own. */
const RESULT_COLUMNS = [
  'coverage',
  'technical_seo',
  'ai_readability',
  'structure',
  'without_js',
  'content',
  'signals',
  'crawlers',
  'stack',
  'competitors',
] as const satisfies readonly ResultColumn[];
/** The columns a flush of its own writes; finish_staged_check writes the first three above. */
const FLUSHED_COLUMNS = [
  'diff_inputs',
  'structure',
  'without_js',
  'content',
  'signals',
  'crawlers',
  'stack',
  'competitors',
] as const satisfies readonly FlushedColumn[];
/** The rows a flush writes, in the order they are flushed: the fixes before what names them. */
const FLUSHED_ROWS = [
  'access_tests',
  'fixes',
  'fix_events',
  'changes',
] as const satisfies readonly FlushedCollection[];
/**
 * The most link edges or page rows one statement writes (F-330), each piece its own request under
 * PostgREST's 8 s timeout. A piece is also bounded by CHUNK_BYTES of JSON. It was 2,000 until issue
 * #574: production's first 2,000-page save wrote its edges in 21 pieces, the slowest 2,257 ms
 * (a2/evidence/prod-2000), and such writes were slow before the database stopped answering on 25
 * December. A built check stored with the earlier cut keeps its pieces' boundaries, and each of its
 * pieces is written in statements of at most this many rows (`writePieces`).
 * Measured on CI in scripts/db/persist-edges.test.ts against a real Postgres with an 8 s timeout.
 */
export const PIECE_ROWS = 500;
/** The most whole rows one staged piece carries; the fixes have their own, tighter cut below. */
export const STAGED_PIECE_ROWS = 2_000;
/**
 * A save of more pieces than this, its rows' and its staged ones together, is a big save (issue
 * #574): one is written at a time across every audit. 50 is about 15,000 link edges on a small
 * result, or a few hundred fixes with their packets.
 */
export const BIG_SAVE_PIECES = 50;
/**
 * How long the save lease is held without being renewed. A save renews it every LEASE_RENEW_S as it
 * writes and once more as a step ends, so this covers one statement (8 s at most), a pause and the
 * gap between two steps, which reads the built check again. A save that died is waited out this long.
 */
export const LEASE_S = 180;
const LEASE_RENEW_S = 30;
/** A write slower than this is followed by a pause of PAUSE_MS (issue #574). */
export const SLOW_WRITE_MS = 2_000;
export const PAUSE_MS = 2_000;
/**
 * The most pauses one step takes: 120 s of them, so that a last step of several hundred slow writes
 * is not carried past the Inngest route's 800 s by the pauses.
 */
export const PAUSES_PER_STEP = 60;
/**
 * The save lease's row in `rate_limits`, the table the service role already keeps counters in, so no
 * schema change is needed. `request_count` holds the second (Unix time, an int4 until 2038) the lease
 * runs out, which its holder renews it by: a holder whose number is no longer there has lost it. A
 * lease given back is 0. The window is far ahead so prune_rate_limits, which deletes rows 25 hours
 * after theirs, leaves it.
 */
export const LEASE_TABLE = 'rate_limits';
export const LEASE_ROW = {
  bucket_key: 'persist:big-save',
  window_start: '9999-01-01T00:00:00Z',
} as const;
/**
 * The most JSON and the most rows one piece of fixes carries, tighter than CHUNK_BYTES and STAGED_PIECE_ROWS
 * (issue #568): each fix row holds a packet of about 7 KB, and a site's 3,111 fixes in 1 MB pieces
 * ran past 8 s inside flush_check_chunk. An eighth of that piece's bytes is about 1 s at the rate of
 * 1 MB in 8 s. A fix larger than FIX_PIECE_BYTES alone is a piece of its own, and one larger than
 * CHUNK_BYTES is sliced as any other row is. Each save cuts and stages its fixes afresh, so this cut
 * is not stored with the built check as PIECE_CUT is.
 */
export const FIX_PIECE_BYTES = 128 * 1024;
export const FIX_PIECE_ROWS = 100;
/**
 * The most pieces one persist step writes. At production's slowest piece measured (2,257 ms), 50 are
 * 113 s of inserts, which leaves at least 180 s of 300 s for reading the built check from Storage
 * and the finishing call. 300 s is what this was sized for; the Inngest route's `maxDuration`
 * (app/api/webhooks/inngest/route.ts) is 800 s since note 086. At production's mean piece (509 ms) they are 25 s. A check whose rows are more pieces than
 * this takes further steps (inngest/check.ts), and a retry repeats one step's pieces, not all.
 */
export const PIECES_PER_STEP = 50;

/**
 * How a check's rows are cut into pieces and steps. The build step stores the cut of its release
 * with the built check (steps/finish.ts), and every persist step cuts by the stored one, so a deploy
 * between persist steps cannot move a piece's boundaries (QA B3 on #219). A check built before the
 * cut was stored has none and takes this release's; the count before the finishing call
 * (`finishCheck`) catches any row a moved boundary left out.
 */
export interface PieceCut {
  rows: number;
  bytes: number;
  perStep: number;
}
export const PIECE_CUT: PieceCut = {
  rows: PIECE_ROWS,
  bytes: CHUNK_BYTES,
  perStep: PIECES_PER_STEP,
};
const CutSchema = z.strictObject({
  rows: z.int().min(1),
  bytes: z.int().min(1),
  perStep: z.int().min(1),
});

/** page_results' vantage columns, in the crawl row's own shapes. */
const VantageSchema = z.strictObject({
  identity_sent: CrawlPageSchema.shape.identity_sent,
  source_ip_class: CrawlPageSchema.shape.source_ip_class,
  request_headers: CrawlPageSchema.shape.request_headers,
  headers: CrawlPageSchema.shape.headers,
});

const VerifiedSchema = z.strictObject({
  fix_id: z.uuid(),
  type: z.string().min(1),
  checks_to_close: z.int().min(1),
});

const OutcomeSchema = z.strictObject({
  written: z.boolean(),
  counts: z.record(z.string(), z.int().min(0)),
  verified: z.array(VerifiedSchema).default([]),
});

/** begin_staged_persist's answer: not `ready` when the check is written already, or refused. */
const BeganSchema = z.object({
  ready: z.boolean(),
  refused: z
    .enum(['not_persist_failed', 'site_busy', 'newer_result'] satisfies ReplayRefusal[])
    .optional(),
});

/** A flush's answer: not `flushed` when the check is written already. */
const FlushedSchema = z.object({ flushed: z.boolean() });

const ReadSchema = z.array(
  z.strictObject({ fix_id: z.uuid(), last_event_id: z.uuid().nullable() }),
);

/**
 * What a build read of the site's fixes: each fix, with the id of its last event as the engine orders
 * a fix's events (by time, then by id; packages/engine/src/v2/diff/diff.ts), or null for none. The
 * database orders by (at, id) as well, and a uuid compares there as its lowercase text does here.
 */
export function readOfFixes(
  fixes: readonly Pick<Fix, 'id'>[],
  events: readonly Pick<FixEvent, 'id' | 'fix_id' | 'at'>[],
): FixRead[] {
  const last = new Map<string, Pick<FixEvent, 'id' | 'at'>>();
  for (const e of events) {
    const seen = last.get(e.fix_id);
    const later =
      !seen ||
      instant(e.at) > instant(seen.at) ||
      (instant(e.at) === instant(seen.at) && e.id > seen.id);
    if (later) last.set(e.fix_id, e);
  }
  return fixes.map((f) => ({ fix_id: f.id, last_event_id: last.get(f.id)?.id ?? null }));
}

export interface StageCall {
  collection: StagedCollection;
  chunk: number;
  rows: unknown[];
}

/** One request that stages a piece: whole rows, a slice of a field's JSON, or a slice of one row's. */
export type StagedPiece =
  | ({ kind: 'rows' } & StageCall)
  | { kind: 'text'; collection: StagedText; chunk: number; parts: string[] }
  | {
      kind: 'slice';
      collection: SlicedCollection;
      rowIndex: number;
      chunk: number;
      parts: string[];
    };

/** One request that writes what is staged: a piece of rows, one sliced row, or one column. */
export type Flush =
  | { kind: 'rows'; collection: FlushedCollection; chunk: number }
  | { kind: 'slice'; collection: FlushedCollection; rowIndex: number }
  | { kind: 'column'; column: FlushedColumn };

/** What begin_staged_persist holds the staged pieces to: how many of each, and their rows or bytes. */
export interface StagedManifest {
  pieces: Record<string, { chunks: number; rows: number } | { chunks: number; bytes: number }>;
  row_slices: Record<string, { row_index: number; chunks: number; bytes: number }[]>;
}

/** The requests that save every field but the page rows and link edges, in order. */
export interface StagedPersist {
  pieces: StagedPiece[];
  manifest: StagedManifest;
  flushes: Flush[];
}

/** One request's rows: a piece of the page rows or of the link edges. */
export type Piece =
  | { table: 'page_results'; rows: Record<string, unknown>[] }
  | { table: 'link_edges'; rows: LinkEdge[] };

/**
 * The calls that persist a built check: its page rows and link edges, in pieces, written first; then
 * the rest, staged in pieces and flushed (`staged`).
 */
export interface PersistCalls {
  checkId: string;
  /** The cut the pieces were made by: the stored one, or this release's for a check built before. */
  cut: PieceCut;
  staged: StagedPersist;
  /** The access tests' pieces of whole rows, as `staged` holds them. */
  stages: StageCall[];
  /** The page rows, then the edges, each cut into pieces of at most PIECE_ROWS rows and CHUNK_BYTES. */
  pieces: Piece[];
  /** The edges' pieces alone, as `pieces` holds them. */
  edges: LinkEdge[][];
  /** The lineage every page row and edge names (persist_built_check's `fetching`). */
  fetching: unknown;
  /** What persist_built_check holds the built check to; asked before any row is written. */
  identity: CheckIdentity;
  /** The built check's page rows and edges: what the check must store before it is finished. */
  counts: { page_results: number; link_edges: number };
  /**
   * Every field but the bulk rows, whole: what `staged` cuts. It is also what persist_built_check
   * takes with `stages` staged, which the database tests compare the staged save with.
   */
  payload: PersistPayload;
}

/** The final payload's fields. */
export type PersistPayload = Record<
  | 'check'
  | 'fixes'
  | 'fix_events'
  | 'changes'
  | 'lineages'
  | 'usage_event'
  | 'diff_inputs'
  | 'map_path'
  | 'read'
  | 'staged',
  unknown
>;

const encoder = new TextEncoder();

/**
 * `rows` cut into runs of at most `maxBytes` of JSON, in order. A row larger than that on its own is a
 * chunk of its own; the contract's bounds keep every row far below CHUNK_BYTES.
 */
export function chunked(rows: readonly unknown[], maxBytes = CHUNK_BYTES): unknown[][] {
  const out: unknown[][] = [];
  let current: unknown[] = [];
  let bytes = 2; // the array's brackets
  for (const row of rows) {
    const size = encoder.encode(JSON.stringify(row)).length + 1; // and its comma
    if (current.length > 0 && bytes + size > maxBytes) {
      out.push(current);
      current = [];
      bytes = 2;
    }
    current.push(row);
    bytes += size;
  }
  if (current.length > 0) out.push(current);
  return out;
}

/** `rows` cut into pieces of at most `maxRows` rows and CHUNK_BYTES of JSON, in order. */
export function rowPieces<T>(
  rows: readonly T[],
  maxRows = PIECE_ROWS,
  maxBytes = CHUNK_BYTES,
): T[][] {
  return chunked(rows, maxBytes).flatMap((chunk) => {
    const out: T[][] = [];
    for (let i = 0; i < chunk.length; i += maxRows) {
      out.push(chunk.slice(i, i + maxRows) as T[]);
    }
    return out;
  });
}

/** `edges` cut into pieces of at most `maxRows` rows and CHUNK_BYTES of JSON, in order. */
export const edgePieces = (edges: readonly LinkEdge[], maxRows = PIECE_ROWS): LinkEdge[][] =>
  rowPieces(edges, maxRows);

const utf8Bytes = (value: unknown): number => encoder.encode(JSON.stringify(value)).length;

/** The characters jsonb writes a number in: it has no exponent, so 1e21 is its 22 digits. */
function numberBytes(n: number): number {
  const text = JSON.stringify(n);
  const e = /^(-?)\d(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (!e) return text.length;
  const sign = e[1]!.length;
  const decimals = e[2]?.length ?? 0;
  const exponent = Number(e[3]);
  // Below 1: "0.", the zeros, the digits. Above, JSON writes an exponent from 1e21 only, past every
  // digit a double has, so the number is that many digits and one.
  return exponent < 0 ? sign + 2 - exponent + decimals : sign + 1 + exponent;
}

/**
 * The bytes of `value` as Postgres writes a jsonb as text, which is what stage_check_rows bounds a
 * piece by: a space after each `:` and `,`, and numbers without an exponent.
 */
export function jsonbBytes(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return numberBytes(value);
  if (Array.isArray(value)) {
    const items = value.reduce<number>((sum, v) => sum + jsonbBytes(v ?? null), 0);
    return 2 + items + 2 * Math.max(0, value.length - 1);
  }
  if (typeof value === 'object' && value !== null) {
    const fields = Object.entries(value).filter(([, v]) => v !== undefined);
    const bytes = fields.reduce((sum, [k, v]) => sum + utf8Bytes(k) + 2 + jsonbBytes(v), 0);
    return 2 + bytes + 2 * Math.max(0, fields.length - 1);
  }
  return utf8Bytes(value);
}

/** `value`'s JSON as slices of at most SLICE_BYTES, each in base64, and the bytes they hold. */
export function textSlices(value: unknown): { slices: string[]; bytes: number } {
  const text = Buffer.from(JSON.stringify(value ?? null), 'utf8');
  const slices: string[] = [];
  for (let at = 0; at < text.length; at += SLICE_BYTES)
    slices.push(text.subarray(at, at + SLICE_BYTES).toString('base64'));
  return { slices, bytes: text.length };
}

/**
 * `rows` as pieces of at most `maxRows` whole rows and `maxBytes` of jsonb text, in order, a row over
 * `maxBytes` a piece of its own; and the rows over CHUNK_BYTES, each with its index, to be sliced.
 */
function stagedRows(
  rows: readonly unknown[],
  maxRows = STAGED_PIECE_ROWS,
  maxBytes = CHUNK_BYTES,
): {
  chunks: unknown[][];
  large: { index: number; row: unknown }[];
} {
  const chunks: unknown[][] = [];
  const large: { index: number; row: unknown }[] = [];
  let current: unknown[] = [];
  let bytes = 2; // the array's brackets
  const end = () => {
    if (current.length > 0) chunks.push(current);
    current = [];
    bytes = 2;
  };
  rows.forEach((row, index) => {
    const size = jsonbBytes(row) + 2; // and its comma and space
    if (size > CHUNK_BYTES) {
      large.push({ index, row });
      return;
    }
    if (bytes + size > maxBytes || current.length === maxRows) end();
    current.push(row);
    bytes += size;
  });
  end();
  return { chunks, large };
}

type Rows = Record<SlicedCollection, readonly unknown[]>;

/** `rows` and `payload`'s other fields as the requests that stage and flush them. */
function stagedPersist(rows: Rows, payload: PersistPayload): StagedPersist {
  const pieces: StagedPiece[] = [];
  const manifest: StagedManifest = { pieces: {}, row_slices: {} };
  const flushed: Record<string, Flush[]> = {};

  const addRows = (collection: SlicedCollection) => {
    const { chunks, large } =
      collection === 'fixes'
        ? stagedRows(rows.fixes, FIX_PIECE_ROWS, FIX_PIECE_BYTES)
        : stagedRows(rows[collection]);
    chunks.forEach((piece, chunk) => pieces.push({ kind: 'rows', collection, chunk, rows: piece }));
    // begin_staged_persist reads the access tests' numbers from the staged `staged` field.
    if (chunks.length > 0 && collection !== 'access_tests') {
      manifest.pieces[collection] = {
        chunks: chunks.length,
        rows: rows[collection].length - large.length,
      };
    }
    for (const { index, row } of large) {
      const { slices, bytes } = textSlices(row);
      slices.forEach((slice, chunk) =>
        pieces.push({ kind: 'slice', collection, rowIndex: index, chunk, parts: [slice] }),
      );
      (manifest.row_slices[collection] ??= []).push({
        row_index: index,
        chunks: slices.length,
        bytes,
      });
    }
    if (collection === 'read') return;
    flushed[collection] = [
      ...chunks.map((_, chunk) => ({ kind: 'rows' as const, collection, chunk })),
      ...large.map(({ index }) => ({ kind: 'slice' as const, collection, rowIndex: index })),
    ];
  };
  const addText = (collection: StagedText, value: unknown) => {
    const { slices, bytes } = textSlices(value);
    slices.forEach((slice, chunk) =>
      pieces.push({ kind: 'text', collection, chunk, parts: [slice] }),
    );
    manifest.pieces[collection] = { chunks: slices.length, bytes };
  };

  for (const collection of FLUSHED_ROWS) addRows(collection);
  addRows('read');
  const check = { ...(payload.check as Record<string, unknown>) };
  for (const column of RESULT_COLUMNS) {
    addText(`check.${column}`, check[column]);
    delete check[column];
  }
  addText('check', check);
  for (const field of ['lineages', 'usage_event', 'diff_inputs', 'map_path', 'staged'] as const)
    addText(field, payload[field]);

  return {
    pieces,
    manifest,
    flushes: [
      ...FLUSHED_ROWS.flatMap((collection) => flushed[collection]!),
      ...FLUSHED_COLUMNS.map((column) => ({ kind: 'column' as const, column })),
    ],
  };
}

/**
 * The built check's rows, each parsed with its contract schema and every page with its vantage, as
 * the calls that persist it. Throws on a row the contract refuses and on a page with no vantage.
 */
export function persistCalls(input: PersistInput): PersistCalls {
  const { built } = input;
  const page_results = z
    .array(PageResultSchema)
    .parse(built.page_results)
    .map((page) => {
      const vantage = input.vantage.get(page.url);
      if (!vantage) throw new Error(`persistBuiltCheck: no vantage for page ${page.url}`);
      return { ...page, ...VantageSchema.parse(vantage) };
    });
  const link_edges = z.array(LinkEdgeSchema).parse(built.link_edges);
  const rows = {
    access_tests: z.array(AccessTestSchema).parse(built.access_tests),
    fixes: z.array(FixSchema).parse(built.fixes),
    fix_events: z.array(FixEventSchema).parse(built.fix_events),
    changes: z.array(ChangeSchema).parse(built.changes),
    read: ReadSchema.parse(input.read),
  };
  // A check built before `coverage.stopped` was kept, and persisted after the deploy, has none.
  const check = CheckSchema.parse({
    ...built.check,
    coverage: withCoverageAdded(built.check.coverage),
  });
  const fetching = MeasurementLineageSchema.parse(built.lineages.fetching);
  // The edges are written by row, before persist_built_check reads anything (F-330): one naming
  // another check is refused here, as persist_built_check refused a staged row naming another.
  // Page rows too (QA B1 on #219): a row naming another check would land under any check of the
  // same month, as the foreign key is (check_id, check_month).
  const otherPage = page_results.find((p) => p.check_id !== check.id);
  if (otherPage) {
    throw new Error(`persistBuiltCheck: a page names check ${otherPage.check_id}, not ${check.id}`);
  }
  const other = link_edges.find((e) => e.check_id !== check.id);
  if (other) {
    throw new Error(`persistBuiltCheck: an edge names check ${other.check_id}, not ${check.id}`);
  }
  const cut = CutSchema.parse(input.cut ?? PIECE_CUT);
  const edges = rowPieces(link_edges, cut.rows, cut.bytes);
  const payload: PersistPayload = {
    check,
    fixes: rows.fixes,
    fix_events: rows.fix_events,
    changes: rows.changes,
    lineages: {
      grading: MeasurementLineageSchema.parse(built.lineages.grading),
      fetching,
    },
    usage_event: built.usage_event === null ? null : UsageEventSchema.parse(built.usage_event),
    diff_inputs: DiffInputsSchema.parse(built.diff_inputs),
    map_path: z.string().min(1).nullable().parse(input.map_path),
    read: rows.read,
    staged: {
      access_tests: {
        chunks: stagedRows(rows.access_tests).chunks.length,
        rows: rows.access_tests.length,
      },
      // Page rows and link edges are written before these calls (F-330), so none is staged.
      page_results: { chunks: 0, rows: 0 },
      link_edges: { chunks: 0, rows: 0 },
    },
  };
  const staged = stagedPersist(rows, payload);
  return {
    checkId: check.id,
    cut,
    staged,
    stages: staged.pieces.flatMap((p) =>
      p.kind === 'rows' && p.collection === 'access_tests'
        ? [{ collection: p.collection, chunk: p.chunk, rows: p.rows }]
        : [],
    ),
    pieces: [
      ...rowPieces(page_results, cut.rows, cut.bytes).map((rows) => ({
        table: 'page_results' as const,
        rows,
      })),
      ...edges.map((rows) => ({ table: 'link_edges' as const, rows })),
    ],
    edges,
    fetching,
    counts: { page_results: page_results.length, link_edges: link_edges.length },
    identity: {
      site_id: check.site_id,
      trigger: check.trigger,
      grade_version: check.grade_version,
      queued_at: check.queued_at,
      started_at: check.started_at,
    },
    payload,
  };
}

/** The event a verification sends (owner rulings Q6, Q7), one of the catalogue's server events. */
const FIX_CLOSED = 'fix_closed' satisfies (typeof SERVER_EVENTS)[number];

/** The clock a save times its writes by and pauses on. */
export interface SaveClock {
  /** Milliseconds since the epoch. */
  now(): number;
  sleep(ms: number): Promise<void>;
}
const SYSTEM_CLOCK: SaveClock = {
  now: Date.now,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** The save lease, held: `until` is the second it runs out, which the next step holds it by. */
interface Lease {
  readonly until: number;
  /** Extends it once LEASE_RENEW_S have passed since it last was, or now; throws when it is lost. */
  renew(now?: boolean): Promise<void>;
  release(): Promise<void>;
}

/** Whether `calls` is a big save, which holds the save lease while it writes (BIG_SAVE_PIECES). */
const isBigSave = ({ counts, staged }: PersistCalls): boolean =>
  Math.ceil((counts.page_results + counts.link_edges) / PIECE_ROWS) + staged.pieces.length >
  BIG_SAVE_PIECES;

/**
 * The save lease: the one an earlier step of this save held until `held`, or else a free one. Null
 * while another save holds it.
 */
async function takeLease(db: PersistDb, clock: SaveClock, held?: number): Promise<Lease | null> {
  const seconds = () => Math.floor(clock.now() / 1000);
  let at = seconds();
  let until = at + LEASE_S;
  const kept = held !== undefined && (await db.moveSaveLease(held, until));
  if (!kept && !(await db.takeSaveLease(at, until))) return null;
  return {
    get until() {
      return until;
    },
    async renew(now = false) {
      const t = seconds();
      if (!now && t - at < LEASE_RENEW_S) return;
      if (!(await db.moveSaveLease(until, t + LEASE_S))) {
        throw new Error('persist: the save lease ran out and another big save may hold it');
      }
      at = t;
      until = t + LEASE_S;
    },
    async release() {
      // One that cannot be given back runs out by itself, and the save's own outcome stands.
      await db.moveSaveLease(until, 0).catch(() => false);
    },
  };
}

/**
 * `db` with each write renewing `lease` first, and followed by a pause when it took over
 * SLOW_WRITE_MS. finish_staged_check is left as it is: nothing is written after it.
 */
function pacedDb(db: PersistDb, clock: SaveClock, lease: Lease | null): PersistDb {
  let pauses = 0;
  const paced =
    <A extends unknown[], R>(write: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      await lease?.renew();
      const from = clock.now();
      const answered = await write(...args);
      if (clock.now() - from > SLOW_WRITE_MS && pauses < PAUSES_PER_STEP) {
        pauses += 1;
        await clock.sleep(PAUSE_MS);
      }
      return answered;
    };
  return {
    ...db,
    insertPageResults: paced(db.insertPageResults),
    insertEdges: paced(db.insertEdges),
    clearStagedCheck: paced(db.clearStagedCheck),
    stageCheckRows: paced(db.stageCheckRows),
    stageCheckText: paced(db.stageCheckText),
    stageCheckRowSlice: paced(db.stageCheckRowSlice),
    beginStagedPersist: paced(db.beginStagedPersist),
    flushCheckChunk: paced(db.flushCheckChunk),
    flushCheckRowSlice: paced(db.flushCheckRowSlice),
    flushCheckColumn: paced(db.flushCheckColumn),
  };
}

/**
 * `write` over the paced database, holding the save lease when `calls` is a big save; `'busy'`, with
 * nothing written, while another big save holds it. A `write` that throws gives the lease back, and
 * one that answers says by `goesOn` whether the save has further steps, which keep it (`lease`).
 */
async function inTurn<T>(
  db: PersistDb,
  calls: PersistCalls,
  clock: SaveClock,
  held: number | undefined,
  write: (db: PersistDb) => Promise<T>,
  goesOn: (answer: T) => boolean,
): Promise<'busy' | { answer: T; lease?: number }> {
  if (!isBigSave(calls)) return { answer: await write(pacedDb(db, clock, null)) };
  const lease = await takeLease(db, clock, held);
  if (lease === null) return 'busy';
  try {
    const answer = await write(pacedDb(db, clock, lease));
    if (goesOn(answer)) {
      await lease.renew(true);
      return { answer, lease: lease.until };
    }
    await lease.release();
    return { answer };
  } catch (error) {
    await lease.release();
    throw error;
  }
}

/**
 * Writes pieces [from, to) of `calls`, a request each (F-330), or several of at most PIECE_ROWS rows
 * for a piece of an earlier release's larger cut (issue #574). Asks first whether the check may be
 * written: one that does not exist, or that the built check does not match, throws before any row;
 * one that is not running writes nothing (written already, or refused by the finishing call). Each
 * piece skips a row already written, so a retried step repeats its pieces safely. The check is
 * finished only by finish_staged_check, after the last piece, and until then the read-back refuses
 * it (load.ts: finished or partial).
 */
async function writePieces(db: PersistDb, calls: PersistCalls, from: number, to: number) {
  if (from >= to) return;
  const target = await db.rowTarget(calls.checkId, calls.fetching, calls.identity);
  if (!target.running) return;
  const named = { check_month: target.checkMonth, lineage_id: target.lineageId };
  for (let i = from; i < to; i++) {
    const piece = calls.pieces[i]!;
    const all = piece.rows.map((r) => ({ ...r, ...named }));
    // By rows alone: the piece is within its cut's bytes already.
    for (const rows of rowPieces(all, PIECE_ROWS, Number.MAX_SAFE_INTEGER)) {
      if (piece.table === 'page_results') await db.insertPageResults(rows);
      else await db.insertEdges(rows);
    }
  }
}

/** What the check's stored rows must number before the finishing call: the built check's. */
interface Shortfall {
  stored: { page_results: number; link_edges: number };
  built: { page_results: number; link_edges: number };
}

/**
 * Whether the rows the pieces wrote are all stored (QA B3 on #219): for a running check, the
 * stored `page_results` and `link_edges` of the check against the built check's. Null when they
 * agree, or when the check is not running (written already, or refused by the finishing call).
 */
async function shortfallOf(db: PersistDb, calls: PersistCalls): Promise<Shortfall | null> {
  const stored = await db.storedRows(calls.checkId);
  if (stored.status !== 'running') return null;
  const built = { page_results: calls.counts.page_results, link_edges: calls.counts.link_edges };
  const same = stored.page_results === built.page_results && stored.link_edges === built.link_edges;
  return same
    ? null
    : { stored: { page_results: stored.page_results, link_edges: stored.link_edges }, built };
}

/** The error a shortfall that a restart did not mend fails the persist with, naming both counts. */
const shortfallError = (checkId: string, { stored, built }: Shortfall) =>
  new Error(
    `persistBuiltCheck: check ${checkId} stores ${stored.page_results} of ${built.page_results} ` +
      `page_results and ${stored.link_edges} of ${built.link_edges} link_edges after a restart ` +
      'from piece 0',
  );

/**
 * Stages every piece of `calls`, over nothing an earlier attempt staged. False when the check is
 * written already, which stops the staging.
 */
async function stageAll(db: PersistDb, { checkId, staged }: PersistCalls): Promise<boolean> {
  await db.clearStagedCheck(checkId);
  for (const p of staged.pieces) {
    const answered =
      p.kind === 'rows'
        ? await db.stageCheckRows(checkId, p.collection, p.chunk, p.rows)
        : p.kind === 'text'
          ? await db.stageCheckText(checkId, p.collection, p.chunk, p.parts)
          : await db.stageCheckRowSlice(checkId, p.collection, p.rowIndex, p.chunk, p.parts);
    if (!z.boolean().parse(answered)) return false;
  }
  return true;
}

/** begin_staged_persist over what `stageAll` staged. */
async function begin(db: PersistDb, { checkId, staged }: PersistCalls, replay: boolean) {
  return BeganSchema.parse(
    await db.beginStagedPersist({
      check_id: checkId,
      ...(replay && { replay }),
      ...staged.manifest,
    }),
  );
}

/** Stages the check, begins, flushes each piece in order and finishes; stops where it is written. */
async function saveStaged(db: PersistDb, calls: PersistCalls): Promise<PersistOutcome> {
  const { checkId, staged } = calls;
  if ((await stageAll(db, calls)) && (await begin(db, calls, false)).ready) {
    for (const f of staged.flushes) {
      const answered =
        f.kind === 'rows'
          ? await db.flushCheckChunk(checkId, f.collection, f.chunk)
          : f.kind === 'slice'
            ? await db.flushCheckRowSlice(checkId, f.collection, f.rowIndex)
            : await db.flushCheckColumn(checkId, f.column);
      if (!FlushedSchema.parse(answered).flushed) break;
    }
  }
  // Written already: the call says so and changes nothing.
  return OutcomeSchema.parse(await db.finishStagedCheck({ check_id: checkId }));
}

/**
 * Opens a check that failed persist_failed for its built check to be saved again: staged whole, then
 * begin_staged_persist with `replay`, which in one statement refuses it or puts it back to running.
 * A refusal clears what was staged and changes nothing else. The persist steps then save it. Staging a
 * big save is part of it, so it is refused `save_busy`, with nothing staged, while another is writing.
 */
export async function openReplay(
  db: PersistDb,
  input: PersistInput,
  clock: SaveClock = SYSTEM_CLOCK,
): Promise<ReplayOpened> {
  const calls = persistCalls(input);
  const open = async (paced: PersistDb): Promise<ReplayOpened> => {
    // Not staged: the check has been finished since the caller read it.
    if (!(await stageAll(paced, calls))) return { opened: false, refused: 'not_persist_failed' };
    const { ready, refused = 'not_persist_failed' } = await begin(paced, calls, true);
    if (ready) return { opened: true };
    await paced.clearStagedCheck(calls.checkId);
    return { opened: false, refused };
  };
  const turn = await inTurn(db, calls, clock, undefined, open, () => false);
  return turn === 'busy' ? { opened: false, refused: 'save_busy' } : turn.answer;
}

type ReplayOpened = { opened: true } | { opened: false; refused: ReplayRefusal };

/**
 * The staged save, then `fix_closed` for each verification it wrote, as `account:<id>` of the usage
 * event's account (a site no account keeps has none, and sends nothing), through the product's server
 * sender. A repeated save answers no verifications, so a retried step does not send them twice. No
 * request reaches this step, so no consent cookie can be read here.
 */
async function finishCheck(
  db: PersistDb,
  calls: PersistCalls,
  input: PersistInput,
  send: Sender,
  verifiedFacts?: ReadVerifiedFacts,
): Promise<PersistOutcome> {
  const answered = await saveStaged(db, calls);
  // The staged save moved no page row or edge (none was staged): their counts are the rows stored,
  // which shortfallOf held equal to the built check's before it.
  const outcome = answered.written
    ? { ...answered, counts: { ...answered.counts, ...calls.counts } }
    : answered;
  const accountId = input.built.usage_event?.account_id ?? null;
  if (accountId !== null) {
    for (const v of outcome.verified) {
      const properties: ServerEvents[typeof FIX_CLOSED] = {
        type: v.type,
        checksToClose: v.checks_to_close,
      };
      await send(FIX_CLOSED, accountId, properties).catch(() => undefined);
    }
    // S-14: fix_verified for each fix a fix re-check confirmed (lib/v2/pipeline/fix-verified.ts).
    await sendFixVerified(calls.checkId, accountId, outcome.verified, send, verifiedFacts);
  }
  return outcome;
}

/**
 * Persists the built check whole: every piece, then the finishing call (`finishCheck`). When the
 * stored rows fall short of the built check's, every piece is written once more; a second shortfall
 * fails, naming both counts. It is persistStep with every piece in one step, and has no step to wait
 * in: a big save throws while another is writing.
 */
export async function persistBuiltCheck(
  db: PersistDb,
  input: PersistInput,
  send: Sender = sendWithoutRequest,
  verifiedFacts?: ReadVerifiedFacts,
  clock: SaveClock = SYSTEM_CLOCK,
): Promise<PersistOutcome> {
  let at: StepAt = { from: 0 };
  for (;;) {
    const whole = { ...at, perStep: Number.MAX_SAFE_INTEGER };
    const step = await persistStep(db, input, whole, send, verifiedFacts, clock);
    if (step.next === null) return step.outcome;
    if (step.waiting) throw new Error('persistBuiltCheck: another big save is writing');
    at = { from: step.next, restarted: step.restarted, lease: step.lease };
  }
}

/**
 * What one persist step did: more pieces to write from `next` (from piece 0 again, `restarted`, when
 * the stored rows fell short), or the check's outcome. A big save's step also answers the `lease` its
 * next step holds the save lease by, or `waiting`: another big save is writing, and it wrote nothing.
 */
export type PersistStep =
  | { next: number; restarted: boolean; lease?: number; waiting?: true }
  | { next: null; outcome: PersistOutcome };

/** Where a persist step starts: its first piece, and whether the persist has restarted once. */
export interface StepAt {
  from: number;
  restarted?: boolean;
  /** The save lease the step before answered. */
  lease?: number;
  /** Pieces a step; the stored cut's when left out. */
  perStep?: number;
}

/**
 * One persist step (F-330): pieces [from, from + perStep), then, when no piece is left, the count
 * of the stored rows and the finishing call. The pieces are cut again from the stored built check
 * on every step, by its stored cut, so a step names where the next one starts and nothing else.
 * When the stored rows fall short of the built check's, the persist starts again from piece 0
 * (every piece skips a row already written); a second shortfall fails, naming both counts.
 */
export async function persistStep(
  db: PersistDb,
  input: PersistInput,
  at: StepAt,
  send: Sender = sendWithoutRequest,
  verifiedFacts?: ReadVerifiedFacts,
  clock: SaveClock = SYSTEM_CLOCK,
): Promise<PersistStep> {
  const calls = persistCalls(input);
  const { from, restarted = false, perStep = calls.cut.perStep } = at;
  if (!Number.isInteger(from) || from < 0 || !Number.isInteger(perStep) || perStep < 1) {
    throw new Error(`persistStep: from ${from} and perStep ${perStep} are not a step`);
  }
  const to = Math.min(calls.pieces.length, from + perStep);
  const write = async (paced: PersistDb): Promise<PersistStep> => {
    await writePieces(paced, calls, from, to);
    if (to < calls.pieces.length) return { next: to, restarted };
    const short = await shortfallOf(paced, calls);
    if (short !== null) {
      if (restarted) throw shortfallError(calls.checkId, short);
      return { next: 0, restarted: true };
    }
    return { next: null, outcome: await finishCheck(paced, calls, input, send, verifiedFacts) };
  };
  const turn = await inTurn(db, calls, clock, at.lease, write, (step) => step.next !== null);
  if (turn === 'busy') return { next: from, restarted, waiting: true };
  const { answer: step, lease } = turn;
  return step.next === null || lease === undefined ? step : { ...step, lease };
}

/**
 * Each fetched crawl row's vantage, by URL. A URL fetched twice takes its last row, as the builder's
 * assemble() reads the batches.
 */
export function pageVantage(pages: readonly CrawlPage[]): Map<string, PageVantage> {
  const vantage = new Map<string, PageVantage>();
  for (const page of pages) {
    if (page.outcome !== 'fetched') continue;
    vantage.set(page.url, {
      identity_sent: page.identity_sent,
      source_ip_class: page.source_ip_class,
      request_headers: page.request_headers,
      headers: page.headers,
    });
  }
  return vantage;
}

const ReplayStates = z
  .array(
    z.object({
      status: z.string(),
      failure_reason: z.string().nullable(),
      persist_replay: z.boolean(),
    }),
  )
  .max(1);

/** An rpc's answer: its data, or a throw naming the function, the error's code and its message. */
function answer(rpc: string, { data, error }: { data: unknown; error: PostgrestError | null }) {
  if (error) throw new Error(`${rpc}: ${error.code} ${error.message}`);
  return data;
}

export function supabasePersistDb(sb: SupabaseClient): PersistDb {
  /** Sets the lease row's number to `until` where it is equal to, or less than, `than`; whether it did. */
  const setLease = async (until: number, op: 'eq' | 'lt', than: number): Promise<boolean> => {
    const set = sb
      .from(LEASE_TABLE)
      .update({ request_count: until })
      .eq('bucket_key', LEASE_ROW.bucket_key)
      .eq('window_start', LEASE_ROW.window_start)
      .filter('request_count', op, than)
      .select('bucket_key');
    return z.array(z.unknown()).parse(answer(LEASE_TABLE, await set)).length === 1;
  };
  // Each call names its function here, where the one-writer guard in persist.test.ts reads it.
  return {
    // Two saves that ask at once: Postgres makes the second wait for the first's row, and then tests
    // its number again (or, for the first lease ever, finds the row there), so one of them has it.
    async takeSaveLease(now, until) {
      if (await setLease(until, 'lt', now)) return true;
      const made = await sb
        .from(LEASE_TABLE)
        .upsert(
          { ...LEASE_ROW, request_count: until },
          { onConflict: 'bucket_key,window_start', ignoreDuplicates: true },
        )
        .select('bucket_key');
      return z.array(z.unknown()).parse(answer(LEASE_TABLE, made)).length === 1;
    },
    moveSaveLease: (from, until) => setLease(until, 'eq', from),
    stageCheckRows: async (checkId, collection, chunk, rows) =>
      answer(
        STAGE_RPC,
        await sb.rpc(STAGE_RPC, {
          p_check: checkId,
          p_collection: collection,
          p_chunk: chunk,
          p_rows: rows,
        }),
      ),
    stageCheckText: async (checkId, collection, chunk, parts) =>
      answer(
        STAGE_TEXT_RPC,
        await sb.rpc(STAGE_TEXT_RPC, {
          p_check: checkId,
          p_collection: collection,
          p_chunk: chunk,
          p_parts: parts,
        }),
      ),
    stageCheckRowSlice: async (checkId, collection, rowIndex, chunk, parts) =>
      answer(
        STAGE_SLICE_RPC,
        await sb.rpc(STAGE_SLICE_RPC, {
          p_check: checkId,
          p_collection: collection,
          p_row_index: rowIndex,
          p_chunk: chunk,
          p_parts: parts,
        }),
      ),
    clearStagedCheck: async (checkId) =>
      answer(CLEAR_STAGED_RPC, await sb.rpc(CLEAR_STAGED_RPC, { p_check: checkId })),
    beginStagedPersist: async (payload) =>
      answer(BEGIN_RPC, await sb.rpc(BEGIN_RPC, { p: payload })),
    flushCheckChunk: async (checkId, collection, chunk) =>
      answer(
        FLUSH_CHUNK_RPC,
        await sb.rpc(FLUSH_CHUNK_RPC, {
          p_check: checkId,
          p_collection: collection,
          p_chunk: chunk,
        }),
      ),
    flushCheckRowSlice: async (checkId, collection, rowIndex) =>
      answer(
        FLUSH_SLICE_RPC,
        await sb.rpc(FLUSH_SLICE_RPC, {
          p_check: checkId,
          p_collection: collection,
          p_row_index: rowIndex,
        }),
      ),
    flushCheckColumn: async (checkId, column) =>
      answer(
        FLUSH_COLUMN_RPC,
        await sb.rpc(FLUSH_COLUMN_RPC, { p_check: checkId, p_column: column }),
      ),
    finishStagedCheck: async (payload) =>
      answer(FINISH_RPC, await sb.rpc(FINISH_RPC, { p: payload })),
    async replayState(checkId) {
      const rows = ReplayStates.parse(
        answer(
          'checks',
          await sb
            .from('checks')
            .select('status, failure_reason, persist_replay')
            .eq('id', checkId),
        ),
      );
      return rows[0] ?? null;
    },
    async rowTarget(checkId, fetching, identity) {
      const l = MeasurementLineageSchema.parse(fetching);
      const found = z
        .array(z.object({ status: z.string(), check_month: z.string() }))
        .max(1)
        .parse(
          answer('checks', await sb.from('checks').select('status, check_month').eq('id', checkId)),
        );
      if (found.length === 0) throw new Error(`persistBuiltCheck: check ${checkId} not found`);
      // In persist_built_check's order: a check that is not running first, then the comparison.
      const { status, check_month: checkMonth } = found[0]!;
      if (status !== 'running') return { running: false, status };
      // persist_built_check's own test of the built check against its row, asked here before any
      // row is written. PostgREST compares the times as timestamptz, to the microsecond.
      let same = sb
        .from('checks')
        .select('id')
        .eq('id', checkId)
        .eq('site_id', identity.site_id)
        .eq('trigger', identity.trigger)
        .eq('grade_version', identity.grade_version)
        .eq('queued_at', identity.queued_at);
      same =
        identity.started_at === null
          ? same.is('started_at', null)
          : same.eq('started_at', identity.started_at);
      if (z.array(z.unknown()).parse(answer('checks', await same)).length !== 1) {
        throw new Error(
          `persistBuiltCheck: the built check's site, trigger, grade version, queue time or start time differs from check ${checkId}`,
        );
      }
      // The month's partitions, as persist_built_check makes them before its first row.
      answer(
        PARTITIONS_RPC,
        await sb.rpc(PARTITIONS_RPC, { p_from: checkMonth, p_through: checkMonth }),
      );
      const key = {
        engine_sha: l.engine_sha,
        detector_ruleset_version: l.detector_ruleset_version,
        crawler_registry_version: l.crawler_registry_version,
        worker_release: l.worker_release,
        population_version: l.population_version,
      };
      // As persist_built_check writes it: its natural key decides, and an existing row is kept.
      answer(
        'measurement_lineages',
        await sb
          .from('measurement_lineages')
          .upsert(
            { id: l.id, ...key, created_at: l.created_at },
            { onConflict: Object.keys(key).join(','), ignoreDuplicates: true },
          ),
      );
      let q = sb
        .from('measurement_lineages')
        .select('id')
        .eq('engine_sha', key.engine_sha)
        .eq('detector_ruleset_version', key.detector_ruleset_version)
        .eq('crawler_registry_version', key.crawler_registry_version);
      q =
        key.worker_release === null
          ? q.is('worker_release', null)
          : q.eq('worker_release', key.worker_release);
      q =
        key.population_version === null
          ? q.is('population_version', null)
          : q.eq('population_version', key.population_version);
      const lineage = z
        .array(z.object({ id: z.uuid() }))
        .length(1)
        .parse(answer('measurement_lineages', await q));
      return { running: true, lineageId: lineage[0]!.id, checkMonth };
    },
    async storedRows(checkId) {
      const status = z
        .array(z.object({ status: z.string() }))
        .length(1)
        .parse(answer('checks', await sb.from('checks').select('status').eq('id', checkId)));
      const counted = async (table: 'page_results' | 'link_edges') => {
        const { count, error } = await sb
          .from(table)
          .select('check_id', { count: 'exact', head: true })
          .eq('check_id', checkId);
        if (error) throw new Error(`${table}: ${error.code} ${error.message}`);
        return z.int().min(0).parse(count);
      };
      return {
        status: status[0]!.status,
        page_results: await counted('page_results'),
        link_edges: await counted('link_edges'),
      };
    },
    async insertPageResults(rows) {
      answer(
        'page_results',
        await sb.from('page_results').upsert([...rows], {
          onConflict: 'check_id,url_hash,check_month',
          ignoreDuplicates: true,
        }),
      );
    },
    async insertEdges(rows) {
      answer(
        'link_edges',
        await sb.from('link_edges').upsert([...rows], {
          onConflict: 'check_id,from_hash,to_hash,check_month',
          ignoreDuplicates: true,
        }),
      );
    },
  };
}
