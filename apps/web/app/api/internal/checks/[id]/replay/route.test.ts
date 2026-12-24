import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import {
  adminOver,
  keptSite,
  person,
  sessionOver,
  type Person,
} from '@/lib/v2/account/sites-test-support';
import { failedCheckOf, operatorPerson, recordLines } from '@/lib/v2/ops/console-test-support';
import { otherCheck } from '@/lib/v2/pipeline/test-support/failed-save';

// POST /api/internal/checks/[id]/replay (issue #492). The session and service-role clients are the
// PostgREST stand-in over PGlite with every migration applied, so is_operator and the reads of the
// check and its site's other checks run for real; Inngest's send is a fake. What the replay then does
// is lib/v2/pipeline/steps/persist-wiring.test.ts and scripts/db/persist-large-result.test.ts.

const h = vi.hoisted(() => ({
  log: [] as string[],
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  send: vi.fn(async (_e: unknown) => undefined),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => {
    h.log.push('supabaseServer');
    return sessionOver(h.db, h.user);
  },
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    h.log.push('supabaseAdmin');
    return adminOver(h.db);
  },
}));
vi.mock('../../../../../../../../inngest/client', () => ({ inngest: { send: h.send } }));

import { POST } from './route';

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
let info: { mock: { calls: unknown[][] }; mockRestore(): void };
beforeEach(() => {
  h.log.length = 0;
  h.user = null;
  h.send.mockClear();
  vi.stubEnv('V2_PIPELINE', '1');
  info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  info.mockRestore();
});

const as = (p: Person | null) => {
  h.user = p && { id: p.id, email: p.email };
};

const replay = (id: string) =>
  POST(
    new Request(`https://crawlmouse.com/api/internal/checks/${id}/replay`, {
      method: 'POST',
      headers: { origin: 'https://crawlmouse.com' },
    }),
    { params: Promise.resolve({ id }) },
  );

/** A check of `siteId` that failed persist_failed, queued three hours ago. */
async function failedSaveOf(siteId: string): Promise<string> {
  const id = await failedCheckOf(h.db, siteId);
  await h.db.query(`update public.checks set failure_reason = 'persist_failed' where id = $1`, [
    id,
  ]);
  return id;
}

async function world() {
  const owner = await person(h.db, 'owner');
  const site = await keptSite(h.db, owner.accountId);
  return { owner, site, failed: await failedSaveOf(site.id) };
}

const rowOf = async (id: string) =>
  (
    await h.db.query<{ row: unknown }>(
      `select to_jsonb(c) as row from public.checks c where id = $1`,
      [id],
    )
  ).rows[0]!.row;

describe('anyone but an operator gets 404, and nothing is read', () => {
  it.each(['signed out', 'signed in', 'a member of the account'] as const)('%s', async (who) => {
    const { owner, failed } = await world();
    as(who === 'signed out' ? null : who === 'signed in' ? await person(h.db, 'x') : owner);
    const before = await rowOf(failed);
    const res = await replay(failed);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ code: 'not_found' });
    expect(h.log).not.toContain('supabaseAdmin');
    expect(h.send).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
    expect(await rowOf(failed)).toEqual(before);
  });
});

describe("an operator's replay", () => {
  it('asks for the replay, by the check’s id alone, and changes nothing itself', async () => {
    const op = await operatorPerson(h.db);
    const { failed } = await world();
    as(op);
    const before = await rowOf(failed);
    const lines = (await recordLines(h.db)).length;
    const res = await replay(failed);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ code: 'replay_requested' });
    expect(h.send.mock.calls).toEqual([
      [{ name: 'check.replay.requested', data: { checkId: failed } }],
    ]);
    expect(await rowOf(failed)).toEqual(before);
    // The request is a log line, with ids only; the operators' record has no action for it.
    expect(info.mock.calls.map(([line]) => JSON.parse(line as string) as unknown)).toEqual([
      { event: 'ops.check_replay_requested', operatorId: op.id, checkId: failed },
    ]);
    expect((await recordLines(h.db)).length).toBe(lines);
  });

  it('takes a check of a site no account keeps', async () => {
    as(await operatorPerson(h.db));
    const { rows } = await h.db.query<{ id: string }>(
      `insert into public.sites (host) values ($1) returning id`,
      [`anon-${randomUUID()}.test`],
    );
    const failed = await failedSaveOf(rows[0]!.id);
    expect((await replay(failed)).status).toBe(202);
    expect(h.send).toHaveBeenCalledOnce();
  });

  const refused = async (id: string, status: number, code: string) => {
    const before = await rowOf(id);
    const res = await replay(id);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ code });
    expect(h.send).not.toHaveBeenCalled();
    expect(await rowOf(id)).toEqual(before);
  };

  it('refuses a check that failed for another reason', async () => {
    as(await operatorPerson(h.db));
    const { site } = await world();
    await refused(await failedCheckOf(h.db, site.id), 409, 'not_persist_failed');
  });

  it.each([
    ['running', 'site_busy'],
    ['finished', 'newer_result'],
    ['partial', 'newer_result'],
  ] as const)('refuses when the site has a %s check since', async (status, code) => {
    as(await operatorPerson(h.db));
    const { site, failed } = await world();
    await otherCheck(h.db, site.id, failed, status, 60);
    await refused(failed, 409, code);
  });

  it('takes a check whose site has an older result, or whose newer one is another site’s', async () => {
    as(await operatorPerson(h.db));
    const { site, failed } = await world();
    const other = await world();
    await otherCheck(h.db, site.id, failed, 'finished', -60);
    await otherCheck(h.db, other.site.id, failed, 'finished', 60);
    expect((await replay(failed)).status).toBe(202);
  });

  it('answers 503 while the pipeline is off, when nothing would run the replay', async () => {
    as(await operatorPerson(h.db));
    const { failed } = await world();
    vi.stubEnv('V2_PIPELINE', '');
    await refused(failed, 503, 'unavailable');
  });

  it('answers 404 for an id that is malformed or names no check', async () => {
    as(await operatorPerson(h.db));
    expect((await replay('not-an-id')).status).toBe(404);
    expect((await replay(randomUUID())).status).toBe(404);
    expect(h.send).not.toHaveBeenCalled();
  });
});
