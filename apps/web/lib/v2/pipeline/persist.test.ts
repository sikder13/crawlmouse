import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { buildCheck, type BuiltCheck } from '@crawlmouse/engine/v2/pipeline';
import type { BatchResult, CrawlPage, UsageEvent } from '@crawlmouse/types/v2';
import type { SupabaseClient } from '@supabase/supabase-js';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedBuild } from '../../../../../packages/engine/fixtures/v2/build/recorded';
import { applyAllMigrations, freshDb } from '../../../__tests__/helpers/pglite-migrations';
import { personalAccount, signUp } from '../../../__tests__/helpers/v2-check-tables';
import {
  applyStagedPersist,
  STAGED_PERSIST_FUNCTIONS,
} from '../../../__tests__/helpers/staged-persist-fixture';
import {
  CHUNK_BYTES,
  FIX_PIECE_BYTES,
  FIX_PIECE_ROWS,
  LEASE_ROW,
  LEASE_S,
  PAUSES_PER_STEP,
  PAUSE_MS,
  PIECES_PER_STEP,
  PIECE_CUT,
  SLOW_WRITE_MS,
  STAGED_PIECE_ROWS,
  chunked,
  edgePieces,
  jsonbBytes,
  openReplay,
  pageVantage,
  persistBuiltCheck,
  persistCalls,
  persistStep,
  rowPieces,
  supabasePersistDb,
  type Flush,
  type PersistStep,
  type StagedPiece,
  type StepAt,
} from './persist';
import { loadCheck } from './load';
import {
  BIG_SITE_FIXES,
  BIG_SITE_PACKET_BYTES,
  GROWN_SHAPES,
  bigSiteInput,
  grownInput,
  jsonBytes,
  moreFixes,
  payloadBytes,
  text,
} from './test-support/grown-built';
import { largeBuiltInput } from './test-support/large-built';
import {
  pgliteCheckReader,
  pglitePersistDb,
  seedRunningCheck,
  singleCall,
  stageForSingleCall,
} from './test-support/pglite';
import type { PageVantage, PersistDb, PersistInput, RowTarget } from './types';

/**
 * The one writer (D5): persistBuiltCheck parses every row before any call, writes the page rows and
 * link edges in pieces, and saves the rest staged in pieces and flushed, the check finished by the
 * last call (issue #492). The check is the engine's own build of the recorded site
 * (packages/engine/fixtures/v2/build), so the rows are what the pipeline will send. The tests of
 * persist_built_check, the one call that wrote the rest before, are kept: the function stays.
 * Reading a persisted check back and idempotency are round-trip.test.ts; a site's second check,
 * persisted over its first, is recheck.test.ts; an 11 MB result on a real Postgres is
 * scripts/db/persist-large-result.test.ts.
 */

const crawlRows = (batches: readonly unknown[]): CrawlPage[] =>
  (batches as BatchResult[]).flatMap((b) => (b.kind === 'crawl' ? b.pages : []));

let built: BuiltCheck;
let vantage: Map<string, PageVantage>;
let base: PGlite;
beforeAll(async () => {
  const input = recordedBuild();
  built = buildCheck(input);
  vantage = pageVantage(crawlRows(input.batches));
  base = await freshDb();
  await applyAllMigrations(base);
  await applyStagedPersist(base);
}, 120_000);

const inputOf = (b: BuiltCheck = built): PersistInput => ({
  built: b,
  vantage,
  map_path: `anon/${b.check.site_id}/${b.check.id}/map.json.gz`,
  read: [],
});
const site = () => recordedBuild().site;
const checkOf = (b: BuiltCheck = built) => ({ ...recordedBuild().check, id: b.check.id });

/** A PersistDb that records what it was sent, stages answering `staged`, the last call `answer`. */
const LINEAGE = 'f0000000-0000-4000-8000-000000000330';

function recording(
  answer: unknown = { written: true, counts: {} },
  staged: unknown = true,
  target: RowTarget = { running: true, lineageId: LINEAGE, checkMonth: '2026-11-01' },
  /** What `storedRows` answers, in turn; the built check's own counts, running, when left out. */
  storedAnswers: { status: string; page_results: number; link_edges: number }[] = [],
  /** The save lease's row: the second it runs out, shared by the saves of one database. */
  lease = { until: 0 },
) {
  /** What finish_staged_check was sent. */
  const sent: unknown[] = [];
  /** What begin_staged_persist was sent. */
  const begun: unknown[] = [];
  /** Every piece staged, in order. */
  const stages: StagedPiece[] = [];
  const flushes: Flush[] = [];
  /** The check each staged piece and flush named. */
  const ids = new Set<string>();
  /** Every call: `target`, `pages`, `edges`, `count`, `clear`, `stage`, `begin`, `flush`, `finish`. */
  const order: string[] = [];
  const pieces: (readonly Record<string, unknown>[])[] = [];
  const pagePieces: (readonly Record<string, unknown>[])[] = [];
  const identities: unknown[] = [];
  const stage = (checkId: string, piece: StagedPiece) => {
    order.push('stage');
    ids.add(checkId);
    stages.push(piece);
    return staged;
  };
  const flush = (checkId: string, f: Flush) => {
    order.push('flush');
    ids.add(checkId);
    flushes.push(f);
    return { flushed: true };
  };
  const db: PersistDb = {
    stageCheckRows: async (id, collection, chunk, rows) =>
      stage(id, { kind: 'rows', collection, chunk, rows: [...rows] }),
    stageCheckText: async (id, collection, chunk, parts) =>
      stage(id, { kind: 'text', collection, chunk, parts: [...parts] }),
    stageCheckRowSlice: async (id, collection, rowIndex, chunk, parts) =>
      stage(id, { kind: 'slice', collection, rowIndex, chunk, parts: [...parts] }),
    async clearStagedCheck() {
      order.push('clear');
      return 0;
    },
    async beginStagedPersist(payload) {
      order.push('begin');
      begun.push(payload);
      return { ready: true, written: false };
    },
    flushCheckChunk: async (id, collection, chunk) =>
      flush(id, { kind: 'rows', collection, chunk }),
    flushCheckRowSlice: async (id, collection, rowIndex) =>
      flush(id, { kind: 'slice', collection, rowIndex }),
    flushCheckColumn: async (id, column) => flush(id, { kind: 'column', column }),
    async finishStagedCheck(payload) {
      order.push('finish');
      sent.push(payload);
      return answer;
    },
    async takeSaveLease(now, until) {
      if (lease.until >= now) return false;
      lease.until = until;
      return true;
    },
    async moveSaveLease(from, until) {
      if (lease.until !== from) return false;
      lease.until = until;
      return true;
    },
    async replayState() {
      return null;
    },
    async rowTarget(_checkId, _fetching, identity) {
      order.push('target');
      identities.push(identity);
      return target;
    },
    async insertPageResults(rows) {
      order.push('pages');
      pagePieces.push(rows);
    },
    async insertEdges(rows) {
      order.push('edges');
      pieces.push(rows);
    },
    async storedRows() {
      order.push('count');
      return (
        storedAnswers.shift() ?? {
          status: 'running',
          page_results: built.page_results.length,
          link_edges: built.link_edges.length,
        }
      );
    },
  };
  return { db, sent, begun, stages, flushes, ids, order, pieces, pagePieces, identities };
}

/** `parts`, base64 slices of one JSON text, read back. */
const parsed = (parts: readonly string[]): unknown =>
  JSON.parse(Buffer.concat(parts.map((p) => Buffer.from(p, 'base64'))).toString('utf8'));

/** The final payload's fields as the database puts them back together from `stages`. */
function joined(stages: readonly StagedPiece[]): Record<string, unknown> {
  const text: Record<string, string[]> = {};
  const whole: Record<string, unknown[]> = {};
  const sliced: Record<string, Map<number, string[]>> = {};
  for (const s of stages) {
    if (s.kind === 'rows') (whole[s.collection] ??= []).push(...s.rows);
    else if (s.kind === 'text') (text[s.collection] ??= []).push(...s.parts);
    else {
      const rows = (sliced[s.collection] ??= new Map());
      rows.set(s.rowIndex, [...(rows.get(s.rowIndex) ?? []), ...s.parts]);
    }
  }
  const out: Record<string, unknown> = {};
  for (const c of ['access_tests', 'fixes', 'fix_events', 'changes', 'read']) {
    const rows = [...(whole[c] ?? [])];
    for (const [index, parts] of [...(sliced[c] ?? [])].sort(([a], [b]) => a - b))
      rows.splice(index, 0, parsed(parts));
    out[c] = rows;
  }
  const check: Record<string, unknown> = {};
  for (const [name, parts] of Object.entries(text)) {
    if (name.startsWith('check.')) check[name.slice('check.'.length)] = parsed(parts);
    else if (name === 'check') Object.assign(check, parsed(parts));
    else out[name] = parsed(parts);
  }
  return { ...out, check };
}

/** The bytes of a staged piece as stage_check_rows and the two slice functions bound it. */
const pieceBytes = (p: StagedPiece): number =>
  p.kind === 'rows' ? jsonbBytes(p.rows) : Math.max(...p.parts.map((s) => s.length));

describe('persistBuiltCheck: what it sends', () => {
  it('every row the builder made: the pages, each with its crawl row’s vantage, and edges in pieces, the rest staged, begun, flushed and finished', async () => {
    const { db, sent, begun, stages, flushes, ids, order, pieces, pagePieces, identities } =
      recording({
        written: true,
        counts: { page_results: 0, link_edges: 0 },
      });
    const outcome = await persistBuiltCheck(db, inputOf());
    // The page and edge counts are the rows written before the call, which moved none (F-330).
    expect(outcome).toEqual({
      written: true,
      counts: { page_results: built.page_results.length, link_edges: built.link_edges.length },
      verified: [],
    });
    // The rows are asked for with the built check's identity, as persist_built_check holds it.
    expect(identities).toEqual([
      {
        site_id: built.check.site_id,
        trigger: built.check.trigger,
        grade_version: built.check.grade_version,
        queued_at: built.check.queued_at,
        started_at: built.check.started_at,
      },
    ]);
    expect([...ids]).toEqual([built.check.id]);
    // F-330: no page row or edge is staged; every one is written, in order, with the check's month
    // and its fetching lineage, each page with its crawl row's vantage, before anything is staged.
    expect(
      stages.filter((s) => s.collection === 'page_results' || s.collection === 'link_edges'),
    ).toEqual([]);
    expect(pagePieces.flat()).toEqual(
      built.page_results.map((page) => ({
        ...page,
        ...vantage.get(page.url),
        check_month: '2026-11-01',
        lineage_id: LINEAGE,
      })),
    );
    expect(pieces.flat()).toEqual(
      built.link_edges.map((e) => ({ ...e, check_month: '2026-11-01', lineage_id: LINEAGE })),
    );
    expect(order).toEqual([
      'target',
      ...pagePieces.map(() => 'pages'),
      ...pieces.map(() => 'edges'),
      'count',
      'clear',
      ...stages.map(() => 'stage'),
      'begin',
      ...flushes.map(() => 'flush'),
      'finish',
    ]);
    const of = (collection: string) => stages.filter((s) => s.collection === collection);
    const chunks = (collection: string) => of(collection).length;
    // Each field's pieces are numbered from 0, in the order they are staged.
    for (const collection of new Set(stages.map((s) => s.collection)))
      expect(of(collection).map((s) => s.chunk)).toEqual([...Array(chunks(collection)).keys()]);
    // The finishing call names the check, and begin_staged_persist how many pieces were staged.
    expect(sent).toEqual([{ check_id: built.check.id }]);
    const { pieces: stated, ...rest } = begun[0] as Record<string, Record<string, unknown>>;
    expect(rest).toEqual({ check_id: built.check.id, row_slices: {} });
    for (const [collection, { chunks: n }] of Object.entries(stated!) as [
      string,
      { chunks: number },
    ][])
      expect(n, collection).toBe(chunks(collection));
    // Its access tests' numbers it reads from the staged `staged` field.
    expect(Object.keys(stated!).sort()).toEqual(
      [...new Set(stages.map((s) => s.collection))].filter((c) => c !== 'access_tests').sort(),
    );
    const { access_tests, ...p } = joined(stages);
    expect(access_tests).toEqual(built.access_tests);
    expect(p.check).toEqual(built.check);
    expect(p.staged).toEqual({
      page_results: { chunks: 0, rows: 0 },
      link_edges: { chunks: 0, rows: 0 },
      access_tests: { chunks: chunks('access_tests'), rows: built.access_tests.length },
    });
    // The recorded access tests are more than one chunk's worth.
    expect(chunks('access_tests')).toBeGreaterThan(1);
    expect(p.fixes).toEqual(built.fixes);
    expect(p.fix_events).toEqual(built.fix_events);
    expect(p.changes).toEqual(built.changes);
    expect(p.lineages).toEqual(built.lineages);
    expect(p.usage_event).toBeNull();
    expect(p.diff_inputs).toEqual(built.diff_inputs);
    expect(p.map_path).toBe(inputOf().map_path);
    expect(p.read).toEqual([]);
    expect(Object.keys(p).sort()).toEqual([
      'changes',
      'check',
      'diff_inputs',
      'fix_events',
      'fixes',
      'lineages',
      'map_path',
      'read',
      'staged',
      'usage_event',
    ]);
  });

  it('stops staging once a stage answers that the check is written, and still asks the last call', async () => {
    const { db, sent, stages } = recording({ written: false, counts: {} }, false);
    expect(await persistBuiltCheck(db, inputOf())).toEqual({
      written: false,
      counts: {},
      verified: [],
    });
    expect(stages).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it('writes no row of a check that is not running, and still asks the last call', async () => {
    const { db, sent, order } = recording({ written: false, counts: {} }, false, {
      running: false,
      status: 'finished',
    });
    await persistBuiltCheck(db, inputOf());
    expect(order.filter((o) => o === 'pages' || o === 'edges')).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it('refuses a built check stored with no `read` (one built before the watermark), before any call', async () => {
    // Taking a missing read as empty would let that check overwrite a mark its build never saw.
    const { db, sent, stages } = recording();
    const { read: _read, ...stale } = inputOf();
    void _read;
    await expect(persistBuiltCheck(db, stale as PersistInput)).rejects.toThrow();
    expect(sent).toEqual([]);
    expect(stages).toEqual([]);
  });

  // Inbox 084: a check built before coverage.stopped was kept, and persisted after the deploy.
  it('persists a check built before coverage.stopped, with stopped: null', async () => {
    const { db, stages } = recording();
    const older = structuredClone(built);
    const { stopped: _stopped, ...coverage } = older.check.coverage!;
    void _stopped;
    (older.check as { coverage: unknown }).coverage = coverage;
    await persistBuiltCheck(db, inputOf(older));
    expect((joined(stages).check as BuiltCheck['check']).coverage!.stopped).toBeNull();
  });

  it('refuses a page with no vantage, before any call', async () => {
    const { db, sent, stages } = recording();
    const partial = new Map(vantage);
    partial.delete(built.page_results[7]!.url);
    await expect(persistBuiltCheck(db, { ...inputOf(), vantage: partial })).rejects.toThrow(
      /no vantage/,
    );
    expect(sent).toEqual([]);
    expect(stages).toEqual([]);
  });

  // The access rows' CC-12d rules are the writer's (RULES_AT_WRITE): this is where they hold.
  const crawlerId = () => built.access_tests.find((t) => t.identity_role === 'crawler')!.id;
  it.each([
    [
      'an access row naming no crawler on a crawler row (access_identity_ua)',
      (b: BuiltCheck) => ({
        ...b,
        access_tests: b.access_tests.map((t) => (t.id === crawlerId() ? { ...t, ua: null } : t)),
      }),
    ],
    [
      'an access row from Fly with no region (fly_region)',
      (b: BuiltCheck) => ({
        ...b,
        access_tests: b.access_tests.map((t) =>
          t.id === crawlerId()
            ? { ...t, fly_region: null, source_ip_class: 'fly_egress' as const }
            : t,
        ),
      }),
    ],
    [
      'a page with a field the contract does not have',
      (b: BuiltCheck) => ({
        ...b,
        page_results: b.page_results.map((p, i) => (i === 0 ? { ...p, extra: 1 } : p)),
      }),
    ],
    [
      'a change the contract refuses (change_severity)',
      (b: BuiltCheck) => ({
        ...b,
        changes: b.changes.map((c, i) => (i === 0 ? { ...c, severity: null } : c)),
      }),
    ],
    [
      'diff inputs naming a detector the contract does not know',
      (b: BuiltCheck) => ({ ...b, diff_inputs: { ...b.diff_inputs, detectors: ['nope'] } }),
    ],
  ])('refuses %s, before any call', async (_label, edit) => {
    const { db, sent, stages } = recording();
    await expect(
      persistBuiltCheck(db, inputOf(edit(structuredClone(built)) as BuiltCheck)),
    ).rejects.toThrow();
    expect(sent).toEqual([]);
    expect(stages).toEqual([]);
  });

  it('refuses a vantage the contract refuses', async () => {
    const { db, sent, stages } = recording();
    const bad = new Map(vantage);
    const url = built.page_results[0]!.url;
    bad.set(url, { ...vantage.get(url)!, source_ip_class: 'elsewhere' as never });
    await expect(persistBuiltCheck(db, { ...inputOf(), vantage: bad })).rejects.toThrow();
    expect(sent).toEqual([]);
    expect(stages).toEqual([]);
  });

  it.each([
    [null],
    [{ written: 'yes', counts: {} }],
    [{ written: true }],
    [{ written: true, counts: { x: -1 } }],
  ])('refuses an answer that is not {written, counts}: %j', async (answer) => {
    await expect(persistBuiltCheck(recording(answer).db, inputOf())).rejects.toThrow();
  });

  it('refuses a stage answer that is not a boolean', async () => {
    await expect(
      persistBuiltCheck(recording(undefined, { staged: 1 }).db, inputOf()),
    ).rejects.toThrow();
  });

  it.each([
    ['beginStagedPersist', { written: false }],
    ['beginStagedPersist', { ready: false, refused: 'other' }],
    ['flushCheckChunk', null],
    ['flushCheckColumn', { written: 3 }],
  ] as const)('refuses an answer of %s it does not know: %j', async (method, answer) => {
    const { db, sent } = recording();
    const odd = { ...db, [method]: async () => answer };
    await expect(persistBuiltCheck(odd, inputOf())).rejects.toThrow();
    expect(sent).toEqual([]);
  });

  it.each([
    ['begin_staged_persist', { beginStagedPersist: { ready: false, written: false } }, 0],
    ['the first flush', { flushCheckChunk: { flushed: false, already_finished: true } }, 1],
  ])(
    'stops at %s when it answers that the check is written, and still asks the last call',
    async (_label, answers, flushed) => {
      const { db, sent, order } = recording({ written: false, counts: {} });
      const calls: string[] = [];
      const over = Object.fromEntries(
        Object.entries(answers).map(([method, answer]) => [
          method,
          async () => {
            calls.push(method);
            return answer;
          },
        ]),
      );
      expect((await persistBuiltCheck({ ...db, ...over }, inputOf())).written).toBe(false);
      expect(calls).toHaveLength(1);
      expect(order.filter((o) => o === 'flush').length + (flushed ? calls.length : 0)).toBe(
        flushed,
      );
      expect(sent).toHaveLength(1);
    },
  );
});

// Issue #492: a big site's final payload, in pieces.
describe('the staged save: the pieces', () => {
  /** The fields of the final payload the contract lets grow, each grown past one piece. */
  function grownEverywhere(): PersistInput {
    const MORE = 1.2 * CHUNK_BYTES;
    const fixes = [...built.fixes, ...moreFixes(built.fixes, 300, 4_096)];
    const at = built.check.finished_at!;
    const template = built.changes[0]!;
    const many = <T>(row: (i: number) => T) =>
      Array.from({ length: Math.ceil(MORE / jsonBytes(row(0))) }, (_, i) => row(i));
    const check = built.check;
    const key = (i: number) => `/${text(200, `key ${i}`).replaceAll('\n', '-')}`;
    const input = grownInput(grownInput(inputOf(), 'diff_inputs', MORE), 'crawlers', MORE);
    return {
      ...input,
      map_path: `anon/${text(MORE, 'map').replaceAll('\n', '-')}`,
      read: many(() => ({ fix_id: randomUUID(), last_event_id: randomUUID() })),
      built: {
        ...input.built,
        fixes,
        fix_events: many(() => ({
          id: randomUUID(),
          fix_id: fixes[0]!.id,
          at,
          kind: 'reopened' as const,
          check_id: check.id,
        })),
        changes: many(() => ({ ...template, id: randomUUID() })),
        check: {
          ...input.built.check,
          coverage: {
            ...check.coverage!,
            templates: many((i) => ({ template_key: key(i), label: 'x', pages: 1 })),
          },
          without_js: {
            ...check.without_js!,
            readable: {
              measured_pages: 1,
              graded_pages: 1,
              groups_measured: 1,
              groups_total: 1,
              covered_pages: 1,
              below_floor: { coverage: false, renders: false, large_group: true },
              large_groups: many((i) => ({ key: key(i), pages: 1, measured: 0 })),
            },
          },
          content: {
            ...check.content!,
            checks: check.content!.checks.map((c, n) =>
              n === 0
                ? {
                    ...c,
                    by_template: many((i) => ({ template_key: key(i), passing: 1, total: 1 })),
                  }
                : c,
            ),
          },
          signals: many((i) => ({ ...check.signals[0]!, evidence: text(300, `signal ${i}`) })),
          stack: {
            frontend: null,
            backend: null,
            edge: { vendor: text(MORE, 'vendor'), detected_from: 'x' },
          },
          competitors: many((i) => ({
            host: `site-${i}.test`,
            crawlers_with_access: 0,
            crawlers_tested: 0,
            text_share: null,
            product_schema: null,
            technical_seo: null,
            ai_readability: null,
            signals_present: null,
          })),
        },
      },
    };
  }

  it('every final payload field is written in bounded pieces', async () => {
    const input = grownEverywhere();
    const { payload, checkId } = persistCalls(input);
    const { db, stages, begun, flushes, sent } = recording();
    await persistBuiltCheck(db, input);
    // Every field arrives whole: the check with each of its columns, and each other field.
    const { access_tests, ...fields } = joined(stages);
    expect(Object.keys(fields).sort()).toEqual(Object.keys(payload).sort());
    for (const [name, value] of Object.entries(payload)) expect(fields[name], name).toEqual(value);
    expect(access_tests).toEqual(built.access_tests);
    // No piece is over the bound, nor any other request the save makes.
    expect(Math.max(...stages.map(pieceBytes))).toBeLessThanOrEqual(CHUNK_BYTES);
    for (const request of [begun[0], ...flushes, sent[0]])
      expect(jsonBytes(request)).toBeLessThan(64 * 1024);
    // Each field the contract bounds no length of takes several.
    const count = (name: string) => stages.filter((s) => s.collection === name).length;
    const several = [
      ...['fixes', 'fix_events', 'changes', 'read', 'access_tests', 'diff_inputs', 'map_path'],
      ...['coverage', 'without_js', 'content', 'signals', 'crawlers', 'stack', 'competitors'].map(
        (c) => `check.${c}`,
      ),
    ];
    for (const name of several) expect(count(name), name).toBeGreaterThan(1);
    // The others are one small piece each.
    const one = ['check', 'check.technical_seo', 'check.ai_readability', 'check.structure'].concat([
      'lineages',
      'usage_event',
      'staged',
    ]);
    for (const name of one) expect(count(name), name).toBe(1);
    expect(new Set(stages.map((s) => s.collection))).toEqual(new Set([...several, ...one]));
    // The fixes are flushed before any event or change, which name them.
    const flushed = flushes.map((f) => (f.kind === 'column' ? f.column : f.collection));
    expect(flushed.lastIndexOf('fixes')).toBeLessThan(flushed.indexOf('fix_events'));
    expect(flushed.lastIndexOf('fixes')).toBeLessThan(flushed.indexOf('changes'));
    expect(sent).toEqual([{ check_id: checkId }]);
  });

  it('a single value larger than the bound is cut into slices', async () => {
    const input = grownInput(inputOf(), 'one_fix', 2.5 * CHUNK_BYTES);
    const at = input.built.fixes.findIndex((f) => jsonBytes(f) > CHUNK_BYTES);
    expect(at, 'anti-vacuity: one fix is over the bound').toBeGreaterThanOrEqual(0);
    const { db, stages, flushes, begun } = recording();
    await persistBuiltCheck(db, input);
    const slices = stages.filter((s) => s.kind === 'slice');
    expect(slices.map((s) => [s.collection, s.rowIndex, s.chunk])).toEqual(
      slices.map((_, chunk) => ['fixes', at, chunk]),
    );
    expect(slices.length).toBeGreaterThan(2);
    expect(Math.max(...stages.map(pieceBytes))).toBeLessThanOrEqual(CHUNK_BYTES);
    // The other fixes are whole rows; the sliced one goes back to its place among them.
    expect(joined(stages).fixes).toEqual(input.built.fixes);
    expect(flushes).toContainEqual({ kind: 'slice', collection: 'fixes', rowIndex: at });
    expect(begun[0]).toMatchObject({
      pieces: { fixes: { rows: input.built.fixes.length - 1 } },
      row_slices: {
        fixes: [{ row_index: at, chunks: slices.length, bytes: jsonBytes(input.built.fixes[at]) }],
      },
    });
    // And one value of a field: diff_inputs' robots.txt text.
    const long = recording();
    await persistBuiltCheck(long.db, grownInput(inputOf(), 'diff_inputs', 2.5 * CHUNK_BYTES));
    const parts = long.stages.filter((s) => s.collection === 'diff_inputs');
    expect(parts.length).toBeGreaterThan(2);
    expect(Math.max(...parts.map(pieceBytes))).toBeLessThanOrEqual(CHUNK_BYTES);
  });

  it.each(GROWN_SHAPES)(
    'the finishing call stays small for an 11 MB result (in %s)',
    async (shape) => {
      const input = grownInput(inputOf(), shape, 11 * 1024 * 1024);
      expect(payloadBytes(input), 'anti-vacuity').toBeGreaterThan(11 * 1024 * 1024);
      const { db, sent, begun, stages } = recording();
      await persistBuiltCheck(db, input);
      // finish_staged_check takes the check's id; the counts go to begin_staged_persist.
      expect(sent).toEqual([{ check_id: built.check.id }]);
      expect(jsonBytes(begun[0])).toBeLessThan(8 * 1024);
      expect(Math.max(...stages.map(pieceBytes))).toBeLessThanOrEqual(CHUNK_BYTES);
    },
  );

  it('a piece is whole rows up to the bound of the database’s own text of them, and no further', () => {
    // Rows whose jsonb text is longer than their JSON: a space after each comma and colon.
    const input = inputOf({
      ...built,
      fix_events: Array.from({ length: 9_000 }, () => ({
        id: randomUUID(),
        fix_id: built.fixes[0]!.id,
        at: built.check.finished_at!,
        kind: 'reopened' as const,
        check_id: built.check.id,
      })),
    });
    const events = persistCalls(input).staged.pieces.filter((p) => p.collection === 'fix_events');
    expect(events.length).toBeGreaterThan(2);
    for (const p of events) expect(pieceBytes(p)).toBeLessThanOrEqual(CHUNK_BYTES);
    expect(
      Math.max(...events.map((p) => (p.kind === 'rows' ? p.rows.length : 0))),
    ).toBeLessThanOrEqual(STAGED_PIECE_ROWS);
    // The fixes' tighter cut is theirs alone (issue #568).
    expect(Math.max(...events.map(pieceBytes))).toBeGreaterThan(FIX_PIECE_BYTES);
  });
});

// Issue #568: a site's 3,111 fixes, 23 MB of packets, timed out in 1 MB pieces.
describe('the staged save: the fixes’ own cut', () => {
  const fixPieces = (stages: readonly StagedPiece[]) =>
    stages.filter((s) => s.collection === 'fixes');
  const rowCount = (p: StagedPiece) => (p.kind === 'rows' ? p.rows.length : 0);

  it('a big site’s fixes are saved in pieces under the fixes’ bound, each flushed on its own', async () => {
    const input = bigSiteInput(inputOf());
    const { fixes } = input.built;
    expect(fixes).toHaveLength(BIG_SITE_FIXES);
    const packets = fixes.reduce((sum, f) => sum + jsonBytes(f.packet), 0);
    expect(packets, 'the packets are as large as that site’s').toBeGreaterThanOrEqual(
      BIG_SITE_PACKET_BYTES,
    );
    expect(packets).toBeLessThan(1.1 * BIG_SITE_PACKET_BYTES);
    const { db, stages, flushes, begun } = recording();
    await persistBuiltCheck(db, input);
    const pieces = fixPieces(stages);
    expect(pieces.every((p) => p.kind === 'rows')).toBe(true);
    expect(Math.max(...pieces.map(pieceBytes))).toBeLessThanOrEqual(FIX_PIECE_BYTES);
    expect(Math.max(...pieces.map(rowCount))).toBeLessThanOrEqual(FIX_PIECE_ROWS);
    // Every fix arrives, in order, and each piece is one flush.
    expect(joined(stages).fixes).toEqual(fixes);
    expect(flushes.filter((f) => f.kind !== 'column' && f.collection === 'fixes')).toEqual(
      pieces.map((_, chunk) => ({ kind: 'rows', collection: 'fixes', chunk })),
    );
    expect(begun[0]).toMatchObject({
      pieces: { fixes: { chunks: pieces.length, rows: BIG_SITE_FIXES } },
    });
  });

  it('fixes with no packet are cut by the row count', () => {
    const light = moreFixes(built.fixes, 1_000, 1).map((f) => ({ ...f, packet: null }));
    const pieces = fixPieces(persistCalls(inputOf({ ...built, fixes: light })).staged.pieces);
    expect(pieces.map(rowCount)).toEqual(Array(1_000 / FIX_PIECE_ROWS).fill(FIX_PIECE_ROWS));
  });

  it('a fix over the fixes’ bound and under the request bound is a whole row, alone in its piece', () => {
    const input = grownInput(inputOf(), 'one_fix', 2 * FIX_PIECE_BYTES);
    const at = input.built.fixes.findIndex((f) => jsonBytes(f) > FIX_PIECE_BYTES);
    expect(at, 'anti-vacuity: one fix is over the bound').toBeGreaterThanOrEqual(0);
    const pieces = fixPieces(persistCalls(input).staged.pieces);
    expect(pieces.every((p) => p.kind === 'rows')).toBe(true);
    expect(pieces.flatMap((p) => (p.kind === 'rows' ? p.rows : []))).toEqual(input.built.fixes);
    expect(pieces.filter((p) => pieceBytes(p) > FIX_PIECE_BYTES)).toEqual([
      expect.objectContaining({ rows: [input.built.fixes[at]] }),
    ]);
  });

  /**
   * A 1 MB piece ran past 8 s in production. This is that rate scaled by bytes, not a measurement of
   * a piece this size: scripts/db/persist-large-result.test.ts times those on a Postgres.
   */
  it('a piece of fixes is at most an eighth of the piece that timed out, by bytes', () => {
    expect((FIX_PIECE_BYTES / CHUNK_BYTES) * 8_000).toBeLessThanOrEqual(1_000);
  });

  it('page rows and link edges have their own cut', () => {
    expect(PIECE_CUT).toEqual({ rows: 500, bytes: 1024 * 1024, perStep: 50 });
  });
});

// Issue #574: link rows in smaller statements, one big save at a time, and a pause after a slow write.
describe('a big save', () => {
  const T0 = Date.UTC(2026, 11, 26);
  /** A clock that moves only when a write or a sleep moves it. */
  const fakeClock = () => {
    const slept: number[] = [];
    const clock = {
      t: T0,
      slept,
      now: () => clock.t,
      sleep: async (ms: number) => {
        slept.push(ms);
        clock.t += ms;
      },
    };
    return clock;
  };
  /** Big by its fixes' pieces; its rows are the recorded check's, so `recording` counts them stored. */
  const big = () => bigSiteInput(inputOf());
  const at = (step: PersistStep, perStep = 1): StepAt => {
    if (step.next === null) throw new Error('the save has finished');
    return { from: step.next, restarted: step.restarted, lease: step.lease, perStep };
  };
  const save = (db: PersistDb, input: PersistInput, from: StepAt, clock = fakeClock()) =>
    persistStep(db, input, from, undefined, undefined, clock);

  it('writes link edges in statements of at most 500 rows, those of an earlier release’s stored cut too', async () => {
    const input = largeBuiltInput(500, 5_000);
    const stored = { status: 'running', page_results: 500, link_edges: 5_000 };
    const old = { rows: 2_000, bytes: 1024 * 1024, perStep: 50 };
    for (const cut of [undefined, old]) {
      const { db, pieces, pagePieces } = recording(undefined, true, undefined, [stored]);
      await persistBuiltCheck(db, { ...input, cut });
      expect(Math.max(...pieces.map((rows) => rows.length))).toBe(500);
      expect(pieces.flat().map((e) => [e.from_url, e.to_url])).toEqual(
        input.built.link_edges.map((e) => [e.from_url, e.to_url]),
      );
      expect(pagePieces.flat()).toHaveLength(500);
    }
    // The stored cut still says where a step starts: its pieces are not renumbered.
    const edges = persistCalls({ ...input, cut: old }).pieces.filter(
      (p) => p.table === 'link_edges',
    );
    expect(edges.slice(0, 2).map((p) => p.rows.length)).toEqual([2_000, 2_000]);
  });

  it('a second big save waits, writing nothing, while one is writing, and saves once it has finished', async () => {
    const lease = { until: 0 };
    const clock = fakeClock();
    const first = recording(undefined, true, undefined, [], lease);
    const second = recording(undefined, true, undefined, [], lease);
    let step = await save(first.db, big(), { from: 0, perStep: 1 }, clock);
    expect(step).toMatchObject({ next: 1, restarted: false, lease: lease.until });
    expect(first.order).not.toEqual([]);
    // Between the first save's steps, and after each of them, the second is told to wait.
    while (step.next !== null) {
      expect(await save(second.db, big(), { from: 0 }, clock)).toEqual({
        next: 0,
        restarted: false,
        waiting: true,
      });
      step = await save(first.db, big(), at(step), clock);
      expect(step).not.toHaveProperty('waiting');
    }
    expect(second.order).toEqual([]);
    expect(first.sent).toHaveLength(1);
    expect(lease.until).toBe(0);
    expect((await save(second.db, big(), { from: 0 }, clock)).next).toBeNull();
    expect(second.sent).toHaveLength(1);
  });

  it('a second big save waits while the first is inside a write', async () => {
    const lease = { until: 0 };
    const clock = fakeClock();
    const first = recording(undefined, true, undefined, [], lease);
    const second = recording(undefined, true, undefined, [], lease);
    let during: PersistStep | null = null;
    const insertEdges = async (rows: readonly Record<string, unknown>[]) => {
      during ??= await save(second.db, big(), { from: 0 }, clock);
      return first.db.insertEdges(rows);
    };
    await save({ ...first.db, insertEdges }, big(), { from: 0 }, clock);
    expect(during).toMatchObject({ waiting: true });
    expect(second.order).toEqual([]);
  });

  it('a small save does not wait, and takes no lease', async () => {
    const lease = { until: T0 / 1000 + LEASE_S };
    const { db, sent } = recording(undefined, true, undefined, [], lease);
    expect((await save(db, inputOf(), { from: 0 })).next).toBeNull();
    expect(sent).toHaveLength(1);
    expect(lease.until).toBe(T0 / 1000 + LEASE_S);
  });

  it('a check with many link edges and few fixes is a big save too', async () => {
    const lease = { until: T0 / 1000 + LEASE_S };
    const { db, order } = recording(undefined, true, undefined, [], lease);
    const input = largeBuiltInput(2_000, 37_540);
    expect(await save(db, input, { from: 0 })).toMatchObject({ waiting: true });
    expect(order).toEqual([]);
  });

  it('a save that died is waited out for LEASE_S and no longer', async () => {
    const lease = { until: T0 / 1000 + LEASE_S };
    const { db } = recording(undefined, true, undefined, [], lease);
    const clock = fakeClock();
    clock.t += LEASE_S * 1000;
    expect(await save(db, big(), { from: 0 }, clock)).toMatchObject({ waiting: true });
    clock.t += 1000;
    expect((await save(db, big(), { from: 0 }, clock)).next).toBeNull();
  });

  it('renews its lease as it writes, and stops before a write once it has lost it', async () => {
    const lease = { until: 0 };
    const { db, stages } = recording(undefined, true, undefined, [], lease);
    const clock = fakeClock();
    const slow = async (...a: Parameters<PersistDb['stageCheckRows']>) => {
      clock.t += 1_500;
      expect(lease.until, 'held at every write').toBeGreaterThan(clock.t / 1000);
      return db.stageCheckRows(...a);
    };
    await save({ ...db, stageCheckRows: slow }, big(), { from: 0 }, clock);
    expect(clock.t - T0, 'anti-vacuity: longer than one lease').toBeGreaterThan(LEASE_S * 1000);

    const taken = recording(undefined, true, undefined, [], lease);
    stages.length = 0;
    const stolen = async (...a: Parameters<PersistDb['stageCheckRows']>) => {
      clock.t += LEASE_S * 1000 + 1000;
      lease.until = 1;
      return taken.db.stageCheckRows(...a);
    };
    await expect(
      save({ ...taken.db, stageCheckRows: stolen }, big(), { from: 0 }, clock),
    ).rejects.toThrow(/save lease ran out/);
    expect(taken.stages).toHaveLength(1);
    expect(taken.sent).toEqual([]);
    expect(lease.until, 'the lease another holds is not given back').toBe(1);
  });

  it('a save that throws gives its lease back, so its retry does not wait on it', async () => {
    const lease = { until: 0 };
    const { db, sent } = recording(undefined, true, undefined, [], lease);
    const beginStagedPersist = async () => {
      throw new Error('canceling statement due to statement timeout');
    };
    await expect(save({ ...db, beginStagedPersist }, big(), { from: 0 })).rejects.toThrow(
      /statement timeout/,
    );
    expect(lease.until).toBe(0);
    expect((await save(db, big(), { from: 0 })).next).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it('a replay of a big save is refused save_busy, with nothing staged, while another is writing', async () => {
    const lease = { until: T0 / 1000 + LEASE_S };
    const { db, order } = recording(undefined, true, undefined, [], lease);
    const clock = fakeClock();
    expect(await openReplay(db, big(), clock)).toEqual({ opened: false, refused: 'save_busy' });
    expect(order).toEqual([]);
    lease.until = 0;
    expect(await openReplay(db, big(), clock)).toEqual({ opened: true });
    expect(lease.until).toBe(0);
  });

  it('persistBuiltCheck, which has no step to wait in, throws while another is writing', async () => {
    const lease = { until: Math.floor(Date.now() / 1000) + LEASE_S };
    const { db, order } = recording(undefined, true, undefined, [], lease);
    await expect(persistBuiltCheck(db, big())).rejects.toThrow(/another big save is writing/);
    expect(order).toEqual([]);
  });

  it.each([
    [SLOW_WRITE_MS, 0],
    [SLOW_WRITE_MS + 1, 1],
  ])('a write of %i ms is followed by %i pause(s)', async (took, pauses) => {
    const { db } = recording();
    const clock = fakeClock();
    let writes = 0;
    const insertEdges = async (rows: readonly Record<string, unknown>[]) => {
      writes += 1;
      clock.t += took;
      return db.insertEdges(rows);
    };
    await save({ ...db, insertEdges }, inputOf(), { from: 0 }, clock);
    expect(writes).toBeGreaterThan(0);
    expect(clock.slept).toEqual(Array(pauses * writes).fill(PAUSE_MS));
  });

  it('a step pauses at most PAUSES_PER_STEP times, after its staged writes too', async () => {
    const { db, stages } = recording();
    const clock = fakeClock();
    const stageCheckRows = async (...a: Parameters<PersistDb['stageCheckRows']>) => {
      clock.t += SLOW_WRITE_MS + 1;
      return db.stageCheckRows(...a);
    };
    await save({ ...db, stageCheckRows }, big(), { from: 0 }, clock);
    expect(stages.length).toBeGreaterThan(PAUSES_PER_STEP);
    expect(clock.slept).toEqual(Array(PAUSES_PER_STEP).fill(PAUSE_MS));
  });
});

// F-330: a persist step writes at most PIECES_PER_STEP pieces; the check's rows may take several.
describe('persistStep: the rows across steps', () => {
  const tableOf = (o: string) => (o === 'pages' ? 'page_results' : 'link_edges');

  it('writes at most `perStep` pieces a step, from where the last stopped, and finishes only on the last', async () => {
    const calls = persistCalls(inputOf());
    expect(
      calls.pieces.length,
      'anti-vacuity: the recorded check is several pieces',
    ).toBeGreaterThan(1);
    const { db, sent, order, pieces, pagePieces } = recording({ written: true, counts: {} });
    const seen: string[][] = [];
    let from: number | null = 0;
    while (from !== null) {
      const before = order.length;
      const step = await persistStep(db, inputOf(), { from: from, perStep: 1 });
      seen.push(order.slice(before));
      if (step.next === null) {
        expect(step.outcome.written).toBe(true);
        from = null;
      } else {
        expect(step.next).toBe(from + 1);
        from = step.next;
      }
    }
    // One piece a step, each in order and once; the staging and the finishing call on the last.
    expect(seen).toHaveLength(calls.pieces.length);
    seen.forEach((calls_, i) => {
      const rowCalls = calls_.filter((o) => o === 'pages' || o === 'edges');
      expect(rowCalls.map(tableOf)).toEqual([calls.pieces[i]!.table]);
      expect(calls_.includes('finish')).toBe(i === seen.length - 1);
      expect(calls_.includes('stage')).toBe(i === seen.length - 1);
    });
    expect(sent).toHaveLength(1);
    expect(pagePieces.flat()).toHaveLength(built.page_results.length);
    expect(pieces.flat()).toHaveLength(built.link_edges.length);
  });

  it('a retried step sends its own pieces again and no other', async () => {
    const calls = persistCalls(inputOf());
    const last = calls.pieces.length - 1;
    const { db, pieces, pagePieces, sent } = recording();
    await persistStep(db, inputOf(), { from: last - 1, perStep: 1 });
    await persistStep(db, inputOf(), { from: last - 1, perStep: 1 });
    const sentRows = [...pagePieces, ...pieces];
    expect(sentRows).toHaveLength(2);
    for (const rows of sentRows) expect(rows).toHaveLength(calls.pieces[last - 1]!.rows.length);
    expect(sent).toEqual([]);
  });

  it.each([
    [-1, 1],
    [0.5, 1],
    [0, 0],
    [0, 1.5],
  ])('refuses from %d and perStep %d before any call', async (from, perStep) => {
    const { db, order } = recording();
    await expect(persistStep(db, inputOf(), { from: from, perStep: perStep })).rejects.toThrow(
      /not a step/,
    );
    expect(order).toEqual([]);
  });

  it('a step from past the last piece writes no row and finishes the check', async () => {
    const calls = persistCalls(inputOf());
    const { db, order } = recording();
    const step = await persistStep(db, inputOf(), { from: calls.pieces.length });
    expect(step.next).toBeNull();
    expect(order.filter((o) => o !== 'stage' && o !== 'flush')).toEqual([
      'count',
      'clear',
      'begin',
      'finish',
    ]);
  });

  // QA B3 on #219: the finishing call is made only when the stored rows are the built check's.
  const short = () => ({
    status: 'running',
    page_results: built.page_results.length - 1,
    link_edges: built.link_edges.length,
  });

  it('a last step whose stored rows fall short starts again from piece 0, and asks no last call', async () => {
    const n = persistCalls(inputOf()).pieces.length;
    const { db, sent, stages } = recording(undefined, true, undefined, [short()]);
    expect(await persistStep(db, inputOf(), { from: n - 1, perStep: 1 })).toEqual({
      next: 0,
      restarted: true,
    });
    expect(sent).toEqual([]);
    expect(stages).toEqual([]);
  });

  it('a shortfall after the restart fails the persist, naming both counts', async () => {
    const n = persistCalls(inputOf()).pieces.length;
    const { db, sent } = recording(undefined, true, undefined, [short()]);
    await expect(
      persistStep(db, inputOf(), { from: n - 1, perStep: 1, restarted: true }),
    ).rejects.toThrow(
      new RegExp(
        `stores ${built.page_results.length - 1} of ${built.page_results.length} page_results and ` +
          `${built.link_edges.length} of ${built.link_edges.length} link_edges after a restart`,
      ),
    );
    expect(sent).toEqual([]);
  });

  // QA's re-gate on #219: a shortfall in the edges alone, every page row stored.
  const edgesShort = () => ({
    status: 'running',
    page_results: built.page_results.length,
    link_edges: built.link_edges.length - 1,
  });

  it('a shortfall in the edges alone starts again from piece 0, then fails naming both counts', async () => {
    const n = persistCalls(inputOf()).pieces.length;
    const first = recording(undefined, true, undefined, [edgesShort()]);
    expect(await persistStep(first.db, inputOf(), { from: n - 1, perStep: 1 })).toEqual({
      next: 0,
      restarted: true,
    });
    expect(first.sent).toEqual([]);
    const second = recording(undefined, true, undefined, [edgesShort()]);
    await expect(
      persistStep(second.db, inputOf(), { from: n - 1, perStep: 1, restarted: true }),
    ).rejects.toThrow(
      new RegExp(
        `stores ${built.page_results.length} of ${built.page_results.length} page_results and ` +
          `${built.link_edges.length - 1} of ${built.link_edges.length} link_edges after a restart`,
      ),
    );
    expect(second.sent).toEqual([]);
  });

  it('a step after the restart carries `restarted` on', async () => {
    const { db } = recording();
    expect(await persistStep(db, inputOf(), { from: 0, perStep: 1, restarted: true })).toEqual({
      next: 1,
      restarted: true,
    });
  });

  it('persistBuiltCheck writes every piece again after a shortfall, then finishes once the counts agree', async () => {
    const { db, sent, pagePieces, pieces } = recording(
      { written: true, counts: {} },
      true,
      undefined,
      [short()],
    );
    expect((await persistBuiltCheck(db, inputOf())).written).toBe(true);
    expect(pagePieces.flat()).toHaveLength(2 * built.page_results.length);
    expect(pieces.flat()).toHaveLength(2 * built.link_edges.length);
    expect(sent).toHaveLength(1);
  });

  it('persistBuiltCheck fails on a second shortfall, and asks no last call', async () => {
    const { db, sent } = recording(undefined, true, undefined, [short(), short()]);
    await expect(persistBuiltCheck(db, inputOf())).rejects.toThrow(/after a restart from piece 0/);
    expect(sent).toEqual([]);
  });

  it('a check that is not running is not counted against the built check', async () => {
    const { db, sent } = recording(
      { written: false, counts: {} },
      false,
      {
        running: false,
        status: 'finished',
      },
      [{ status: 'finished', page_results: 0, link_edges: 0 }],
    );
    await persistBuiltCheck(db, inputOf());
    expect(sent).toHaveLength(1);
  });

  it('cuts the pieces by the stored cut, not this release’s', () => {
    const calls = persistCalls({ ...inputOf(), cut: { rows: 7, bytes: 1024 * 1024, perStep: 3 } });
    expect(calls.cut).toEqual({ rows: 7, bytes: 1024 * 1024, perStep: 3 });
    expect(Math.max(...calls.pieces.map((p) => p.rows.length))).toBe(7);
    // A check built before the cut was stored takes this release's.
    expect(persistCalls(inputOf()).cut).toEqual(PIECE_CUT);
  });

  it('a step takes its pieces a step from the stored cut', async () => {
    const { db, order } = recording();
    const input = { ...inputOf(), cut: { rows: 7, bytes: 1024 * 1024, perStep: 3 } };
    expect(await persistStep(db, input, { from: 0 })).toEqual({ next: 3, restarted: false });
    expect(order.filter((o) => o === 'pages' || o === 'edges')).toHaveLength(3);
  });

  /**
   * The arithmetic in PIECES_PER_STEP's comment. Production's first 2,000-page save (fc947155,
   * a2/evidence/prod-2000): the slowest edge piece took 2,257 ms. A step was sized for 300 s (the
   * Inngest route's maxDuration is 800 s since note 086), keeping at least 180 s for reading the
   * built check and the finishing call.
   */
  it('a step of PIECES_PER_STEP pieces at production’s slowest piece leaves 180 s of 300 s', () => {
    const SLOWEST_PIECE_MS = 2_257;
    expect(PIECES_PER_STEP * SLOWEST_PIECE_MS).toBeLessThanOrEqual(300_000 - 180_000);
  });
});

describe('chunked', () => {
  const rows = Array.from({ length: 300 }, (_, i) => ({ i, text: 'x'.repeat(i % 97) }));

  it('keeps every row, in order, each chunk within the bound', () => {
    const bound = 2_000;
    const chunks = chunked(rows, bound);
    expect(chunks.flat()).toEqual(rows);
    expect(chunks.length).toBeGreaterThan(5); // anti-vacuity
    for (const c of chunks)
      expect(new TextEncoder().encode(JSON.stringify(c)).length).toBeLessThanOrEqual(bound);
  });

  it('a row larger than the bound is a chunk of its own; no rows, no chunks', () => {
    const big = { text: 'x'.repeat(300) };
    expect(chunked([{ a: 1 }, big, { b: 2 }], 100)).toEqual([[{ a: 1 }], [big], [{ b: 2 }]]);
    expect(chunked([], 100)).toEqual([]);
  });

  it('the bound is half the 2 MB request bound of Q11', () => {
    expect(CHUNK_BYTES).toBe(1024 * 1024);
  });
});

describe('pageVantage', () => {
  const row = (url: string, outcome: CrawlPage['outcome'], identity: string): CrawlPage => ({
    ...crawlRows(recordedBuild().batches)[0]!,
    url,
    outcome,
    identity_sent: identity,
  });

  it('is each fetched crawl row’s vantage, by URL; a row not fetched gives none', () => {
    const v = pageVantage([
      row('https://a.test/1', 'fetched', 'ua-1'),
      row('https://a.test/2', 'robots_disallowed', 'ua-2'),
      row('https://a.test/3', 'failed', 'ua-3'),
    ]);
    expect([...v.keys()]).toEqual(['https://a.test/1']);
    expect(Object.keys(v.get('https://a.test/1')!).sort()).toEqual([
      'headers',
      'identity_sent',
      'request_headers',
      'source_ip_class',
    ]);
  });

  it('a URL fetched twice takes its last row, as the builder reads the batches', () => {
    const v = pageVantage([
      row('https://a.test/1', 'fetched', 'first'),
      row('https://a.test/1', 'fetched', 'second'),
    ]);
    expect(v.get('https://a.test/1')!.identity_sent).toBe('second');
  });

  it('covers every page the builder made from the recorded batches', () => {
    expect(built.page_results.filter((p) => !vantage.has(p.url))).toEqual([]);
  });
});

describe('supabasePersistDb', () => {
  const client = (answer: { data: unknown; error: unknown }) => {
    const calls: unknown[][] = [];
    const sb = {
      rpc: async (...args: unknown[]) => {
        calls.push(args);
        return answer;
      },
    } as unknown as SupabaseClient;
    return { sb, calls };
  };

  it('calls stage_check_rows with its four arguments, and returns its answer', async () => {
    const { sb, calls } = client({ data: true, error: null });
    expect(await supabasePersistDb(sb).stageCheckRows('c', 'link_edges', 2, [{ a: 1 }])).toBe(true);
    expect(calls).toEqual([
      [
        'stage_check_rows',
        { p_check: 'c', p_collection: 'link_edges', p_chunk: 2, p_rows: [{ a: 1 }] },
      ],
    ]);
  });

  // The argument names are the approved functions' own (scripts/db/fixtures/e2-staged-persist…sql).
  it.each<[string, (db: PersistDb) => Promise<unknown>, Record<string, unknown>]>([
    [
      'stage_check_text',
      (d) => d.stageCheckText('c', 'check.signals', 1, ['eA==']),
      { p_check: 'c', p_collection: 'check.signals', p_chunk: 1, p_parts: ['eA=='] },
    ],
    [
      'stage_check_row_slice',
      (d) => d.stageCheckRowSlice('c', 'fixes', 7, 1, ['eA==']),
      { p_check: 'c', p_collection: 'fixes', p_row_index: 7, p_chunk: 1, p_parts: ['eA=='] },
    ],
    ['clear_staged_check', (d) => d.clearStagedCheck('c'), { p_check: 'c' }],
    ['begin_staged_persist', (d) => d.beginStagedPersist({ a: 1 }), { p: { a: 1 } }],
    [
      'flush_check_chunk',
      (d) => d.flushCheckChunk('c', 'fixes', 2),
      { p_check: 'c', p_collection: 'fixes', p_chunk: 2 },
    ],
    [
      'flush_check_row_slice',
      (d) => d.flushCheckRowSlice('c', 'fixes', 7),
      { p_check: 'c', p_collection: 'fixes', p_row_index: 7 },
    ],
    [
      'flush_check_column',
      (d) => d.flushCheckColumn('c', 'diff_inputs'),
      { p_check: 'c', p_column: 'diff_inputs' },
    ],
    ['finish_staged_check', (d) => d.finishStagedCheck({ a: 1 }), { p: { a: 1 } }],
  ])(
    'calls %s with its arguments, returns its answer and throws its error',
    async (fn, call, args) => {
      const { sb, calls } = client({ data: { any: 1 }, error: null });
      expect(await call(supabasePersistDb(sb))).toEqual({ any: 1 });
      expect(calls).toEqual([[fn, args]]);
      const failing = client({
        data: null,
        error: { code: '55000', message: 'check x is queued, not running' },
      });
      await expect(call(supabasePersistDb(failing.sb))).rejects.toThrow(
        new RegExp(`^${fn}: 55000 check x is queued, not running$`),
      );
    },
  );

  it('replayState reads the check’s status, its reason and whether it is being replayed; null for none', async () => {
    const row = { status: 'failed', failure_reason: 'persist_failed', persist_replay: false };
    const { sb, calls } = chained({ checks: [row] });
    expect(await supabasePersistDb(sb).replayState('c')).toEqual(row);
    expect(calls).toEqual(['from checks']);
    expect(await supabasePersistDb(chained({ checks: [] }).sb).replayState('c')).toBeNull();
  });

  /**
   * A client that records each call as the query builder chain made it, and answers `answers`: by
   * table, or by the whole chain when `answers` is a function of it.
   */
  const chained = (answers: Record<string, unknown> | ((chain: string) => unknown)) => {
    const calls: string[] = [];
    const chain = (label: string): unknown =>
      new Proxy(
        {},
        {
          get(_t, key) {
            if (key === 'then') {
              const data =
                typeof answers === 'function'
                  ? answers(label)
                  : (answers[label.split(' ')[0]!] ?? null);
              return (resolve: (v: unknown) => void) => resolve({ data, error: null });
            }
            return (...args: unknown[]) =>
              chain(`${label} ${String(key)}(${JSON.stringify(args)})`);
          },
        },
      );
    const sb = {
      from: (table: string) => {
        calls.push(`from ${table}`);
        return chain(table);
      },
      rpc: async (fn: string, args: unknown) => {
        calls.push(`rpc ${fn} ${JSON.stringify(args)}`);
        return { data: null, error: null };
      },
    } as unknown as SupabaseClient;
    return { sb, calls };
  };

  // Issue #574: the save lease, as PostgREST is asked for it.
  it('takes the save lease by an update of a lease that has run out, or by the first row', async () => {
    const asked = async (answers: (chain: string) => unknown, call: (d: PersistDb) => unknown) => {
      const chains: string[] = [];
      const { sb } = chained((chain) => {
        chains.push(chain);
        return answers(chain);
      });
      return { got: await call(supabasePersistDb(sb)), chains };
    };
    const row = [{ bucket_key: LEASE_ROW.bucket_key }];
    const keyed =
      `eq(["bucket_key","${LEASE_ROW.bucket_key}"]) ` +
      `eq(["window_start","${LEASE_ROW.window_start}"])`;
    const update = (until: number, op: string, than: number) =>
      `rate_limits update([{"request_count":${until}}]) ${keyed} ` +
      `filter(["request_count","${op}",${than}]) select(["bucket_key"])`;
    const insert =
      `rate_limits upsert([${JSON.stringify({ ...LEASE_ROW, request_count: 190 })},` +
      `{"onConflict":"bucket_key,window_start","ignoreDuplicates":true}]) select(["bucket_key"])`;
    const take = (d: PersistDb) => d.takeSaveLease(10, 190);
    expect(await asked(() => row, take)).toEqual({ got: true, chains: [update(190, 'lt', 10)] });
    expect(await asked((c) => (c === insert ? row : []), take)).toEqual({
      got: true,
      chains: [update(190, 'lt', 10), insert],
    });
    expect((await asked(() => [], take)).got).toBe(false);
    const move = (d: PersistDb) => d.moveSaveLease(190, 0);
    expect(await asked(() => row, move)).toEqual({ got: true, chains: [update(0, 'eq', 190)] });
    expect((await asked(() => [], move)).got).toBe(false);
  });

  // F-330: the production port's row calls.
  const identity = () => persistCalls(inputOf()).identity;
  it('rowTarget reads the check, tests it against the built check, makes its partitions, then ensures and reads the lineage', async () => {
    const { sb, calls } = chained({
      checks: [{ status: 'running', check_month: '2026-11-01' }],
      measurement_lineages: [{ id: LINEAGE }],
    });
    const lineage = built.lineages.fetching;
    expect(await supabasePersistDb(sb).rowTarget(built.check.id, lineage, identity())).toEqual({
      running: true,
      lineageId: LINEAGE,
      checkMonth: '2026-11-01',
    });
    expect(calls).toEqual([
      'from checks',
      'from checks',
      `rpc v2_premake_month_partitions ${JSON.stringify({ p_from: '2026-11-01', p_through: '2026-11-01' })}`,
      'from measurement_lineages',
      'from measurement_lineages',
    ]);
  });

  it('rowTarget answers a check that is not running with its status, and writes nothing', async () => {
    const { sb, calls } = chained({ checks: [{ status: 'finished', check_month: '2026-11-01' }] });
    expect(
      await supabasePersistDb(sb).rowTarget(built.check.id, built.lineages.fetching, identity()),
    ).toEqual({ running: false, status: 'finished' });
    expect(calls).toEqual(['from checks']);
  });

  it('rowTarget refuses a check that does not exist', async () => {
    const { sb } = chained({ checks: [] });
    await expect(
      supabasePersistDb(sb).rowTarget(built.check.id, built.lineages.fetching, identity()),
    ).rejects.toThrow(/not found/);
  });

  it('rowTarget refuses a check its built check does not match, filtering on each of the five', async () => {
    const chains: string[] = [];
    const { sb } = chained((chain) => {
      chains.push(chain);
      // The check exists; the query with the built check's five values finds nothing.
      return chain.includes('eq(["site_id"')
        ? []
        : [{ status: 'running', check_month: '2026-11-01' }];
    });
    const id = identity();
    await expect(
      supabasePersistDb(sb).rowTarget(built.check.id, built.lineages.fetching, id),
    ).rejects.toThrow(/differs/);
    const same = chains.find((c) => c.includes('eq(["site_id"'))!;
    for (const [column, value] of Object.entries(id))
      expect(same).toContain(
        value === null
          ? `is(${JSON.stringify([column, null])})`
          : `eq(${JSON.stringify([column, value])})`,
      );
  });

  // QA's re-gate on #219: the counts the finishing call waits on are of this check's rows only.
  it('storedRows reads the check’s status, then counts each table’s rows filtered on the check id', async () => {
    const calls: unknown[][] = [];
    const counts: Record<string, number> = { page_results: 7, link_edges: 11 };
    const sb = {
      from: (table: string) => ({
        select: (columns: string, options?: unknown) => ({
          eq: async (column: string, value: string) => {
            calls.push([table, columns, options ?? null, column, value]);
            return table === 'checks'
              ? { data: [{ status: 'running' }], error: null }
              : { count: counts[table], data: null, error: null };
          },
        }),
      }),
    } as unknown as SupabaseClient;
    expect(await supabasePersistDb(sb).storedRows(built.check.id)).toEqual({
      status: 'running',
      page_results: 7,
      link_edges: 11,
    });
    expect(calls).toEqual([
      ['checks', 'status', null, 'id', built.check.id],
      ['page_results', 'check_id', { count: 'exact', head: true }, 'check_id', built.check.id],
      ['link_edges', 'check_id', { count: 'exact', head: true }, 'check_id', built.check.id],
    ]);
  });

  it('insertPageResults writes one piece as an insert that skips a row already written', async () => {
    const seen: unknown[][] = [];
    const sb = {
      from: (table: string) => ({
        upsert: async (rows: unknown, opts: unknown) => {
          seen.push([table, rows, opts]);
          return { data: null, error: null };
        },
      }),
    } as unknown as SupabaseClient;
    await supabasePersistDb(sb).insertPageResults([{ a: 1 }]);
    expect(seen).toEqual([
      [
        'page_results',
        [{ a: 1 }],
        { onConflict: 'check_id,url_hash,check_month', ignoreDuplicates: true },
      ],
    ]);
  });

  it('insertEdges writes one piece as an insert that skips a row already written', async () => {
    const seen: unknown[][] = [];
    const sb = {
      from: (table: string) => ({
        upsert: async (rows: unknown, opts: unknown) => {
          seen.push([table, rows, opts]);
          return { data: null, error: null };
        },
      }),
    } as unknown as SupabaseClient;
    await supabasePersistDb(sb).insertEdges([{ a: 1 }]);
    expect(seen).toEqual([
      [
        'link_edges',
        [{ a: 1 }],
        { onConflict: 'check_id,from_hash,to_hash,check_month', ignoreDuplicates: true },
      ],
    ]);
  });
});

// ─── On the database ──────────────────────────────────────────────────────────────────────────────

let db: PGlite;

const count = async (table: string, column = 'check_id', value = built.check.id) =>
  (
    await db.query<{ n: number }>(
      `select count(*)::int as n from public.${table} where ${column} = $1`,
      [value],
    )
  ).rows[0]!.n;

describe('the check’s rows on the database, through persistBuiltCheck', () => {
  beforeEach(async () => {
    db = (await base.clone()) as PGlite;
  });
  afterEach(async () => {
    await db.close();
  });

  it('writes the check, its rows and its fixes, and returns the counts', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const outcome = await persistBuiltCheck(pglitePersistDb(db), inputOf());
    expect(outcome).toEqual({
      written: true,
      counts: {
        page_results: built.page_results.length,
        link_edges: built.link_edges.length,
        access_tests: built.access_tests.length,
        fixes: built.fixes.length,
        fixes_withheld: 0,
        fix_events: built.fix_events.length,
        fix_events_withheld: 0,
        changes: built.changes.length,
        changes_withheld: 0,
        usage_events: 0,
        usage_events_skipped: 0,
      },
      verified: [],
    });
    expect(await count('page_results')).toBe(built.page_results.length);
    expect(await count('link_edges')).toBe(built.link_edges.length);
    expect(await count('access_tests')).toBe(built.access_tests.length);
    expect(await count('changes')).toBe(built.changes.length);
    expect(await count('site_fixes', 'site_id', built.check.site_id)).toBe(built.fixes.length);
    const { rows } = await db.query<Record<string, unknown>>(
      `select status, progress, map_path, diff_inputs, inngest_run_id from public.checks where id = $1`,
      [built.check.id],
    );
    expect(rows[0]).toEqual({
      status: built.check.status,
      progress: null,
      map_path: inputOf().map_path,
      diff_inputs: built.diff_inputs,
      inngest_run_id: 'test-run',
    });
  });

  it('names the fetching lineage on every measurement row and the grading lineage on the check', async () => {
    await seedRunningCheck(db, site(), checkOf());
    await persistBuiltCheck(pglitePersistDb(db), inputOf());
    const { rows } = await db.query<{ t: string; lineage: string }>(
      `select 'check' as t, lineage_id::text as lineage from public.checks where id = $1
       union select 'page', lineage_id::text from public.page_results where check_id = $1
       union select 'edge', lineage_id::text from public.link_edges where check_id = $1
       union select 'access', lineage_id::text from public.access_tests where check_id = $1
       order by 1`,
      [built.check.id],
    );
    const fetching = built.lineages.fetching.id;
    expect(rows).toEqual([
      { t: 'access', lineage: fetching },
      { t: 'check', lineage: built.lineages.grading.id },
      { t: 'edge', lineage: fetching },
      { t: 'page', lineage: fetching },
    ]);
  });

  it('reuses a lineage that already exists with the same five values, whatever its id', async () => {
    const existing = randomUUID();
    const f = built.lineages.fetching;
    await db.query(
      `insert into public.measurement_lineages (id, engine_sha, detector_ruleset_version,
         crawler_registry_version, worker_release, population_version)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        existing,
        f.engine_sha,
        f.detector_ruleset_version,
        f.crawler_registry_version,
        f.worker_release,
        f.population_version,
      ],
    );
    await seedRunningCheck(db, site(), checkOf());
    await persistBuiltCheck(pglitePersistDb(db), inputOf());
    const { rows } = await db.query<{ lineage: string }>(
      `select distinct lineage_id::text as lineage from public.page_results where check_id = $1`,
      [built.check.id],
    );
    expect(rows).toEqual([{ lineage: existing }]);
  });

  it('creates the partitions of the check’s month when they are missing', async () => {
    const queued = '2025-01-15T10:00:00Z';
    const old = { ...built, check: { ...built.check, queued_at: queued } };
    await seedRunningCheck(db, site(), { ...checkOf(), queued_at: queued });
    await persistBuiltCheck(pglitePersistDb(db), inputOf(old));
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from partitions.public_page_results_2025_01 where check_id = $1`,
      [built.check.id],
    );
    expect(rows[0]!.n).toBe(built.page_results.length);
  });

  it('does not write expires_at, result_email, deferred_until or failure_reason', async () => {
    // checks_deferred_until and checks_failure_reason hold both columns null on a running check and
    // on a finished one, so a write of the payload's nulls could not be told from no write. This copy
    // of the database drops the two constraints, so each column can hold a value the payload's differs
    // from, and a write shows.
    await db.query(
      `alter table public.checks drop constraint checks_deferred_until,
                                 drop constraint checks_failure_reason`,
    );
    await seedRunningCheck(db, site(), { ...checkOf(), expires_at: null });
    const seeded = {
      expires_at: null,
      result_email: { sent_at: null, link_expires_at: '2026-12-05T02:29:58Z' },
      deferred_until: '2026-11-05 03:00:00', // UTC
      failure_reason: 'seeded-reason',
    };
    await db.query(
      `update public.checks
          set result_email = $2::jsonb, deferred_until = ($3::timestamp at time zone 'UTC'),
              failure_reason = $4
        where id = $1`,
      [
        built.check.id,
        JSON.stringify(seeded.result_email),
        seeded.deferred_until,
        seeded.failure_reason,
      ],
    );
    // Anti-vacuity: the payload's check differs from the row in each of the four.
    const sent = persistCalls(inputOf()).payload.check as Record<string, unknown>;
    expect(sent.expires_at).not.toBeNull();
    expect([sent.result_email, sent.deferred_until, sent.failure_reason]).toEqual([
      null,
      null,
      null,
    ]);
    await persistBuiltCheck(pglitePersistDb(db), inputOf());
    const { rows } = await db.query<Record<string, unknown>>(
      `select status, expires_at, result_email,
              (deferred_until at time zone 'UTC')::text as deferred_until, failure_reason
         from public.checks where id = $1`,
      [built.check.id],
    );
    expect(rows[0]).toEqual({ status: built.check.status, ...seeded });
  });

  it('refuses a check that does not exist', async () => {
    await expect(persistBuiltCheck(pglitePersistDb(db), inputOf())).rejects.toThrow(/not found/);
  });

  it.each(['queued', 'failed'])('refuses a %s check, and writes nothing', async (status) => {
    await seedRunningCheck(db, site(), checkOf());
    await db.query(
      status === 'queued'
        ? `update public.checks set status = 'queued', started_at = null, progress = null where id = $1`
        : `update public.checks set status = 'failed', failure_reason = 'stalled', finished_at = now(), progress = null where id = $1`,
      [built.check.id],
    );
    await expect(persistBuiltCheck(pglitePersistDb(db), inputOf())).rejects.toThrow(
      new RegExp(`is ${status}, not running`),
    );
    expect(await count('page_results')).toBe(0);
  });

  it.each([
    ['start time', `started_at = started_at + interval '1 microsecond'`],
    ['queue time', `queued_at = queued_at - interval '1 microsecond'`],
    ['trigger', `trigger = 'manual'`],
    ['grade version', `grade_version = '1.9.9'`],
  ])('refuses a built check whose %s differs from the row', async (_label, change) => {
    await seedRunningCheck(db, site(), checkOf());
    await db.query(`update public.checks set ${change} where id = $1`, [built.check.id]);
    await expect(persistBuiltCheck(pglitePersistDb(db), inputOf())).rejects.toThrow(/differs/);
    expect(await count('page_results')).toBe(0);
  });

  /** Stages the access tests of `calls`, as the writer did for persist_built_check. */
  const stageAll = (calls: ReturnType<typeof persistCalls>) => stageForSingleCall(db, calls);
  const staged = async () =>
    (
      await db.query<{ collection: string; chunk: number; n: number }>(
        `select collection, chunk, jsonb_array_length(rows) as n from public.persist_chunks
          where check_id = $1 order by 1, 2`,
        [built.check.id],
      )
    ).rows;

  it('refuses, in the RPC, a staged row naming another check', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const calls = persistCalls(inputOf());
    const tests = calls.stages.find((st) => st.collection === 'access_tests')!;
    (tests.rows[3] as { check_id: string }).check_id = randomUUID();
    await stageAll(calls);
    await expect(singleCall(db, calls.payload)).rejects.toThrow(/another check or site/);
    // And the staged save, in the flush of the piece that holds it.
    const input = inputOf();
    const access_tests = input.built.access_tests.map((t, i) =>
      i === 3 ? { ...t, check_id: randomUUID() } : t,
    );
    await expect(
      persistBuiltCheck(pglitePersistDb(db), { ...input, built: { ...input.built, access_tests } }),
    ).rejects.toThrow(/names another check/);
    expect(await count('access_tests')).toBe(0);
  });

  // F-330: the edges are written by row before the RPC, so the app refuses one naming another check,
  // before any call.
  it('refuses an edge naming another check before any call', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const input = inputOf();
    const edges = [...input.built.link_edges];
    edges[3] = { ...edges[3]!, check_id: randomUUID() };
    await expect(
      persistBuiltCheck(pglitePersistDb(db), {
        ...input,
        built: { ...input.built, link_edges: edges },
      }),
    ).rejects.toThrow(/an edge names check/);
    expect(await count('link_edges')).toBe(0);
    expect(await staged()).toEqual([]);
  });

  // QA B1 on #219: page rows are written by row before the RPC too, so the app refuses one naming
  // another check, before any call. The foreign key alone would let it land under any check of the
  // same month.
  it('refuses a page row naming another check before any call', async () => {
    const other = { ...site(), id: randomUUID(), host: 'other.test' };
    const theirs = { ...checkOf(), id: randomUUID(), site_id: other.id };
    await seedRunningCheck(db, other, theirs);
    await seedRunningCheck(db, site(), checkOf());
    const input = inputOf();
    const pages = [...input.built.page_results];
    pages[3] = { ...pages[3]!, check_id: theirs.id };
    await expect(
      persistBuiltCheck(pglitePersistDb(db), {
        ...input,
        built: { ...input.built, page_results: pages },
      }),
    ).rejects.toThrow(/a page names check/);
    expect(await count('page_results')).toBe(0);
    expect(await count('page_results', 'check_id', theirs.id)).toBe(0);
  });

  // QA B3 on #219: a deploy between persist steps that cuts the pieces otherwise.
  it('a cut that moves between steps leaves rows out, which the count catches and the restart writes', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const pdb = pglitePersistDb(db);
    const small = { ...inputOf(), cut: { rows: 30, bytes: 1024 * 1024, perStep: 1 } };
    const large = { ...inputOf(), cut: { rows: 2_000, bytes: 1024 * 1024, perStep: 1 } };
    // The first step by one cut writes pages 0–29; every later step cuts pages 0–59 as piece 0.
    expect(await persistStep(pdb, small, { from: 0 })).toEqual({ next: 1, restarted: false });
    let at: { from: number; restarted: boolean } = { from: 1, restarted: false };
    const seen: unknown[] = [];
    for (;;) {
      const step = await persistStep(pdb, large, at);
      seen.push(step.next === null ? 'finished' : step);
      if (step.next === null) break;
      at = { from: step.next, restarted: step.restarted };
    }
    // The last piece's step found pages 30–59 missing and started again from piece 0, once.
    expect(seen).toContainEqual({ next: 0, restarted: true });
    expect(seen.at(-1)).toBe('finished');
    expect(await count('page_results')).toBe(built.page_results.length);
    expect(await count('link_edges')).toBe(built.link_edges.length);
    const { rows } = await db.query<{ status: string }>(
      `select status from public.checks where id = $1`,
      [built.check.id],
    );
    expect(rows[0]!.status).toBe(built.check.status);
  });

  it('the finished write leaves no staging behind', async () => {
    await seedRunningCheck(db, site(), checkOf());
    await persistBuiltCheck(pglitePersistDb(db), grownInput(inputOf(), 'one_fix', 2 * CHUNK_BYTES));
    expect(await staged()).toEqual([]);
    expect(await count('persist_row_slices')).toBe(0);
    expect(await count('persist_state')).toBe(0);
  });

  it('repeated pieces and a repeated finishing call change nothing', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const pdb = pglitePersistDb(db);
    // One fix over the bound, so a row slice is repeated too; and a fix event, which is appended.
    const grown = grownInput(inputOf(), 'one_fix', 1.5 * CHUNK_BYTES);
    const input: PersistInput = {
      ...grown,
      built: {
        ...grown.built,
        fix_events: [
          {
            id: randomUUID(),
            fix_id: built.fixes[0]!.id,
            at: built.check.finished_at!,
            kind: 'reopened',
            check_id: built.check.id,
          },
        ],
      },
    };
    const calls = persistCalls(input);
    /** Sends every request twice, and answers what the second did. */
    const twice = new Proxy(pdb, {
      get: (target, key: keyof PersistDb) => {
        const f = target[key] as (...a: unknown[]) => Promise<unknown>;
        return key === 'finishStagedCheck'
          ? f
          : async (...a: unknown[]) => (await f(...a), f(...a));
      },
    });
    const first = await persistBuiltCheck(twice, input);
    expect(first.written).toBe(true);
    expect(first.counts).toMatchObject({
      access_tests: built.access_tests.length,
      fixes: built.fixes.length,
      fix_events: 1,
      changes: built.changes.length,
    });
    const rowsOf = async () => {
      const out: Record<string, unknown> = {};
      for (const [table, column, id] of [
        ['checks', 'id', built.check.id],
        ['page_results', 'check_id', built.check.id],
        ['link_edges', 'check_id', built.check.id],
        ['access_tests', 'check_id', built.check.id],
        ['changes', 'check_id', built.check.id],
        ['fix_events', 'check_id', built.check.id],
        ['site_fixes', 'site_id', built.check.site_id],
      ] as const)
        out[table] = (
          await db.query<{ row: unknown }>(
            `select to_jsonb(t) as row from public.${table} t where ${column} = $1
              order by to_jsonb(t)::text`,
            [id],
          )
        ).rows;
      return out;
    };
    const written = await rowsOf();
    expect(await count('fix_events')).toBe(1);
    expect(await count('site_fixes', 'site_id', built.check.site_id)).toBe(built.fixes.length);

    // The whole save again, then each request alone: none stages, flushes or finishes anything more.
    expect(await persistBuiltCheck(pdb, input)).toMatchObject({ written: false, verified: [] });
    for (const p of calls.staged.pieces) {
      const answered =
        p.kind === 'rows'
          ? pdb.stageCheckRows(calls.checkId, p.collection, p.chunk, p.rows)
          : p.kind === 'text'
            ? pdb.stageCheckText(calls.checkId, p.collection, p.chunk, p.parts)
            : pdb.stageCheckRowSlice(calls.checkId, p.collection, p.rowIndex, p.chunk, p.parts);
      expect(await answered).toBe(false);
    }
    for (const f of calls.staged.flushes) {
      const answered =
        f.kind === 'rows'
          ? pdb.flushCheckChunk(calls.checkId, f.collection, f.chunk)
          : f.kind === 'slice'
            ? pdb.flushCheckRowSlice(calls.checkId, f.collection, f.rowIndex)
            : pdb.flushCheckColumn(calls.checkId, f.column);
      expect(await answered).toMatchObject({ flushed: false, already_finished: true });
    }
    expect(await pdb.finishStagedCheck({ check_id: calls.checkId })).toMatchObject({
      written: false,
    });
    expect(await rowsOf()).toEqual(written);
    expect(await staged()).toEqual([]);
  });

  it('a save cut off between its flushes is taken up by the next attempt, each row once', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const pdb = pglitePersistDb(db);
    const cutOff: PersistDb = {
      ...pdb,
      flushCheckColumn: async () => {
        throw new Error('canceling statement due to statement timeout');
      },
    };
    await expect(persistBuiltCheck(cutOff, inputOf())).rejects.toThrow(/statement timeout/);
    expect(await count('site_fixes', 'site_id', built.check.site_id)).toBe(built.fixes.length);
    await expect(loadCheck(pgliteCheckReader(db), built.check.id)).rejects.toThrow(
      /only a finished or partial check is read back/,
    );
    const outcome = await persistBuiltCheck(pdb, inputOf());
    expect(outcome.written).toBe(true);
    expect(outcome.counts).toMatchObject({
      access_tests: built.access_tests.length,
      fixes: built.fixes.length,
      changes: built.changes.length,
    });
    expect(await count('access_tests')).toBe(built.access_tests.length);
    expect(await count('changes')).toBe(built.changes.length);
    expect(await count('site_fixes', 'site_id', built.check.site_id)).toBe(built.fixes.length);
  });

  it('jsonbBytes is the length of the database’s text of the same JSON', async () => {
    const values: unknown[] = [
      built.fixes,
      built.changes,
      built.access_tests.slice(0, 20),
      [],
      {},
      [[], {}, null, true, false, '', 'é–🐭"\\\n\u0001'],
      [0, -0, 1, -1.5, 0.1, 1e20, 1e21, 1.5e21, -2.25e22, 1e-6, 1e-7, 1.25e-7, -3e-10, 1.7e308],
      [Number.MAX_SAFE_INTEGER, Number.MIN_VALUE, 123456.789],
    ];
    for (const value of values) {
      const { rows } = await db.query<{ n: number }>(
        `select octet_length(($1::jsonb)::text) as n`,
        [JSON.stringify(value)],
      );
      expect(jsonbBytes(value), JSON.stringify(value).slice(0, 80)).toBe(rows[0]!.n);
    }
  });

  it('refuses when a staged chunk is missing, and writes nothing', async () => {
    await seedRunningCheck(db, site(), checkOf());
    // persist_built_check still accepts staged page rows; the writer sends none (F-330), so this
    // stages them by hand, as two chunks.
    const calls = persistCalls(inputOf());
    const pages = {
      rows: calls.pieces.filter((pc) => pc.table === 'page_results').flatMap((pc) => pc.rows),
    };
    const halves = [pages.rows.slice(0, 30), pages.rows.slice(30)];
    const payload = {
      ...calls.payload,
      staged: {
        ...(calls.payload.staged as object),
        page_results: { chunks: 2, rows: pages.rows.length },
      },
    };
    const others = calls.stages.filter((st) => st.collection !== 'page_results');
    for (const st of others)
      await pglitePersistDb(db).stageCheckRows(calls.checkId, st.collection, st.chunk, st.rows);
    await pglitePersistDb(db).stageCheckRows(calls.checkId, 'page_results', 0, halves[0]!);
    await expect(singleCall(db, payload)).rejects.toThrow(
      /the staged page_results are not chunks 0 to 1/,
    );
    await pglitePersistDb(db).stageCheckRows(calls.checkId, 'page_results', 1, halves[1]!);
    expect((await singleCall(db, payload)) as object).toMatchObject({ written: true });
    expect(await count('page_results')).toBe(built.page_results.length);
  });

  it('refuses a chunk beyond the stated number', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const calls = persistCalls(inputOf());
    await stageAll(calls);
    // Link edges are stated as 0 chunks (F-330): any staged edge chunk is beyond it.
    await pglitePersistDb(db).stageCheckRows(calls.checkId, 'link_edges', 0, []);
    await expect(singleCall(db, calls.payload)).rejects.toThrow(
      /the staged link_edges are not chunks 0 to -1/,
    );
    expect(await count('page_results')).toBe(0);
  });

  it('begin_staged_persist refuses what is staged when a piece of it did not arrive, or one too many did', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const pdb = pglitePersistDb(db);
    // One request is lost, though it answered true.
    const lossy: PersistDb = {
      ...pdb,
      stageCheckText: async (id, collection, ...rest) =>
        collection === 'diff_inputs' ? true : pdb.stageCheckText(id, collection, ...rest),
    };
    await expect(persistBuiltCheck(lossy, inputOf())).rejects.toThrow(
      /the staged diff_inputs are not chunks 0 to 0/,
    );
    const extra: PersistDb = {
      ...pdb,
      beginStagedPersist: async (p) => {
        await pdb.stageCheckRows(built.check.id, 'read', 0, [
          { fix_id: randomUUID(), last_event_id: null },
        ]);
        return pdb.beginStagedPersist(p);
      },
    };
    await expect(persistBuiltCheck(extra, inputOf())).rejects.toThrow(/is not named in pieces/);
    expect(await count('access_tests')).toBe(0);
    expect(await count('site_fixes', 'site_id', built.check.site_id)).toBe(0);
  });

  it('refuses when the staged rows are not the stated number, and writes nothing', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const calls = persistCalls(inputOf());
    await stageAll(calls);
    const stated = (calls.payload.staged as Record<string, { chunks: number; rows: number }>)
      .access_tests!;
    const payload = {
      ...calls.payload,
      staged: {
        ...(calls.payload.staged as object),
        access_tests: { ...stated, rows: built.access_tests.length + 1 },
      },
    };
    await expect(singleCall(db, payload)).rejects.toThrow(
      new RegExp(
        `${built.access_tests.length} staged rows of access_tests, not ${built.access_tests.length + 1}`,
      ),
    );
    expect(await count('page_results')).toBe(0);
  });

  it('staging a chunk again replaces it, so a retried stage writes it once', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const calls = persistCalls(inputOf());
    await stageAll(calls);
    await stageAll(calls);
    expect(await staged()).toEqual(
      calls.stages
        .map((st) => ({ collection: st.collection, chunk: st.chunk, n: st.rows.length }))
        .sort((a, b) => a.collection.localeCompare(b.collection) || a.chunk - b.chunk),
    );
    await singleCall(db, calls.payload);
    expect(await count('access_tests')).toBe(built.access_tests.length);
  });

  // Issue #574, on rate_limits as the migrations leave it: no schema change.
  it('the save lease has one holder at a time, and outlives the prune of that table', async () => {
    const pdb = pglitePersistDb(db);
    const now = Math.floor(Date.now() / 1000);
    const held = now + LEASE_S;
    const both = await Promise.all([pdb.takeSaveLease(now, held), pdb.takeSaveLease(now, held)]);
    expect(both.sort()).toEqual([false, true]);
    await db.query(`select public.prune_rate_limits(1000)`);
    expect(await pdb.takeSaveLease(held, held + LEASE_S), 'held to its last second').toBe(false);
    expect(await pdb.moveSaveLease(held - 1, held + 5), 'not its holder').toBe(false);
    expect(await pdb.moveSaveLease(held, held + 5)).toBe(true);
    expect(await pdb.takeSaveLease(held + 6, held + 200), 'run out').toBe(true);
    expect(await pdb.moveSaveLease(held + 200, 0)).toBe(true);
    expect(await pdb.takeSaveLease(now, held), 'given back').toBe(true);
  });

  // F-330: the page rows and edges, in pieces before the RPC.
  it('writes every edge once, in pieces before the check is finished, and again changes nothing', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const pdb = pglitePersistDb(db);
    const calls = persistCalls(inputOf());
    const target = await pdb.rowTarget(calls.checkId, calls.fetching, calls.identity);
    if (!target.running) throw new Error('the seeded check is running');
    const { lineageId, checkMonth } = target;
    const small = edgePieces(inputOf().built.link_edges as never, 7);
    expect(small.length).toBeGreaterThan(2);
    for (const piece of small) {
      await pdb.insertEdges(
        piece.map((e) => ({ ...e, check_month: checkMonth, lineage_id: lineageId })),
      );
      // A retried piece writes nothing more.
      await pdb.insertEdges(
        piece.map((e) => ({ ...e, check_month: checkMonth, lineage_id: lineageId })),
      );
    }
    expect(await count('link_edges')).toBe(built.link_edges.length);
    const { rows: still } = await db.query<{ status: string }>(
      `select status from public.checks where id = $1`,
      [built.check.id],
    );
    expect(still[0]!.status).toBe('running');
    // The whole persist again, as a retried step does: no edge twice, and the check finished.
    const outcome = await persistBuiltCheck(pdb, inputOf());
    expect(outcome.written).toBe(true);
    expect(outcome.counts.link_edges).toBe(built.link_edges.length);
    expect(await count('link_edges')).toBe(built.link_edges.length);
    expect(await count('page_results')).toBe(built.page_results.length);
    const { rows: lineages } = await db.query<{ lineage_id: string }>(
      `select distinct lineage_id from public.link_edges where check_id = $1`,
      [built.check.id],
    );
    const { rows: pages } = await db.query<{ lineage_id: string }>(
      `select distinct lineage_id from public.page_results where check_id = $1`,
      [built.check.id],
    );
    // The edges and the pages name the same lineage: the check's `fetching`.
    expect(lineages).toEqual(pages);
    expect(pages).toEqual([{ lineage_id: built.lineages.fetching.id }]);
  });

  it('writes every page row once, in pieces before the check is finished, and again changes nothing', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const pdb = pglitePersistDb(db);
    const calls = persistCalls(inputOf());
    const target = await pdb.rowTarget(calls.checkId, calls.fetching, calls.identity);
    if (!target.running) throw new Error('the seeded check is running');
    const rows = calls.pieces.filter((pc) => pc.table === 'page_results').flatMap((pc) => pc.rows);
    const small = rowPieces(rows, 7);
    expect(small.length).toBeGreaterThan(2);
    const named = { check_month: target.checkMonth, lineage_id: target.lineageId };
    for (const piece of small) {
      await pdb.insertPageResults(piece.map((r) => ({ ...r, ...named })));
      // A retried piece writes nothing more.
      await pdb.insertPageResults(piece.map((r) => ({ ...r, ...named })));
    }
    expect(await count('page_results')).toBe(built.page_results.length);
    const { rows: still } = await db.query<{ status: string }>(
      `select status from public.checks where id = $1`,
      [built.check.id],
    );
    expect(still[0]!.status).toBe('running');
    await expect(loadCheck(pgliteCheckReader(db), built.check.id)).rejects.toThrow(
      /only a finished or partial check is read back/,
    );
    expect((await persistBuiltCheck(pdb, inputOf())).written).toBe(true);
    expect(await count('page_results')).toBe(built.page_results.length);
    // Read back as persist_built_check wrote them before F-330: the same pages.
    const back = await loadCheck(pgliteCheckReader(db), built.check.id);
    expect(back.page_results).toHaveLength(built.page_results.length);
    expect(new Set(back.page_results.map((pr) => pr.url))).toEqual(
      new Set(built.page_results.map((pr) => pr.url)),
    );
  });

  it('persists a check across steps, a piece a step, finished only by the last', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const pdb = pglitePersistDb(db);
    const n = persistCalls(inputOf()).pieces.length;
    for (let from = 0; from < n - 1; from++) {
      const step = await persistStep(pdb, inputOf(), { from: from, perStep: 1 });
      expect(step.next).toBe(from + 1);
      const { rows } = await db.query<{ status: string }>(
        `select status from public.checks where id = $1`,
        [built.check.id],
      );
      expect(rows[0]!.status).toBe('running');
    }
    const last = await persistStep(pdb, inputOf(), { from: n - 1, perStep: 1 });
    expect(last.next).toBeNull();
    expect(await count('page_results')).toBe(built.page_results.length);
    expect(await count('link_edges')).toBe(built.link_edges.length);
    const { rows } = await db.query<{ status: string }>(
      `select status from public.checks where id = $1`,
      [built.check.id],
    );
    expect(rows[0]!.status).toBe(built.check.status);
  });

  it('a persist that fails after the rows leaves the check running, its rows unread', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const pdb = pglitePersistDb(db);
    const failing = {
      ...pdb,
      finishStagedCheck: async () => {
        throw new Error('canceling statement due to statement timeout');
      },
    };
    await expect(persistBuiltCheck(failing, inputOf())).rejects.toThrow(/statement timeout/);
    expect(await count('link_edges')).toBe(built.link_edges.length);
    expect(await count('page_results')).toBe(built.page_results.length);
    const { rows } = await db.query<{ status: string }>(
      `select status from public.checks where id = $1`,
      [built.check.id],
    );
    expect(rows[0]!.status).toBe('running');
    await expect(loadCheck(pgliteCheckReader(db), built.check.id)).rejects.toThrow(
      /only a finished or partial check is read back/,
    );
    // The retried step then finishes it, with each edge and page once.
    expect((await persistBuiltCheck(pdb, inputOf())).written).toBe(true);
    expect(await count('link_edges')).toBe(built.link_edges.length);
    expect(await count('page_results')).toBe(built.page_results.length);
  });

  it('staging a chunk again with other rows keeps only the later rows', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const pdb = pglitePersistDb(db);
    await pdb.stageCheckRows(built.check.id, 'link_edges', 0, [{ a: 1 }]);
    await pdb.stageCheckRows(built.check.id, 'link_edges', 1, [{ a: 2 }, { a: 3 }]);
    await pdb.stageCheckRows(built.check.id, 'link_edges', 1, [{ a: 4 }]);
    const { rows } = await db.query<{ rows: unknown }>(
      `select rows from public.persist_chunks where check_id = $1 and collection = 'link_edges' and chunk = 1`,
      [built.check.id],
    );
    expect(rows).toEqual([{ rows: [{ a: 4 }] }]);
  });

  it('staging chunk 0 clears the collection’s earlier chunks, so an attempt starts clean', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const pdb = pglitePersistDb(db);
    await pdb.stageCheckRows(built.check.id, 'link_edges', 0, [{ a: 1 }]);
    await pdb.stageCheckRows(built.check.id, 'link_edges', 1, [{ a: 2 }]);
    await pdb.stageCheckRows(built.check.id, 'page_results', 0, [{ a: 3 }]);
    await pdb.stageCheckRows(built.check.id, 'link_edges', 0, [{ a: 4 }]);
    expect(await staged()).toEqual([
      { collection: 'link_edges', chunk: 0, n: 1 },
      { collection: 'page_results', chunk: 0, n: 1 },
    ]);
  });

  it('staging answers false, and writes nothing, once the check is written', async () => {
    await seedRunningCheck(db, site(), checkOf());
    await persistBuiltCheck(pglitePersistDb(db), inputOf());
    expect(
      await pglitePersistDb(db).stageCheckRows(built.check.id, 'link_edges', 0, [{ a: 1 }]),
    ).toBe(false);
    expect(await staged()).toEqual([]);
  });

  it.each([
    [
      'a queued check',
      `status = 'queued', started_at = null, progress = null`,
      /is queued, not running/,
    ],
    ['a check that does not exist', null, /not found/],
  ])('staging refuses %s', async (_label, set, error) => {
    await seedRunningCheck(db, site(), checkOf());
    if (set) await db.query(`update public.checks set ${set} where id = $1`, [built.check.id]);
    const id = set ? built.check.id : randomUUID();
    await expect(pglitePersistDb(db).stageCheckRows(id, 'link_edges', 0, [])).rejects.toThrow(
      error,
    );
  });

  it('staging refuses an unknown collection and rows that are not an array', async () => {
    await seedRunningCheck(db, site(), checkOf());
    await expect(
      db.query(`select public.stage_check_rows($1, 'site_fixes', 0, '[]'::jsonb)`, [
        built.check.id,
      ]),
    ).rejects.toThrow(/a collection, a chunk number and an array of rows are required/);
    await expect(
      db.query(`select public.stage_check_rows($1, 'link_edges', 0, '{}'::jsonb)`, [
        built.check.id,
      ]),
    ).rejects.toThrow(/a collection, a chunk number and an array of rows are required/);
  });

  it('refuses a fix whose id is another site’s fix: the upsert leaves it, and the count says so', async () => {
    const other = { ...site(), id: randomUUID(), host: 'other.test' };
    await seedRunningCheck(db, other, { ...checkOf(), id: randomUUID(), site_id: other.id });
    const theirs = built.fixes[0]!;
    const { rows } = await db.query<{ id: string }>(
      `select id::text from public.checks where site_id = $1`,
      [other.id],
    );
    await db.query(
      `insert into public.site_fixes (id, site_id, fingerprint, number, type, section, title,
         recommendation_class, status, last_state, last_measured_check_id, first_seen_check_id,
         confidence, affected_pages, rank, effect)
       values ($1, $2, $3, 1, $4, $5, 'theirs', $6, 'open', 'detected', $7, $7, 'confirmed', 1, 1, $8::jsonb)`,
      [
        theirs.id,
        other.id,
        theirs.fingerprint,
        theirs.type,
        theirs.section,
        theirs.recommendation_class,
        rows[0]!.id,
        JSON.stringify(theirs.effect),
      ],
    );
    await seedRunningCheck(db, site(), checkOf());
    // Each piece of fixes is counted by its own flush; `theirs` is in the first.
    const first = persistCalls(inputOf()).staged.pieces.find((p) => p.collection === 'fixes')!;
    const n = first.kind === 'rows' ? first.rows.length : 0;
    expect(n).toBeGreaterThan(1);
    await expect(persistBuiltCheck(pglitePersistDb(db), inputOf())).rejects.toThrow(
      new RegExp(`wrote ${n - 1} and withheld 0 of ${n} fixes`),
    );
    // The rows were written before the finishing call (F-330), which refused: the check stays
    // running, so the read-back refuses it and nothing of it is shown.
    const { rows: status } = await db.query<{ status: string }>(
      `select status from public.checks where id = $1`,
      [built.check.id],
    );
    expect(status[0]!.status).toBe('running');
    await expect(loadCheck(pgliteCheckReader(db), built.check.id)).rejects.toThrow(
      /only a finished or partial check is read back/,
    );
  });

  it('inserts the fix events the diff appended, and refuses one naming a fix of another site', async () => {
    await seedRunningCheck(db, site(), checkOf());
    const event = {
      id: randomUUID(),
      fix_id: built.fixes[0]!.id,
      at: built.check.finished_at!,
      kind: 'reopened' as const,
      check_id: built.check.id,
    };
    const withEvent = { ...built, fix_events: [event] };
    expect(
      (await persistBuiltCheck(pglitePersistDb(db), inputOf(withEvent))).counts.fix_events,
    ).toBe(1);

    const again = (await base.clone()) as PGlite;
    try {
      await seedRunningCheck(again, site(), checkOf());
      const stray = { ...withEvent, fix_events: [{ ...event, fix_id: randomUUID() }] };
      await expect(persistBuiltCheck(pglitePersistDb(again), inputOf(stray))).rejects.toThrow(
        /an event names a fix of another site/,
      );
    } finally {
      await again.close();
    }
  });

  describe('the usage event of a kept site', () => {
    async function keptSite() {
      const user = await signUp(db, `kept-${randomUUID()}@example.com`);
      const { accountId } = await personalAccount(db, user);
      const usage: UsageEvent = {
        id: randomUUID(),
        account_id: accountId,
        kind: 'check_finished',
        check_id: built.check.id,
        report_id: null,
        result: 'delivered',
        billable: true,
        compute_seconds: 42,
        request_count: 460,
        occurred_at: built.check.finished_at!,
      };
      await seedRunningCheck(db, { ...site(), account_id: accountId }, checkOf());
      return { accountId, input: inputOf({ ...built, usage_event: usage }) };
    }

    it('is written while the site belongs to the event’s account, keyed to the check', async () => {
      const { input } = await keptSite();
      const outcome = await persistBuiltCheck(pglitePersistDb(db), input);
      expect(outcome.counts).toMatchObject({ usage_events: 1, usage_events_skipped: 0 });
      const { rows } = await db.query<{ key: string }>(
        `select idempotency_key as key from public.usage_events where check_id = $1`,
        [built.check.id],
      );
      expect(rows).toEqual([{ key: `usage:${built.check.id}` }]);
    });

    it('is skipped, and counted as skipped, once the site belongs to no account or another', async () => {
      const { input } = await keptSite();
      await db.query(
        `update public.sites set account_id = null, schedule_cadence = null where id = $1`,
        [built.check.site_id],
      );
      const outcome = await persistBuiltCheck(pglitePersistDb(db), input);
      expect(outcome.counts).toMatchObject({ usage_events: 0, usage_events_skipped: 1 });
      expect(await count('usage_events')).toBe(0);
      expect(await count('page_results')).toBe(built.page_results.length);
    });
  });
});

// ─── At the page cap (Q11) ────────────────────────────────────────────────────────────────────────

/** The response headers a crawl row keeps on a typical CDN-fronted page, a long Link and CSP among them. */
const RESPONSE_HEADERS = [
  { name: 'content-type', value: 'text/html; charset=utf-8' },
  { name: 'server', value: 'cloudflare' },
  { name: 'cf-ray', value: '8d9f2c1a7b3e4f01-IAD' },
  { name: 'cf-cache-status', value: 'HIT' },
  { name: 'cache-control', value: 'public, max-age=0, must-revalidate' },
  { name: 'age', value: '1834' },
  { name: 'vary', value: 'Accept-Encoding' },
  { name: 'x-robots-tag', value: 'index, follow' },
  { name: 'last-modified', value: 'Tue, 03 Nov 2026 14:12:09 GMT' },
  { name: 'etag', value: 'W/"5f2c1b9e8d7a6c5b4e3d2f1a0"' },
  {
    name: 'link',
    value: Array.from(
      { length: 4 },
      (_, i) => `<https://cdn.built-site.test/assets/app-${i}.css>; rel=preload; as=style`,
    ).join(', '),
  },
  {
    name: 'content-security-policy',
    value:
      `default-src 'self'; ${Array.from({ length: 14 }, (_, i) => `script-src-elem https://cdn${i}.vendor.test`).join('; ')}`.slice(
        0,
        1024,
      ),
  },
];

/**
 * A built check at the cap: 500 pages (titles, descriptions and the headers above), 10,000 link
 * edges (20 out of each page), and the recorded check's 400 access tests, fixes and changes.
 */
function atTheCap(): PersistInput {
  const template = built.page_results[0]!;
  const url = (i: number) => `https://built-site.test/products/item-${i}`;
  const page_results = Array.from({ length: 500 }, (_, i) => ({
    ...template,
    url: url(i),
    final_url: url(i),
    template_key: '/products/{slug}',
    title: {
      text: `Item ${i} – handmade oak furniture for small rooms | Built Site`,
      chars: 62,
      cut: false,
    },
    meta_description: {
      text: `Item ${i}: solid oak, finished by hand in our workshop, delivered in two weeks. Read the care guide, see the sizes and order a sample before you buy.`.slice(
        0,
        160,
      ),
      chars: 150,
      cut: false,
    },
  }));
  const link_edges = page_results.flatMap((p, i) =>
    Array.from({ length: 20 }, (_, j) => ({
      check_id: built.check.id,
      from_url: p.url,
      to_url: url((i + j + 1) % 500),
      anchor_text: `See item ${(i + j + 1) % 500} in solid oak`,
      is_generic_anchor: false,
      js_only: false,
    })),
  );
  const crawl = vantage.get(template.url)!;
  const capVantage = new Map(
    page_results.map((p) => [p.url, { ...crawl, headers: RESPONSE_HEADERS }] as const),
  );
  return {
    built: { ...built, page_results, link_edges },
    vantage: capVantage,
    map_path: `anon/${built.check.site_id}/${built.check.id}/map.json.gz`,
    read: [],
  };
}

describe('a built check at the page cap (Q11)', () => {
  let capDb: PGlite;
  beforeEach(async () => {
    capDb = (await base.clone()) as PGlite;
  });
  afterEach(async () => {
    await capDb.close();
  });

  it('every request stays under 2 MB, and the sizes and PGlite times are reported', async () => {
    const input = atTheCap();
    expect(input.built.page_results).toHaveLength(500);
    expect(input.built.link_edges).toHaveLength(10_000);
    expect(input.built.access_tests).toHaveLength(400);
    const calls = persistCalls(input);
    const size = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
    // What one request would have carried: every row in a single body (supabase-js sends {"p": …}).
    const bulk = {
      page_results: calls.pieces
        .filter((pc) => pc.table === 'page_results')
        .flatMap((pc) => pc.rows),
      access_tests: calls.stages
        .filter((st) => st.collection === 'access_tests')
        .flatMap((st) => st.rows),
      link_edges: calls.edges.flat(),
    };
    const rest: Record<string, unknown> = { ...calls.payload };
    delete rest.staged;
    const single = size({ p: { ...rest, ...bulk } });
    const stageBodies = calls.staged.pieces.map(({ kind: _kind, collection, chunk, ...rest }) =>
      size({ p_check: calls.checkId, p_collection: collection, p_chunk: chunk, ...rest }),
    );
    // F-330: each piece of page rows or edges is its own request, the rows as the body.
    const edgeBodies = calls.edges.map((piece) => size(piece));
    const pageBodies = calls.pieces
      .filter((pc) => pc.table === 'page_results')
      .map((pc) => size(pc.rows));
    const beginning = size({ p: { check_id: calls.checkId, ...calls.staged.manifest } });

    await seedRunningCheck(capDb, site(), checkOf());
    /** Each method of the port, with the time its calls took in all. */
    const ms: Record<string, number> = {};
    const timed = new Proxy(pglitePersistDb(capDb), {
      get:
        (target, key: keyof PersistDb) =>
        async (...a: unknown[]) => {
          const t = performance.now();
          try {
            return await (target[key] as (...a: unknown[]) => Promise<unknown>)(...a);
          } finally {
            ms[key] = (ms[key] ?? 0) + performance.now() - t;
          }
        },
    });
    const took = (...methods: string[]) =>
      `${Math.round(methods.reduce((sum, m) => sum + (ms[m] ?? 0), 0))} ms in PGlite`;
    const outcome = await persistBuiltCheck(timed, input);
    expect(outcome.counts).toMatchObject({
      page_results: 500,
      link_edges: 10_000,
      access_tests: 400,
    });
    const mib = (n: number) => `${n} bytes (${(n / 1024 / 1024).toFixed(2)} MiB)`;
    process.stdout.write(
      [
        `Q11 at the cap, as one request: ${mib(single)}; by collection ${Object.entries(bulk)
          .map(([c, rows]) => `${c} ${size(rows)}`)
          .join(', ')}`,
        `Q11 staged: ${stageBodies.length} pieces, the largest request ${mib(Math.max(...stageBodies))}, staging ${took('stageCheckRows', 'stageCheckText', 'stageCheckRowSlice')}`,
        `Q11 begin_staged_persist's request ${mib(beginning)}, ${took('beginStagedPersist')}; ${calls.staged.flushes.length} flushes, ${took('flushCheckChunk', 'flushCheckRowSlice', 'flushCheckColumn')}; finish_staged_check ${took('finishStagedCheck')}`,
        `F-330 edges: ${calls.edges.length} pieces, the largest request ${mib(Math.max(...edgeBodies))}, ${took('insertEdges')}`,
        `F-330 page rows: ${pageBodies.length} pieces, the largest request ${mib(Math.max(...pageBodies))}, ${took('insertPageResults')}`,
      ].join('\n') + '\n',
    );
    // The owner's bound (rulings.md Q11), on every request the writer makes.
    expect(single, 'anti-vacuity: one request would exceed the bound').toBeGreaterThan(
      2 * 1024 * 1024,
    );
    for (const bytes of [...stageBodies, ...edgeBodies, ...pageBodies, beginning])
      expect(bytes).toBeLessThan(2 * 1024 * 1024);
  }, 120_000);
});

// ─── The one writer ───────────────────────────────────────────────────────────────────────────────

/**
 * GUARD: a built check's rows are written by persist.ts, through the staged-persist functions (issue
 * #492) and its row pieces (F-330), and by no other code the scan reads (D5), but for the fix
 * lifecycle CC-26b adds (D5, plan revision R16): a member's mark done, which fixes-store.ts sends to
 * mark_fix_done, and migration 20261112000001, which defines mark_fix_done and redefines
 * persist_built_check, with its revert restoring 008's.
 *
 * WHAT IT SCANS: the .ts, .tsx, .js, .mjs, .cjs and .sql files under apps/web, inngest, scripts,
 * packages and infra (`sources` below), leaving out files named `*.test.<ext>` or `*.spec.<ext>` and
 * directories named node_modules, .next, .turbo, dist, coverage, `__tests__` or `test-support`. The
 * files in WRITERS may write, each exactly the names WRITERS gives it. The tests below require those
 * names found in each (so the scan is seen to work on the real code) and a write in no other file.
 *
 * WHAT COUNTS AS A WRITE, in code, read from the TypeScript AST (the `typescript` package):
 *   - a call of `from` (`x.from(…)`, `x?.from(…)`, `x['from'](…)`, or a bare `from(…)`) whose first
 *     argument names a WRITTEN table, unless that call's result is at once called with `.select(` (a
 *     read). A builder held in a variable, passed on or returned therefore counts, whatever is done
 *     with it later;
 *   - a call of `rpc` whose first argument names a PERSIST_FUNCTIONS function;
 *   - a string whose text holds SQL_WRITES.
 * A name is a value the guard can work out (`valuesOf`): a string or template literal; a `const`
 * declared in the same file with such a value; a property of a `const` object literal; a `const`
 * imported by a relative or `@/` path, followed through `export { … } from` and `export *`; and `+`,
 * templates and `?:` over those. Not seen: a name it cannot work out (a parameter, a `let`, a function's
 * return, an import from a package, an expression with more than CANDIDATES possible values, or one
 * more than 12 references deep), a write that does not go through `from` or `rpc` (a raw fetch of
 * PostgREST), and rows a trigger or a foreign key's cascade changes.
 *
 * WHAT COUNTS AS A WRITE IN SQL (a .sql file with its comments removed, or a string in code):
 * SQL_WRITES, that is INSERT INTO, UPDATE … SET and DELETE FROM one of WRITTEN, schema-qualified or not,
 * quoted or not, and a SELECT, PERFORM, CALL or FROM of a persist function. Creating, altering,
 * indexing, granting on, revoking on, triggering on or dropping these tables and functions is not a
 * write, so the migrations that create them pass; MERGE, TRUNCATE and COPY are not seen.
 */

const WRITER = 'apps/web/lib/v2/pipeline/persist.ts';
const MIGRATION = 'infra/supabase/migrations/20261109000001_v2_008_pipeline.sql';
const WRITTEN = new Set([
  'page_results',
  'link_edges',
  'access_tests',
  'site_fixes',
  'fix_events',
  'changes',
  'usage_events',
  'measurement_lineages',
  'persist_chunks',
  'persist_row_slices',
  'persist_state',
]);
const PERSIST_FUNCTIONS = new Set<string>([
  'persist_built_check',
  'mark_fix_done',
  ...STAGED_PERSIST_FUNCTIONS,
]);

/** The persist body's tables: what 008 writes, and what 026b's redefinition and its revert write. */
const PERSIST_BODY = [
  'page_results',
  'link_edges',
  'access_tests',
  'site_fixes',
  'fix_events',
  'changes',
  'usage_events',
  'measurement_lineages',
  'persist_chunks',
];
/** Each file that may write, and the names it writes, in the order the scan finds them in code. */
const WRITERS: Readonly<Record<string, readonly string[]>> = {
  // The staged save's functions (issue #492); and F-330: the page rows and edges, in pieces before
  // them, with the lineage they name.
  [WRITER]: [...STAGED_PERSIST_FUNCTIONS, 'measurement_lineages', 'page_results', 'link_edges'],
  // Issue #492: the approved SQL that defines those functions, which the tests apply until its
  // migration file lands. Then this entry goes, and the migration and its rollback get one each.
  'scripts/db/fixtures/e2-staged-persist.approved.sql': [...WRITTEN],
  // Those functions' migration; and its rollback, which deletes the rows staged for them and restores
  // the earlier functions that stage and clear persist_chunks.
  'infra/supabase/migrations/20261224123154_e2_staged_persist.sql': [...WRITTEN],
  'infra/supabase/rollbacks/20261224123154_e2_staged_persist.revert.sql': ['persist_chunks'],
  [MIGRATION]: PERSIST_BODY,
  'apps/web/lib/v2/account/fixes-store.ts': ['mark_fix_done'],
  'infra/supabase/migrations/20261112000001_v2_026b_sites_fixes.sql': PERSIST_BODY,
  'infra/supabase/rollbacks/20261112000001_v2_026b_sites_fixes.revert.sql': PERSIST_BODY,
  // CC-28: record_alert_delivery sets changes.notified when an alert is sent, and no other column.
  'infra/supabase/migrations/20261113000001_v2_028_monitoring.sql': ['changes'],
  // Owner rule R4: the same function replaced, with each rule's standing; it writes changes.notified
  // as 028's does, and no other column of a built check's rows.
  'infra/supabase/migrations/20261203000003_v2_r4_alert_confirmation.sql': ['changes'],
  // Its rollback restores 028's function, which writes the same column.
  'infra/supabase/rollbacks/20261203000003_v2_r4_alert_confirmation.revert.sql': ['changes'],
  // Issue #641: the new event door's writer. It inserts a look's change, a row with no check, so it
  // writes none of a built check's rows; every look writes through it (docs/ops/new-event-door.md).
  'apps/web/lib/v2/record/record-event.ts': ['changes'],
  // CC-GL D2: delete_removed_site_checks deletes a removed site's changes and fixes (their events go
  // by cascade) before its checks, RESTORE_DAYS after the removal. It writes no row it keeps.
  'infra/supabase/migrations/20261121000001_v2_gl_removed_site_purge.sql': [
    'changes',
    'site_fixes',
  ],
  // R1: fail_check is redefined to fail a deferred check too; like 008's, it deletes the failed check's
  // staged rows. Its rollback restores 008's body, which does the same.
  'infra/supabase/migrations/20261203000001_v2_r1_deferred_keeps_progress.sql': ['persist_chunks'],
  'infra/supabase/rollbacks/20261203000001_v2_r1_deferred_keeps_progress.revert.sql': [
    'persist_chunks',
  ],
  // Ticket 0b and sprint Changes 1, 3, 4 and 5 replace delete_removed_site_checks, first defined by
  // 20261121000001 above, so it also deletes the removed site's incidents, looks, watched pages,
  // deliveries, webhooks and routes. Like that migration, it deletes a removed site's changes and
  // fixes and writes no row it keeps. Each rollback restores the body of the file before it, which
  // deletes the same changes and fixes.
  'infra/supabase/migrations/20261229000001_ticket_0b_shared_record.sql': ['changes', 'site_fixes'],
  'infra/supabase/migrations/20261229000002_sprint_looks_and_watched_pages.sql': [
    'changes',
    'site_fixes',
  ],
  'infra/supabase/migrations/20261229000004_sprint_incidents_and_delivery.sql': [
    'changes',
    'site_fixes',
  ],
  'infra/supabase/migrations/20261229000005_sprint_webhooks_and_deploy_hooks.sql': [
    'changes',
    'site_fixes',
  ],
  'infra/supabase/migrations/20261229000006_sprint_agency_client_routing.sql': [
    'changes',
    'site_fixes',
  ],
  'infra/supabase/rollbacks/20261229000001_ticket_0b_shared_record.revert.sql': [
    'changes',
    'site_fixes',
  ],
  'infra/supabase/rollbacks/20261229000002_sprint_looks_and_watched_pages.revert.sql': [
    'changes',
    'site_fixes',
  ],
  'infra/supabase/rollbacks/20261229000004_sprint_incidents_and_delivery.revert.sql': [
    'changes',
    'site_fixes',
  ],
  'infra/supabase/rollbacks/20261229000005_sprint_webhooks_and_deploy_hooks.revert.sql': [
    'changes',
    'site_fixes',
  ],
  'infra/supabase/rollbacks/20261229000006_sprint_agency_client_routing.revert.sql': [
    'changes',
    'site_fixes',
  ],
};

const named = (names: Set<string>) => `(?:"?public"?\\s*\\.\\s*)?"?(${[...names].join('|')})"?\\b`;
const SQL_WRITES = [
  new RegExp(`\\binsert\\s+into\\s+${named(WRITTEN)}`, 'gi'),
  new RegExp(`\\bupdate\\s+(?:only\\s+)?${named(WRITTEN)}\\s+(?:as\\s+)?(?:\\w+\\s+)?set\\b`, 'gi'),
  new RegExp(`\\bdelete\\s+from\\s+(?:only\\s+)?${named(WRITTEN)}`, 'gi'),
  new RegExp(
    `\\b(?:select|perform|call|from)\\s+(?:\\*\\s+from\\s+)?${named(PERSIST_FUNCTIONS)}\\s*\\(`,
    'gi',
  ),
];

interface Write {
  line: number;
  name: string;
}

/** The SQL writes in `text`, each with its line counted from `firstLine`. */
function sqlWrites(text: string, firstLine = 1): Write[] {
  return SQL_WRITES.flatMap((re) =>
    [...text.matchAll(re)].map((m) => ({
      line: firstLine + (text.slice(0, m.index).match(/\n/g)?.length ?? 0),
      name: m[1]!,
    })),
  ).sort((a, b) => a.line - b.line);
}

/** A .sql file's writes: its comments blanked (newlines kept, so lines still count), then SQL_WRITES. */
const sqlFileWrites = (text: string): Write[] =>
  sqlWrites(
    text
      .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
      .replace(/--[^\n]*/g, (c) => ' '.repeat(c.length)),
  );

/** A file's text by absolute path, or undefined when there is none. */
type Load = (file: string) => string | undefined;

const UNKNOWN = '\u0000';
/** The most candidate values `valuesOf` keeps for one expression before giving up on it. */
const CANDIDATES = 64;

/** An expression without the wrappers that leave its value as it is. */
function bare(e: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(e) ||
    ts.isAsExpression(e) ||
    ts.isSatisfiesExpression(e) ||
    ts.isNonNullExpression(e) ||
    ts.isTypeAssertionExpression(e)
  )
    e = e.expression;
  return e;
}

const textOf = (e: ts.Expression): string | undefined => {
  const b = bare(e);
  return ts.isStringLiteralLike(b) ? b.text : undefined;
};

function product(parts: string[][]): string[] {
  let out = [''];
  for (const part of parts) {
    out = out.flatMap((a) => part.map((b) => a + b));
    if (out.length > CANDIDATES) return [UNKNOWN];
  }
  return out;
}

/** Works out the strings an expression can hold, as the header says; UNKNOWN stands for a part it cannot. */
class Resolver {
  private readonly parsed = new Map<string, ts.SourceFile | null>();
  private readonly texts = new Map<string, string | undefined>();
  private readonly declared = new Map<string, Map<string, ts.Expression[]>>();
  constructor(private readonly read: Load) {}

  private load(file: string): string | undefined {
    if (!this.texts.has(file)) this.texts.set(file, this.read(file));
    return this.texts.get(file);
  }

  /** Every `const` in `file` with an initializer, by name, in any scope. */
  private consts(file: string): Map<string, ts.Expression[]> {
    let found = this.declared.get(file);
    if (!found) {
      const map = new Map<string, ts.Expression[]>();
      const sf = this.source(file);
      const visit = (n: ts.Node) => {
        if (
          ts.isVariableDeclaration(n) &&
          ts.isIdentifier(n.name) &&
          n.initializer &&
          ts.isVariableDeclarationList(n.parent) &&
          n.parent.flags & ts.NodeFlags.Const
        )
          map.set(n.name.text, [...(map.get(n.name.text) ?? []), n.initializer]);
        ts.forEachChild(n, visit);
      };
      if (sf) visit(sf);
      this.declared.set(file, (found = map));
    }
    return found;
  }

  source(file: string): ts.SourceFile | null {
    if (!this.parsed.has(file)) {
      const text = this.load(file);
      const kind = file.endsWith('.tsx')
        ? ts.ScriptKind.TSX
        : /\.[mc]?js$/.test(file)
          ? ts.ScriptKind.JS
          : ts.ScriptKind.TS;
      this.parsed.set(
        file,
        text === undefined
          ? null
          : ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind),
      );
    }
    return this.parsed.get(file)!;
  }

  valuesOf(expr: ts.Expression, file: string, depth = 0): string[] {
    if (depth > 12) return [UNKNOWN];
    const e = bare(expr);
    if (ts.isStringLiteralLike(e) || ts.isNumericLiteral(e)) return [e.text];
    if (ts.isTemplateExpression(e))
      return product([
        [e.head.text],
        ...e.templateSpans.flatMap((s) => [
          this.valuesOf(s.expression, file, depth + 1),
          [s.literal.text],
        ]),
      ]);
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken)
      return product([
        this.valuesOf(e.left, file, depth + 1),
        this.valuesOf(e.right, file, depth + 1),
      ]);
    if (ts.isConditionalExpression(e))
      return [
        ...this.valuesOf(e.whenTrue, file, depth + 1),
        ...this.valuesOf(e.whenFalse, file, depth + 1),
      ];
    if (ts.isIdentifier(e)) {
      const found = this.initializers(e.text, file, depth + 1);
      return found.length
        ? found.flatMap((i) => this.valuesOf(i.node, i.file, depth + 1))
        : [UNKNOWN];
    }
    const key = ts.isPropertyAccessExpression(e)
      ? e.name.text
      : ts.isElementAccessExpression(e)
        ? textOf(e.argumentExpression)
        : undefined;
    const base =
      ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)
        ? bare(e.expression)
        : undefined;
    if (key !== undefined && base && ts.isIdentifier(base)) {
      const values = this.initializers(base.text, file, depth + 1).flatMap((i) => {
        const object = bare(i.node);
        if (!ts.isObjectLiteralExpression(object)) return [];
        return object.properties.flatMap((p) => {
          const name =
            p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))
              ? p.name.text
              : undefined;
          if (name !== key) return [];
          if (ts.isPropertyAssignment(p)) return this.valuesOf(p.initializer, i.file, depth + 1);
          if (ts.isShorthandPropertyAssignment(p)) return this.valuesOf(p.name, i.file, depth + 1);
          return [];
        });
      });
      return values.length ? values : [UNKNOWN];
    }
    return [UNKNOWN];
  }

  /** The initializers of the `const`s named `name` in `file`, or of the `const` it imports as `name`. */
  private initializers(
    name: string,
    file: string,
    depth: number,
  ): { node: ts.Expression; file: string }[] {
    const sf = this.source(file);
    if (!sf || depth > 12) return [];
    const local = this.consts(file).get(name);
    if (local) return local.map((node) => ({ node, file }));
    for (const s of sf.statements) {
      if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
      const bindings = s.importClause?.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings)) continue;
      const spec = bindings.elements.find((el) => el.name.text === name);
      if (!spec) continue;
      const target = this.module(file, s.moduleSpecifier.text);
      return target ? this.exported((spec.propertyName ?? spec.name).text, target, depth + 1) : [];
    }
    return [];
  }

  /** What `file` exports as `name`: its own `const`, or a re-export followed to its module. */
  private exported(
    name: string,
    file: string,
    depth: number,
  ): { node: ts.Expression; file: string }[] {
    const sf = this.source(file);
    if (!sf || depth > 12) return [];
    for (const s of sf.statements) {
      if (!ts.isExportDeclaration(s)) continue;
      const from =
        s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier)
          ? s.moduleSpecifier.text
          : undefined;
      if (!s.exportClause && from) {
        const target = this.module(file, from);
        const found = target ? this.exported(name, target, depth + 1) : [];
        if (found.length) return found;
        continue;
      }
      if (!s.exportClause || !ts.isNamedExports(s.exportClause)) continue;
      const spec = s.exportClause.elements.find((el) => el.name.text === name);
      if (!spec) continue;
      const inner = (spec.propertyName ?? spec.name).text;
      if (!from) return this.initializers(inner, file, depth + 1);
      const target = this.module(file, from);
      return target ? this.exported(inner, target, depth + 1) : [];
    }
    return this.initializers(name, file, depth + 1);
  }

  /** A relative or `@/` (apps/web) module specifier as a file the loader has. */
  private module(from: string, specifier: string): string | undefined {
    const base = specifier.startsWith('.')
      ? resolve(dirname(from), specifier)
      : specifier.startsWith('@/')
        ? join(ROOT, 'apps/web', specifier.slice(2))
        : undefined;
    if (!base) return undefined;
    const stem = base.replace(/\.[mc]?js$/, '');
    return ['.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.tsx', '']
      .map((ext) => stem + ext)
      .find((f) => this.load(f) !== undefined);
  }
}

/** The name a call is made by: `x.name(…)`, `x?.name(…)`, `x['name'](…)` or `name(…)`. */
function calledName(call: ts.CallExpression): string | undefined {
  const e = bare(call.expression);
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  if (ts.isElementAccessExpression(e)) return textOf(e.argumentExpression);
  if (ts.isIdentifier(e)) return e.text;
  return undefined;
}

/** `call`'s result is at once called with `.select(`. */
function selected(call: ts.CallExpression): boolean {
  let n: ts.Node = call;
  while (ts.isParenthesizedExpression(n.parent) || ts.isNonNullExpression(n.parent)) n = n.parent;
  const p = n.parent;
  const named =
    (ts.isPropertyAccessExpression(p) && p.name.text === 'select') ||
    (ts.isElementAccessExpression(p) && textOf(p.argumentExpression) === 'select');
  return (
    named &&
    (p as ts.PropertyAccessExpression | ts.ElementAccessExpression).expression === n &&
    ts.isCallExpression(p.parent) &&
    p.parent.expression === p
  );
}

const isStringy = (n: ts.Node): n is ts.Expression =>
  ts.isStringLiteralLike(n) ||
  ts.isTemplateExpression(n) ||
  (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken);

/** The writes in one code file, as the header defines them. */
function codeWrites(file: string, resolver: Resolver): Write[] {
  const sf = resolver.source(file);
  if (!sf) return [];
  const out: Write[] = [];
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
  const names = (arg: ts.Expression | undefined, among: Set<string>) =>
    arg ? [...new Set(resolver.valuesOf(arg, file).filter((v) => among.has(v)))] : [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      const called = calledName(n);
      if (called === 'from' && !selected(n))
        for (const name of names(n.arguments[0], WRITTEN)) out.push({ line: lineOf(n), name });
      if (called === 'rpc')
        for (const name of names(n.arguments[0], PERSIST_FUNCTIONS))
          out.push({ line: lineOf(n), name });
    }
    if (isStringy(n)) {
      let up: ts.Node = n.parent;
      while (ts.isParenthesizedExpression(up)) up = up.parent;
      const inner =
        ts.isTemplateSpan(up) ||
        (ts.isBinaryExpression(up) && up.operatorToken.kind === ts.SyntaxKind.PlusToken);
      if (!inner) {
        const seen = new Set<string>();
        for (const text of resolver.valuesOf(n, file))
          for (const w of sqlWrites(text, lineOf(n)))
            if (!seen.has(w.name) && seen.add(w.name)) out.push(w);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const readOrNone: Load = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
};

/** The names `source` writes, as file `file` among `others` (path → text); for the cases below. */
function writesIn(source: string, others: Record<string, string> = {}, file = '/v/x.ts'): string[] {
  const files: Record<string, string> = { ...others, [file]: source };
  return codeWrites(file, new Resolver((f) => files[f])).map((w) => w.name);
}

const ROOT = resolve(__dirname, '../../../../..');
const ROOTS = ['apps/web', 'inngest', 'scripts', 'packages', 'infra'];
const SKIP_DIR = new Set([
  'node_modules',
  '.next',
  '.turbo',
  'dist',
  'coverage',
  '__tests__',
  'test-support',
]);
const CODE = /\.(ts|tsx|js|mjs|cjs)$/;
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const at = join(dir, e.name);
    if (e.isDirectory()) return SKIP_DIR.has(e.name) ? [] : sources(at);
    return (CODE.test(e.name) || e.name.endsWith('.sql')) && !/\.(test|spec)\.[a-z]+$/.test(e.name)
      ? [relative(ROOT, at)]
      : [];
  });
}

describe('the one-writer guard: what counts as a write', () => {
  const TABLES = {
    '/v/tables.ts': `export const FIXES = 'site_fixes';\nexport const OTHER = 'checks';`,
  };
  it.each<[string, string, string[], Record<string, string>?]>([
    ['an insert', `sb.from('changes').insert(rows)`, ['changes']],
    [
      'an upsert over lines',
      `sb\n  .from("page_results")\n  .upsert(rows, { onConflict: 'x' })`,
      ['page_results'],
    ],
    [
      'an update, named by a template',
      'sb.from(`site_fixes`).update({ rank: 1 }).eq("id", x)',
      ['site_fixes'],
    ],
    ['a delete', `sb.from('persist_chunks').delete().eq('check_id', id)`, ['persist_chunks']],
    [
      'a held builder',
      `const t = sb.from('site_fixes');\nawait t.update({ rank: 1 });`,
      ['site_fixes'],
    ],
    [
      'a held builder, upserted later',
      `const q = sb.from('link_edges'); q.upsert(r);`,
      ['link_edges'],
    ],
    [
      'a const in the file',
      `const FIXES = 'site_fixes';\nawait sb.from(FIXES).update(row);`,
      ['site_fixes'],
    ],
    ['a const as const', `const T = 'fix_events' as const; sb.from(T).insert(r);`, ['fix_events']],
    [
      'a const object’s property',
      `const T = { edges: 'link_edges' } as const; sb.from(T.edges).upsert(r);`,
      ['link_edges'],
    ],
    [
      'a const object’s element',
      `const T = { u: 'usage_events' }; sb.from(T['u']).insert(r);`,
      ['usage_events'],
    ],
    ['an element-access call', `sb['from']('usage_events').insert(r)`, ['usage_events']],
    ['an optional chain', `sb?.from('changes')?.insert(r)`, ['changes']],
    [
      'a template over a const',
      'const S = "site"; sb.from(`${S}_fixes`).update(r);',
      ['site_fixes'],
    ],
    ['a concatenation', `sb.from('access_' + 'tests').insert(r)`, ['access_tests']],
    ['either side of a conditional', `sb.from(ok ? 'checks' : 'changes').update(r)`, ['changes']],
    [
      'an imported const',
      `import { FIXES } from './tables';\nsb.from(FIXES).update(r);`,
      ['site_fixes'],
      TABLES,
    ],
    [
      'an imported const, renamed and re-exported',
      `import { T as X } from './index.js';\nsb.from(X).delete();`,
      ['site_fixes'],
      { ...TABLES, '/v/index.ts': `export { FIXES as T } from './tables';` },
    ],
    [
      'a const imported through export *',
      `import { FIXES } from './all';\nconst t = sb.from(FIXES);`,
      ['site_fixes'],
      { ...TABLES, '/v/all.ts': `export * from './tables';` },
    ],
    ['an rpc by name', `await sb.rpc('stage_check_rows', args)`, ['stage_check_rows']],
    [
      'an rpc by a const',
      `const FN = 'persist_built_check'; await sb.rpc(FN, { p });`,
      ['persist_built_check'],
    ],
    [
      'an rpc by an imported const',
      `import { PERSIST_RPC } from './columns';\nawait sb.rpc(PERSIST_RPC, { p });`,
      ['persist_built_check'],
      { '/v/columns.ts': `export const PERSIST_RPC = 'persist_built_check';` },
    ],
    ['SQL inserting', `db.query('INSERT INTO public.link_edges (a) VALUES (1)')`, ['link_edges']],
    [
      'SQL inserting into a quoted name',
      `db.query('insert into "public"."fix_events" (a) select 1')`,
      ['fix_events'],
    ],
    ['SQL over lines', 'db.query(`insert   into\n access_tests (id)`)', ['access_tests']],
    [
      'SQL updating with an alias',
      `db.query('update public.site_fixes f set rank = 1')`,
      ['site_fixes'],
    ],
    ['SQL deleting', `db.query('DELETE FROM usage_events where true')`, ['usage_events']],
    [
      'SQL selecting the persist function',
      `db.query('select public.persist_built_check($1::jsonb)')`,
      ['persist_built_check'],
    ],
    [
      'SQL reading from the stage function',
      `db.query('select * from stage_check_rows($1, $2, $3, $4)')`,
      ['stage_check_rows'],
    ],
    [
      'SQL naming a const',
      'const T = "changes"; db.query(`delete from public.${T} where id = $1`);',
      ['changes'],
    ],
    [
      'SQL split by +',
      `db.query('update public.' + 'measurement_lineages set id = id')`,
      ['measurement_lineages'],
    ],
    ['a read', `sb.from('page_results').select('*').in('check_id', ids)`, []],
    ['a read in parentheses', `const r = (sb.from('changes'))!.select('id');`, []],
    ['a read beside another write', `sb.from('changes').select('*'); other.insert(rows);`, []],
    ['another table', `sb.from('checks').update(row)`, []],
    [
      'a const naming another table',
      `import { OTHER } from './tables'; sb.from(OTHER).update(r);`,
      [],
      TABLES,
    ],
    [
      'a name it cannot work out (not seen)',
      `function f(table: string) { return sb.from(table).update(r); }`,
      [],
    ],
    ['Array.from', `Array.from(rows)`, []],
    ['another rpc', `sb.rpc('claim_check', args)`, []],
    [
      'a longer table name in SQL',
      `db.query('insert into public.changes_archive (a) values (1)')`,
      [],
    ],
    ['a comment', `// sb.from('site_fixes').update(r) and update changes set x = 1`, []],
    [
      'prose naming a function',
      `const s = 'persist_built_check (migration 008) writes the check';`,
      [],
    ],
    ['DDL in a string', `const s = 'drop function public.persist_built_check(jsonb)';`, []],
    [
      'a grant in a string',
      `const s = 'grant select, insert, update, delete on table public.persist_chunks to r';`,
      [],
    ],
  ])('%s: %j writes %j', (_label, source, names, others) => {
    expect(writesIn(source, others)).toEqual(names);
  });

  it.each<[string, string, string[]]>([
    ['an insert', `insert into public.site_fixes (id) values ($1);`, ['site_fixes']],
    [
      'an insert in a comment',
      `-- insert into public.site_fixes (id)\n/* delete from public.changes */ select 1;`,
      [],
    ],
    [
      'the DDL that creates and secures the tables',
      [
        'create table if not exists public.site_fixes (id uuid);',
        'alter table public.changes add column x int;',
        'create index if not exists e on public.link_edges (check_id);',
        'revoke all on table public.fix_events from anon;',
        'grant select, insert, update, delete on table public.persist_chunks to service_role;',
        'create trigger t before update on public.site_fixes for each row execute function f();',
        'drop function if exists public.persist_built_check(jsonb);',
        'alter function public.stage_check_rows(uuid, text, integer, jsonb) owner to postgres;',
        'drop table if exists public.persist_chunks;',
      ].join('\n'),
      [],
    ],
    [
      'an update in a function body',
      'create function f() returns void language sql as $$ update public.usage_events u set billable = false $$;',
      ['usage_events'],
    ],
    [
      'a delete in a CTE',
      'with x as (delete from only public.measurement_lineages returning id) select 1;',
      ['measurement_lineages'],
    ],
    [
      'a PERFORM of the stage function',
      `perform public.stage_check_rows(p, 'link_edges', 0, '[]');`,
      ['stage_check_rows'],
    ],
  ])('in a .sql file, %s writes %j', (_label, sql, names) => {
    expect(sqlFileWrites(sql).map((w) => w.name)).toEqual(names);
  });

  it('counts lines in a .sql file past the comments it blanks', () => {
    expect(sqlFileWrites(`/* one\n two */\n-- three\ndelete from changes;`)).toEqual([
      { line: 4, name: 'changes' },
    ]);
  });
});

describe('the writers in WRITERS are the only code that writes a built check’s rows', () => {
  let files: string[];
  let found: (Write & { file: string })[];
  beforeAll(() => {
    files = ROOTS.flatMap((d) => sources(join(ROOT, d)));
    const resolver = new Resolver(readOrNone);
    found = files.flatMap((f) =>
      (f.endsWith('.sql')
        ? sqlFileWrites(readFileSync(join(ROOT, f), 'utf8'))
        : codeWrites(join(ROOT, f), resolver)
      ).map((w) => ({ file: f, ...w })),
    );
  }, 60_000);

  it('scans the roots: code and SQL in each', () => {
    expect(files.length, 'anti-vacuity: the scan reads files').toBeGreaterThan(900);
    for (const root of ROOTS)
      expect(
        files.some((f) => f.startsWith(`${root}/`)),
        root,
      ).toBe(true);
    expect(files.filter((f) => f.startsWith('infra/supabase/migrations/')).length).toBeGreaterThan(
      40,
    );
    for (const file of Object.keys(WRITERS)) expect(files).toContain(file);
    expect(files.some((f) => /\.(test|spec)\./.test(f) || f.includes('/test-support/'))).toBe(
      false,
    );
  });

  it('finds each writer’s writes, each table and function by name, and nothing else in it', () => {
    expect(found.filter((w) => w.file === WRITER).map((w) => w.name)).toEqual(WRITERS[WRITER]);
    for (const [file, names] of Object.entries(WRITERS))
      expect(new Set(found.filter((w) => w.file === file).map((w) => w.name)), file).toEqual(
        new Set(names),
      );
  });

  it('finds no write in any other file', () => {
    const others = found
      .filter((w) => !Object.hasOwn(WRITERS, w.file))
      .map((w) => `${w.file}:${w.line}: ${w.name}`);
    expect(others).toEqual([]);
  });
});
