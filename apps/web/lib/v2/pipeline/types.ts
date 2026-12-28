/**
 * The seams of the check pipeline (CC-20b): the events it sends, a batch's row, what persistence and
 * the read-back take, and where a check's evidence lives. Each implementation is one module of this
 * directory; this file holds no behaviour beyond the evidence path.
 */
import type { BuiltCheck } from '@crawlmouse/engine/v2/pipeline';
import type { CrawlPage, FixtureDataset } from '@crawlmouse/types/v2';
import type { BatchKind } from '../../worker-client/types';

/** The pipeline's events live with the Inngest functions that send and receive them. */
export type {
  CheckCancelRequested,
  CheckNotifyRequested,
  CheckFailed,
  CheckFinished,
  CheckRequested,
} from '../../../../../inngest/check-events';

/** One batch of one check: `batch` is the worker's batch number, unique within the check. */
export interface BatchRef {
  checkId: string;
  batch: number;
  kind: BatchKind;
}

/** `crawl_batches.status` (migration 008). */
export type CrawlBatchStatus = 'posted' | 'done' | 'failed' | 'released';

/** A `crawl_batches` row (migration 008), as PostgREST returns it. */
export interface CrawlBatchRow {
  check_id: string;
  batch: number;
  kind: BatchKind;
  nonce: string;
  status: CrawlBatchStatus;
  posted_at: string;
  finished_at: string | null;
  summary: unknown;
  /** The object's path in the `evidence` bucket, once the result is stored. */
  result_path: string | null;
}

/** page_results' vantage columns, which PageResult does not carry: the crawl row's, as fetched. */
export type PageVantage = Pick<
  CrawlPage,
  'identity_sent' | 'source_ip_class' | 'request_headers' | 'headers'
>;

export interface PersistInput {
  built: BuiltCheck;
  /** Every PageResult's vantage, by URL. */
  vantage: ReadonlyMap<string, PageVantage>;
  /** The stored map drawing's path in the `evidence` bucket (D10); null when none was drawn. */
  map_path: string | null;
  /** What the build read of each fix (`readOfFixes`): persist withholds a fix that moved since. */
  read: readonly FixRead[];
  /**
   * How the rows are cut into pieces and steps, as the build step stored it (persist.ts PieceCut).
   * Left out for a check built before it was stored: the persist then takes its release's cut.
   */
  cut?: { rows: number; bytes: number; perStep: number };
}

/** One fix the build read, and the last of its events the build read (null when it had none). */
export interface FixRead {
  fix_id: string;
  last_event_id: string | null;
}

/** A fix this persist verified, as finish_staged_check answers it (CC-26b Q6). */
export interface VerifiedFix {
  fix_id: string;
  type: string;
  checks_to_close: number;
}

export interface PersistOutcome {
  /** False when the check had been written already: the call changed nothing. */
  written: boolean;
  counts: Readonly<Record<string, number>>;
  /** The verifications this call wrote; none when `written` is false. */
  verified: readonly VerifiedFix[];
}

/** The collections `stage_check_rows` takes, as pieces of whole rows. */
export type StagedCollection =
  | 'page_results'
  | 'link_edges'
  | 'access_tests'
  | 'fixes'
  | 'fix_events'
  | 'changes'
  | 'read';
/** The collections one row of which may be staged in slices (`stage_check_row_slice`). */
export type SlicedCollection = Exclude<StagedCollection, 'page_results' | 'link_edges'>;
/** The collections whose staged rows are written by a flush: `read` is only read. */
export type FlushedCollection = Exclude<SlicedCollection, 'read'>;
/** The check's large result columns, each staged as text of its own (`check.<column>`). */
export type ResultColumn =
  | 'coverage'
  | 'technical_seo'
  | 'ai_readability'
  | 'structure'
  | 'without_js'
  | 'content'
  | 'signals'
  | 'crawlers'
  | 'stack'
  | 'competitors';
/** The fields `stage_check_text` takes, as slices of their JSON text. */
export type StagedText =
  | 'check'
  | `check.${ResultColumn}`
  | 'lineages'
  | 'usage_event'
  | 'diff_inputs'
  | 'map_path'
  | 'staged';
/** The columns `flush_check_column` writes; finish_staged_check writes the other three. */
export type FlushedColumn =
  | 'diff_inputs'
  | Exclude<ResultColumn, 'coverage' | 'technical_seo' | 'ai_readability'>;

/** Why a replay is refused: begin_staged_persist's reasons, and `save_busy`, another big save's turn. */
export type ReplayRefusal = 'not_persist_failed' | 'site_busy' | 'newer_result' | 'save_busy';

/** What a replay reads of a check before it touches it. */
export interface ReplayState {
  status: string;
  failure_reason: string | null;
  /** True from the moment a replay opened the check until it is finished or failed again. */
  persist_replay: boolean;
}

/**
 * The calls persistence makes (issue #492): each field of the built check staged in pieces, then
 * `begin_staged_persist`, a flush per piece, and `finish_staged_check`, whose payload is the check's
 * id. Each is one request and one statement.
 */
export interface PersistDb {
  stageCheckRows(
    checkId: string,
    collection: StagedCollection,
    chunk: number,
    rows: readonly unknown[],
  ): Promise<unknown>;
  /** `parts`: base64 of consecutive bytes of the field's JSON text. */
  stageCheckText(
    checkId: string,
    collection: StagedText,
    chunk: number,
    parts: readonly string[],
  ): Promise<unknown>;
  /** `parts`: base64 of consecutive bytes of one row's JSON text. */
  stageCheckRowSlice(
    checkId: string,
    collection: SlicedCollection,
    rowIndex: number,
    chunk: number,
    parts: readonly string[],
  ): Promise<unknown>;
  /** Deletes what is staged for a check that is not written. */
  clearStagedCheck(checkId: string): Promise<unknown>;
  beginStagedPersist(payload: unknown): Promise<unknown>;
  flushCheckChunk(checkId: string, collection: FlushedCollection, chunk: number): Promise<unknown>;
  flushCheckRowSlice(
    checkId: string,
    collection: FlushedCollection,
    rowIndex: number,
  ): Promise<unknown>;
  flushCheckColumn(checkId: string, column: FlushedColumn): Promise<unknown>;
  finishStagedCheck(payload: unknown): Promise<unknown>;
  /** Null when there is no such check. */
  replayState(checkId: string): Promise<ReplayState | null>;
  /**
   * F-330: what a page or edge row names before the staged save begins, and whether it may be
   * written. Throws when the check does not exist, or when the built check's site, trigger, grade
   * version, queue time or start time differs from its row (persist_built_check's own refusals,
   * asked before any row is written). A check that is not running answers its status and nothing
   * else. A running one has its month's partitions made and its `fetching` lineage written as
   * persist_built_check writes it (`on conflict do nothing` on the natural key), and answers the
   * lineage's id and the check's `check_month`.
   */
  rowTarget(checkId: string, fetching: unknown, identity: CheckIdentity): Promise<RowTarget>;
  /** F-330: one piece of a check's page rows; a row already written is skipped, not an error. */
  insertPageResults(rows: readonly Record<string, unknown>[]): Promise<void>;
  /** F-330: one piece of a check's link edges; a row already written is skipped, not an error. */
  insertEdges(rows: readonly Record<string, unknown>[]): Promise<void>;
  /** QA B3 on #219: the check's status, and how many page rows and edges it stores. */
  storedRows(
    checkId: string,
  ): Promise<{ status: string; page_results: number; link_edges: number }>;
  /**
   * Issue #574: takes the save lease until `until` when nobody holds it at `now`, both in seconds;
   * whether it did. Of two that ask at once, one is answered true.
   */
  takeSaveLease(now: number, until: number): Promise<boolean>;
  /** Moves the save lease its holder has until `from` to `until`, 0 to give it back; false when lost. */
  moveSaveLease(from: number, until: number): Promise<boolean>;
}

/** The columns persist_built_check holds a built check to, as its row has them. */
export interface CheckIdentity {
  site_id: string;
  trigger: string;
  grade_version: string;
  queued_at: string;
  started_at: string | null;
}

export type RowTarget =
  | { running: true; lineageId: string; checkMonth: string }
  | { running: false; status: string };

/** The tables the read-back reads. */
export type ReadTable =
  | 'checks'
  | 'sites'
  | 'report_schedules'
  | 'accounts'
  | 'seats'
  | 'page_results'
  | 'link_edges'
  | 'crawl_batches'
  | 'access_tests'
  | 'site_fixes'
  | 'fix_events'
  | 'changes'
  | 'measurement_lineages'
  | 'usage_events';

/**
 * Rows as PostgREST serialises them (JSON), where `column` is one of `values`. A list is read whole:
 * an implementation pages past PostgREST's row cap rather than return part of a table.
 */
/**
 * Further filters on a read: each `where` column equal to its value; each `whereIn` column one of its
 * values, a short list, since it travels in the URL; the `notNull` column not null; at most `limit`
 * rows. `columns` names the columns a row comes back with; every column when absent.
 */
export interface ReadOptions {
  where?: Readonly<Record<string, string>>;
  whereIn?: Readonly<Record<string, readonly string[]>>;
  notNull?: string;
  limit?: number;
  columns?: readonly string[];
}

export interface CheckReader {
  rows(
    table: ReadTable,
    column: string,
    values: readonly string[],
    options?: ReadOptions,
  ): Promise<Record<string, unknown>[]>;
}

/**
 * A persisted check as the screens read it: FixtureDataset's collections, with a provenance that says
 * it was measured. FixtureDataset's own provenance can only be "fixture" (types/src/v2/fixture.ts).
 */
export type CheckDataset = Omit<FixtureDataset, 'provenance'> & { provenance: 'measured' };

/** The private bucket a check's batch results, seeds, render, built check and map live in (D7). */
export const EVIDENCE_BUCKET = 'evidence';

export interface EvidenceOwner {
  /** Null for a site no account keeps: its objects live under `anon/`. */
  accountId: string | null;
  siteId: string;
  checkId: string;
}

export type EvidenceName =
  | `batch-${number}`
  | 'seeds'
  // What crawl batches are planned from, kept while the check runs (steps/stored.ts).
  | 'crawl-plan'
  // The original pages a re-check asks for first, kept while it runs (steps/history.ts).
  | 'recheck-originals'
  | 'render'
  // Row 17: a full render's outcome, and its work while it runs (steps/full-render.ts).
  | 'render-full'
  | 'render-full-progress'
  | 'built'
  | 'map';

/** `{account_id|anon}/{site_id}/{check_id}/{name}.json.gz`, inside EVIDENCE_BUCKET. */
export const evidencePath = (owner: EvidenceOwner, name: EvidenceName): string =>
  `${owner.accountId ?? 'anon'}/${owner.siteId}/${owner.checkId}/${name}.json.gz`;

/** Gzipped JSON objects in EVIDENCE_BUCKET. */
export interface EvidenceStore {
  put(path: string, gzipped: Uint8Array): Promise<void>;
  get(path: string): Promise<Uint8Array>;
  remove(paths: readonly string[]): Promise<void>;
}
