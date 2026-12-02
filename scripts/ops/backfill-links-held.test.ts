/**
 * scripts/ops/backfill-links-held.ts on a migrated database holding a persisted check whose count was
 * not kept (as every check built before #259): it counts what the audit page counts today, stores it
 * only with --yes, and a second run stores nothing.
 */
import type { PGlite } from '@electric-sql/pglite';
import { buildCheck, type BuiltCheck } from '@crawlmouse/engine/v2/pipeline';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedBuild } from '../../packages/engine/fixtures/v2/build/recorded';
import { pageVantage, persistBuiltCheck } from '../../apps/web/lib/v2/pipeline/persist';
import {
  pglitePersistDb,
  seedRunningCheck,
} from '../../apps/web/lib/v2/pipeline/test-support/pglite';
import { linksNotAllHeld } from '../../apps/web/lib/v2/view/segment/links-facts';
import { migratedDb, pgliteDb } from '../db/test-support';
import { backfill } from './backfill-links-held';

let base: PGlite;
let db: PGlite;
let built: BuiltCheck;
const CHECK = () => built.check.id;

beforeAll(async () => {
  built = buildCheck(recordedBuild());
  base = await migratedDb();
}, 120_000);
beforeEach(async () => {
  db = (await base.clone()) as PGlite;
  const input = recordedBuild();
  await seedRunningCheck(db, input.site, input.check);
  const crawl = (input.batches as Array<{ kind: string; pages?: unknown[] }>).flatMap((b) =>
    b.kind === 'crawl' ? (b.pages ?? []) : [],
  );
  await persistBuiltCheck(pglitePersistDb(db), {
    built,
    vantage: pageVantage(crawl as never),
    map_path: null,
    read: [],
  });
  // A check built before the count was kept: no key, and some pages whose links the record lacks.
  await db.query(
    `update public.checks set coverage = coverage - 'links_not_all_held' where id = $1`,
    [CHECK()],
  );
  await db.query(
    `delete from public.link_edges where check_id = $1
       and from_url in (select from_url from public.link_edges where check_id = $1 limit 3)`,
    [CHECK()],
  );
});
afterEach(async () => db.close());

/** What the audit page counts today for this check: the view's own rule over the stored rows. */
async function viewCount(): Promise<number> {
  const pages = await db.query(
    `select url, final_url, status_code, is_html, links_read, links_out from public.page_results where check_id = $1`,
    [CHECK()],
  );
  const edges = await db.query(
    `select from_url, to_url from public.link_edges where check_id = $1`,
    [CHECK()],
  );
  return linksNotAllHeld(pages.rows as never, edges.rows as never).length;
}
const stored = async () =>
  (
    await db.query<{ v: unknown }>(
      `select coverage -> 'links_not_all_held' as v from public.checks where id = $1`,
      [CHECK()],
    )
  ).rows[0]!.v;

describe('backfill-links-held', () => {
  it('a dry run counts what the page counts today, and stores nothing', async () => {
    const expected = await viewCount();
    expect(expected).toBeGreaterThan(0);
    const rows = await backfill(pgliteDb(db), { write: false });
    expect(rows).toEqual([
      expect.objectContaining({ checkId: CHECK(), count: expected, written: false }),
    ]);
    expect(await stored()).toBeNull();
  });

  it('--yes stores it on the check, and a second run finds nothing to do', async () => {
    const expected = await viewCount();
    const first = await backfill(pgliteDb(db), { write: true });
    expect(first).toEqual([
      expect.objectContaining({ checkId: CHECK(), count: expected, written: true }),
    ]);
    expect(await stored()).toBe(expected);
    expect(await backfill(pgliteDb(db), { write: true })).toEqual([]);
  });

  it('a count stored between its read and its write is left as it is: the write is guarded', async () => {
    const inner = pgliteDb(db);
    // Another run stores 7 just before this one's update reaches the database.
    const racing = {
      ...inner,
      async query<T extends Record<string, unknown>>(text: string, params?: readonly unknown[]) {
        if (/^\s*update public\.checks/.test(text))
          await db.query(
            `update public.checks set coverage = jsonb_set(coverage, '{links_not_all_held}', '7') where id = $1`,
            [CHECK()],
          );
        return inner.query<T>(text, params);
      },
    };
    const rows = await backfill(racing, { write: true });
    expect(rows).toEqual([expect.objectContaining({ checkId: CHECK(), written: false })]);
    expect(await stored()).toBe(7);
  });
});
