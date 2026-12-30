import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Capture } from './events';
import { fixState, markDone, type MarkDoneDeps } from './fixes';
import { supabaseFixesStore } from './fixes-store';
import { clients, fixWorld, makePro, type FixWorld } from './test-support/fix-world';

/**
 * GET /api/fixes/[id]/state once membership is established (note 023): the fix page's state line,
 * read from the fix, its events and the site's checks, which an open page asks for again while a
 * re-check runs. Over PGlite through the PostgREST stand-in, as fixes.test.ts.
 */

let fw: FixWorld;
let db: PGlite;
beforeAll(async () => {
  fw = await fixWorld();
}, 120_000);
afterAll(async () => {
  await fw?.db.close();
});
beforeEach(async () => {
  db = (await fw.db.clone()) as PGlite;
});
afterEach(async () => {
  await db.close();
});

function deps(userId: string): MarkDoneDeps {
  const { session, admin } = clients(db, userId);
  return {
    session,
    store: supabaseFixesStore(admin),
    capture: (async () => {}) as Capture,
    now: () => new Date(),
    requestRecheck: async () => ({ queued: true, checkId: randomUUID(), created: true }),
  };
}

const read = async (
  userId: string,
  fixId: string,
  check: string | null = null,
  zone: string | null = null,
) => {
  const res = await fixState(deps(userId), { fixId, userId }, check, zone);
  return [res.status, await res.json()];
};

/** A finished check of site1, and its run in whole minutes, worked out here from its row. */
async function finishedCheck(): Promise<{ id: string; minutes: number }> {
  const { rows } = await db.query<{ id: string; ms: number }>(
    `select id, extract(epoch from finished_at - coalesce(started_at, queued_at)) * 1000 as ms
       from public.checks where site_id = $1 and finished_at is not null
      order by finished_at desc limit 1`,
    [fw.w.site1],
  );
  return { id: rows[0]!.id, minutes: Math.max(1, Math.round(Number(rows[0]!.ms) / 60_000)) };
}

/** A fix re-check of site1 queued now, in `status`, copied from one of its checks. */
async function recheckOf(status: string): Promise<string> {
  const id = randomUUID();
  // Every stored column but the generated ones (check_month), copied from a check of site1.
  const { rows } = await db.query<{ column_name: string }>(
    `select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'checks' and is_generated = 'NEVER'`,
  );
  const cols = rows.map((r) => `"${r.column_name}"`).join(', ');
  await db.query(
    `insert into public.checks (${cols})
       select ${cols} from jsonb_populate_record(null::public.checks,
         (select to_jsonb(c) from public.checks c where c.site_id = $3 limit 1)
           || jsonb_build_object('id', $1::uuid, 'trigger', 'fix_recheck', 'status', $2::text,
                                 'queued_at', now())
           -- A check that has not ended carries no result (the checks_* constraints).
           || case when $2 in ('finished', 'partial') then '{}'::jsonb
                   else jsonb_build_object('finished_at', null,
                          'coverage', null, 'technical_seo', null, 'ai_readability', null,
                          'lineage_id', null,
                          'started_at', case when $2 = 'running' then now() end,
                          'progress', case when $2 = 'running' then '{}'::jsonb end) end)`,
    [id, status, fw.w.site1],
  );
  return id;
}

describe('fixState', () => {
  it('a fix never marked: no line, and it can be marked', async () => {
    expect(await read(fw.w.ownerId, fw.ranked[0]!)).toEqual([200, { state: null, markable: true }]);
  });

  it('marked, its re-check running: the line with the time of the check named, a link, running', async () => {
    const fix = fw.ranked[0]!;
    expect(
      (await markDone(deps(fw.w.ownerId), { fixId: fix, userId: fw.w.ownerId }, 'json')).status,
    ).toBe(200);
    const recheck = await recheckOf('running');
    const check = await finishedCheck();
    expect(await read(fw.w.scopedUserId, fix, check.id)).toEqual([
      200,
      {
        state: {
          line: `Marked done. Re-check running: it takes about ${check.minutes} ${check.minutes === 1 ? 'minute' : 'minutes'}, as long as this check took.`,
          link: { label: 'Watch the re-check', href: `/audit/${recheck}` },
          running: true,
        },
        markable: false,
      },
    ]);
  });

  it('the time comes only from a check of the fix’s own site: another id states none', async () => {
    const fix = fw.ranked[0]!;
    await markDone(deps(fw.w.ownerId), { fixId: fix, userId: fw.w.ownerId }, 'json');
    await recheckOf('queued');
    const [, body] = await read(fw.w.ownerId, fix, randomUUID());
    expect(body.state.line).toBe('Marked done. Re-check running.');
  });

  it('once the re-check has ended and reopened the fix: still open, not running, markable again', async () => {
    const fix = fw.ranked[0]!;
    await markDone(deps(fw.w.ownerId), { fixId: fix, userId: fw.w.ownerId }, 'json');
    const recheck = await recheckOf('finished');
    const ended = '2026-12-02T14:26:24.842Z';
    await db.query(`update public.site_fixes set status = 'reopened' where id = $1`, [fix]);
    await db.query(
      `insert into public.fix_events (fix_id, kind, check_id, at) values ($1, 'reopened', $2, $3)`,
      [fix, recheck, ended],
    );
    expect(await read(fw.w.ownerId, fix)).toEqual([
      200,
      {
        state: {
          line: 'Still open: the re-check of 2 Dec, 14:26 UTC found it again.',
          link: null,
          running: false,
        },
        markable: true,
      },
    ]);
    // The page names the zone it shows its times in (#653); a name nobody knows reads as UTC.
    const line = async (zone: string) =>
      (await read(fw.w.ownerId, fix, null, zone))[1].state.line as string;
    expect(await line('America/Indiana/Indianapolis')).toBe(
      'Still open: the re-check of 2 Dec, 09:26 EST found it again.',
    );
    expect(await line('Mars/Olympus')).toBe(
      'Still open: the re-check of 2 Dec, 14:26 UTC found it again.',
    );
  });

  it('marked with no re-check after it: says the next check verifies it, not running', async () => {
    const fix = fw.ranked[0]!;
    await markDone(deps(fw.w.ownerId), { fixId: fix, userId: fw.w.ownerId }, 'json');
    const [, body] = await read(fw.w.ownerId, fix);
    expect(body).toEqual({
      state: {
        line: 'Marked done. No re-check is running now; the site’s next check will verify it.',
        link: null,
        running: false,
      },
      markable: false,
    });
  });

  it('402 fixesVisible for a fix Free does not open, which Pro reads', async () => {
    expect(await read(fw.w.ownerId, fw.ranked[3]!)).toEqual([
      402,
      { code: 'upgrade_required', gate: 'fixesVisible' },
    ]);
    await makePro(db, fw.w.accountId);
    expect((await read(fw.w.ownerId, fw.ranked[3]!))[0]).toBe(200);
  });

  it('404 for a caller with no seat on the fix’s account, and for a removed site', async () => {
    expect(await read(fw.stranger.ownerId, fw.ranked[0]!)).toEqual([404, { code: 'not_found' }]);
    await db.query(`update public.sites set removed_at = now() where id = $1`, [fw.w.site1]);
    expect(await read(fw.w.ownerId, fw.ranked[0]!)).toEqual([404, { code: 'not_found' }]);
  });
});
