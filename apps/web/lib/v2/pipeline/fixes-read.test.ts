/**
 * Issue #571: the audit reads a site's fixes without their packets, and saves them with the packets
 * they had. The site is the recorded one with BIG_SITE_FIXES fixes and 23 MB of packets, in PGlite;
 * the finish and full-render steps run over it with the store production runs (supabasePipelineStore)
 * for the fixes, each answer measured as JSON.
 */
import { isDeepStrictEqual } from 'node:util';
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildCheck, type BuiltCheck } from '@crawlmouse/engine/v2/pipeline';
import type { BatchResult, Fix } from '@crawlmouse/types/v2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CheckRequested } from '../../../../../inngest/check-events';
import { recordedBuild } from '../../../../../packages/engine/fixtures/v2/build/recorded';
import { applyAllMigrations, freshDb } from '../../../__tests__/helpers/pglite-migrations';
import { postgrestOver } from '../../../__tests__/helpers/postgrest-pglite';
import { withCarriedPackets } from './carried-packets';
import { getJson, putJson } from './evidence';
import { pageVantage, persistBuiltCheck } from './persist';
import { fixFromRow } from './rows';
import type { StepDeps } from './steps';
import { finishSteps } from './steps/finish';
import { fullRenderSteps } from './steps/full-render';
import { pathOf } from './steps/stored';
import { supabasePipelineStore, type PipelineStore } from './store';
import {
  BIG_SITE_FIXES,
  BIG_SITE_PACKET_BYTES,
  bigSiteInput,
  jsonBytes,
} from './test-support/grown-built';
import { memoryEvidenceStore } from './test-support/memory-evidence';
import { pglitePersistDb, seedRunning, seedSite } from './test-support/pglite';
import { SECOND, secondAccess, secondCrawl, secondInput } from './test-support/second-check';
import { sqlPipelineStore } from './test-support/sql-store';

const MB = 1024 * 1024;

/** `sb`, with the bytes of each answer's JSON added to `reads` under its table's name. */
function metered(sb: SupabaseClient, reads: { table: string; bytes: number }[]): SupabaseClient {
  const wrap = (table: string, query: object): object =>
    new Proxy(query, {
      get(target, prop) {
        const value: unknown = Reflect.get(target, prop);
        if (typeof value !== 'function') return value;
        if (prop === 'then') {
          return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
            (target as PromiseLike<{ data: unknown }>)
              .then((answer) => {
                reads.push({ table, bytes: jsonBytes(answer.data) });
                return answer;
              })
              .then(resolve, reject);
        }
        return (...args: unknown[]) => wrap(table, value.apply(target, args) as object);
      },
    });
  return {
    from: (table: string) => wrap(table, sb.from(table)),
  } as unknown as SupabaseClient;
}

let db: PGlite;
let first: BuiltCheck;
/** The site's fixes as the first check stored them, packets and all. */
let stored: Fix[];
let event: CheckRequested;
const reads: { table: string; bytes: number }[] = [];
const evidence = memoryEvidenceStore();
let store: PipelineStore;
let deps: StepDeps;

async function storedFixes(): Promise<Fix[]> {
  const { rows } = await db.query<{ row: Record<string, unknown> }>(
    `select to_jsonb(f) as row from public.site_fixes f where f.site_id = $1 order by f.id`,
    [first.check.site_id],
  );
  return rows.map((r) => fixFromRow(r.row));
}

beforeAll(async () => {
  const recorded = recordedBuild();
  db = await freshDb();
  await applyAllMigrations(db);
  await seedSite(db, recorded.site);
  await seedRunning(db, recorded.check);
  const crawled = (recorded.batches as BatchResult[]).flatMap((b) =>
    b.kind === 'crawl' ? b.pages : [],
  );
  const input = bigSiteInput({
    built: buildCheck(recorded),
    vantage: pageVantage(crawled),
    map_path: null,
    read: [],
  });
  // One of the added fixes waits on rendering, so the full render's plan reads its template.
  input.built.fixes[input.built.fixes.length - 1] = {
    ...input.built.fixes.at(-1)!,
    type: 'client_rendered_template',
    section: 'without_js',
    template_key: '/products/{slug}',
  };
  first = input.built;
  await persistBuiltCheck(pglitePersistDb(db), input);
  stored = await storedFixes();

  // The second check, running, with its seeds and batches stored as its earlier steps leave them.
  const { check } = secondInput(first);
  await seedRunning(db, check);
  const sql = sqlPipelineStore(db);
  const { fixes, packets } = supabasePipelineStore(metered(postgrestOver(db), reads));
  store = { ...sql, fixes, packets };
  event = {
    checkId: SECOND,
    siteId: check.site_id,
    accountId: null,
    host: recorded.site.host,
    homepageUrl: recorded.homepage_url,
    trigger: check.trigger,
    pageCap: check.page_cap,
  };
  await putJson(evidence, pathOf(event, 'seeds'), recorded.seeds);
  for (const [k, b] of [...secondCrawl(), ...secondAccess()].entries()) {
    const path = pathOf(event, `batch-${k + 1}`);
    await putJson(evidence, path, b);
    await store.upsertBatch({
      check_id: SECOND,
      batch: k + 1,
      kind: b.kind,
      nonce: 'n'.repeat(24),
      posted_at: check.started_at,
      summary: { urls: 1, max_seconds: 60 },
    });
    await store.endBatch(SECOND, k + 1, {
      status: 'done',
      finished_at: check.started_at,
      summary: {},
      result_path: path,
    });
  }
  deps = {
    store,
    evidence,
    persistDb: pglitePersistDb(db),
    now: () => Date.parse(check.finished_at),
    env: { VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40) },
  } as unknown as StepDeps;
}, 300_000);
afterAll(async () => {
  await db?.close();
});

/** Each read of the site's fixes since the last call, in bytes; none is above 1 MB. */
function boundedReads(): number[] {
  const bytes = reads.splice(0).map((r) => {
    expect(r.table).toBe('site_fixes');
    return r.bytes;
  });
  expect(bytes.length).toBeGreaterThan(0);
  expect(Math.max(...bytes)).toBeLessThanOrEqual(MB);
  return bytes;
}

/**
 * The first few fixes of `got` that are not `want`'s in the same place, as "id: fields". Named rather
 * than compared with toEqual, whose printed difference over 23 MB of packets does not finish.
 */
function differing(got: readonly Fix[], want: readonly Fix[]): string[] {
  expect(got.length).toBe(want.length);
  return got
    .flatMap((g, i) => {
      const w = JSON.parse(JSON.stringify(want[i])) as Fix;
      const fields = (Object.keys(w) as (keyof Fix)[]).filter(
        (k) => !isDeepStrictEqual(g[k], w[k]),
      );
      return fields.length === 0 ? [] : [`${g.id}: ${fields.join(', ')}`];
    })
    .slice(0, 5);
}

describe('a site of 3,000 fixes, read by the audit (issue #571)', () => {
  it('reads every field of every fix but its packet, no read above 1 MB', async () => {
    expect(stored.length).toBe(BIG_SITE_FIXES);
    expect(stored.length).toBeGreaterThanOrEqual(3_000);
    expect(stored.reduce((n, f) => n + jsonBytes(f.packet), 0)).toBeGreaterThanOrEqual(
      BIG_SITE_PACKET_BYTES,
    );
    const read = await store.fixes(event.siteId);
    expect(
      differing(
        read,
        stored.map((f) => ({ ...f, packet: null })),
      ),
    ).toEqual([]);
    boundedReads();
  });

  it('gives the full render the plan it has from the whole fixes', async () => {
    const path = pathOf(event, 'render-full-progress');
    await putJson(evidence, pathOf(event, 'render'), {
      pages: [],
      browser_ms: 0,
      settle_failed: false,
    });
    await fullRenderSteps({ ...deps, store: { ...store, fixes: async () => stored } }).plan(event);
    const whole = (await getJson(evidence, path)) as { openFixTemplates: string[] };
    expect(whole.openFixTemplates.length).toBeGreaterThan(0); // the fixes do shape the plan
    await fullRenderSteps(deps).plan(event);
    expect(await getJson(evidence, path)).toEqual(whole);
    boundedReads();
  });

  it('saves the check as built from the whole fixes: a fix it did not find keeps its packet', async () => {
    await putJson(evidence, pathOf(event, 'render'), null);
    const { build, persist } = finishSteps(deps);
    const startedAt = Date.parse(secondInput(first).check.started_at);
    await build(event, {
      startedAt,
      pageCap: event.pageCap,
      crawlFrom: startedAt,
      pagesCrawled: 0,
      linksFound: 0,
      release: null,
      busyMs: 0,
      busyBeforeCrawlMs: 0,
      waitingSince: null,
      discovered: null,
    });
    const { built } = (await getJson(evidence, pathOf(event, 'built'))) as { built: BuiltCheck };
    boundedReads();

    const whole = buildCheck(secondInput(first));
    expect(differing(built.fixes, whole.fixes)).toEqual([]);

    expect(await persist(event)).toEqual({ written: true, next: null });
    const after = new Map((await storedFixes()).map((f) => [f.id, f]));
    const carried = stored.filter((f) => {
      const now = after.get(f.id)!;
      return now.last_state !== 'detected' || now.last_measured_check_id !== SECOND;
    });
    expect(carried.length).toBeGreaterThanOrEqual(3_000);
    const lost = carried.filter((f) => !isDeepStrictEqual(after.get(f.id)!.packet, f.packet));
    expect(lost.length).toBe(0);
  }, 180_000);
});

describe('withCarriedPackets', () => {
  it('throws for a carried fix that has no row, rather than let it be saved without a packet', async () => {
    const fix = stored.find((f) => f.packet !== null)!;
    await expect(
      withCarriedPackets({ packets: async () => new Map() }, SECOND, [{ ...fix, packet: null }]),
    ).rejects.toThrow(`carried packets: fix ${fix.id} has no row`);
  });

  it('keeps the packet the build wrote for a fix it found, null included', async () => {
    const asked: string[][] = [];
    const found: Fix = {
      ...stored.find((f) => f.last_state === 'detected')!,
      last_measured_check_id: SECOND,
      packet: null,
    };
    const packets = async (ids: readonly string[]) => {
      asked.push([...ids]);
      return new Map();
    };
    expect(await withCarriedPackets({ packets }, SECOND, [found])).toEqual([found]);
    expect(asked).toEqual([[]]);
  });
});
