/**
 * What the signed-in Audit overview (`/audit/[id]/overview`) asks of Supabase: how many calls, in how
 * many sequential rounds, by who reads it; and that a caller it refuses starts no read of the audit.
 *
 * The route is the live one, its metadata and its page in one request, over PGlite with every
 * migration applied: the session's client reads as its signed-in user, so row security answers, and
 * React's own per-request `cache()` runs. The work the page leaves for after its response is run and
 * counted as well. The rounds are `helpers/round-meter.ts`'s. The middleware's session refresh is
 * another client and is not counted.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { PGlite } from '@electric-sql/pglite';
import type { ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordedBuild } from '../../../../packages/engine/fixtures/v2/build/recorded';
import { RoundMeter, type Sent } from '../helpers/round-meter';
import { inRequest } from '../helpers/request-scope';

interface Req {
  user: { id: string; email: string } | null;
  meter: RoundMeter;
  after: (() => unknown)[];
}
let db: PGlite;
/** The stored evidence, by path. */
const h = vi.hoisted(() => ({ objects: new Map<string, Uint8Array>(), captured: [] as unknown[] }));
const requests = new AsyncLocalStorage<Req>();
function current(): Req {
  const r = requests.getStore();
  if (!r) throw new Error('read outside a request');
  return r;
}

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  cache: (await import('../helpers/request-scope')).cache,
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [], get: () => undefined }),
  headers: async () => new Headers({ cookie: 'a=b', 'user-agent': 'UA' }),
}));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (work: () => unknown) => void current().after.push(work),
}));
vi.mock('@supabase/ssr', async () => {
  const { postgrestOver } = await import('../helpers/postgrest-pglite');
  const { meteredClient } = await import('../helpers/round-meter');
  return {
    // As a real client does, it keeps the session it was made with.
    createServerClient: () => {
      const { user, meter } = current();
      return {
        ...meteredClient(
          postgrestOver(db, user ? { as: { userId: user.id } } : {}),
          '',
          () => meter,
        ),
        auth: {
          getUser: () => meter.track('getUser', async () => ({ data: { user }, error: null })),
        },
      };
    },
  };
});
vi.mock('@/lib/supabase/admin', async () => {
  const { postgrestOver } = await import('../helpers/postgrest-pglite');
  const { meteredClient } = await import('../helpers/round-meter');
  const storage = {
    from: () => ({
      download: (path: string) =>
        current().meter.track('download', async () => {
          const bytes = h.objects.get(path);
          return bytes
            ? { data: new Blob([new Uint8Array(bytes)]), error: null }
            : { data: null, error: { message: 'Object not found' } };
        }),
    }),
  };
  return {
    supabaseAdmin: () => ({
      ...meteredClient(postgrestOver(db), 'admin ', () => current().meter),
      storage,
    }),
  };
});
vi.mock('@/lib/analytics-server', async (original) => ({
  ...(await original<typeof import('@/lib/analytics-server')>()),
  captureServerEvent: async (_cookie: string | null, event: unknown) => void h.captured.push(event),
}));

import AuditOverviewPage, { generateMetadata } from '@/app/audit/[id]/overview/page';
import { GATES } from '@/lib/entitlement-v2';
import {
  addSeat,
  keptSite,
  makePaid,
  person,
  removeSeat,
  type Person,
} from '@/lib/v2/account/sites-test-support';
import { loadCheckParts, supabaseCheckReader, withSiteHistory } from '@/lib/v2/pipeline/load';
import { loadCheckFor, storedDrawing } from '@/lib/v2/pipeline/load-for';
import type { CheckRead } from '@/lib/v2/pipeline/public';
import {
  FIRST,
  SECOND,
  keepSite,
  persistBuild,
  publicDeps,
  secondInput,
} from '@/lib/v2/pipeline/test-support/public-checks';
import { pgliteCheckReader } from '@/lib/v2/pipeline/test-support/pglite';
import type { EvidenceStore } from '@/lib/v2/pipeline/types';
import { applyAllMigrations, freshDb } from '../helpers/pglite-migrations';
import { postgrestOver } from '../helpers/postgrest-pglite';

let owner: Person;
let scoped: Person;
let stranger: Person;
let siteId: string;

const evidence: EvidenceStore = {
  put: async (path, bytes) => void h.objects.set(path, bytes),
  get: async (path) => h.objects.get(path)!,
  remove: async (paths) => paths.forEach((p) => h.objects.delete(p)),
};

/** The recorded site and its re-check, which proves a fix, kept by a Free account. */
beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
  // A date column (1082) answers as PostgREST puts it on the wire: the date alone.
  (db as unknown as { parsers: Record<number, (v: string) => unknown> }).parsers[1082] = (v) => v;
  owner = await person(db, 'owner');
  scoped = await person(db, 'scoped');
  stranger = await person(db, 'stranger');
  const first = await persistBuild(db, evidence, recordedBuild());
  await persistBuild(db, evidence, secondInput(first), { siteSeeded: true });
  siteId = first.check.site_id;
  await keepSite(db, siteId, owner.accountId);
  await addSeat(db, owner.accountId, scoped, 'developer', [siteId]);
}, 300_000);
afterAll(async () => {
  await db?.close();
});
beforeEach(() => {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  h.captured.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

/** Runs `render` as one request of `who`'s, then what it left for after the response. */
async function request<T>(who: Person | null, render: () => Promise<T>) {
  const r: Req = {
    user: who && { id: who.id, email: who.email },
    meter: new RoundMeter(),
    after: [],
  };
  let out: T | null = null;
  let error: unknown = null;
  try {
    out = await requests.run(r, () => inRequest(render));
  } catch (thrown) {
    error = thrown;
  }
  await requests.run(r, async () => {
    for (const work of r.after) await work();
  });
  return { out, error, sent: r.meter.sent, rounds: r.meter.rounds, byName: r.meter.byName };
}

/** The route as Next renders it: its metadata beside its page. */
const overview = (id: string) => () => {
  const params = Promise.resolve({ id });
  return Promise.all([generateMetadata({ params }), AuditOverviewPage({ params })]);
};

const LATER: readonly [string, string] = ['the latest audit', SECOND];
const EARLIER: readonly [string, string] = ['an earlier audit', FIRST];
const tierIs = (tier: 'free' | 'pro' | 'agency') =>
  tier === 'free' ? Promise.resolve() : makePaid(db, owner.accountId, tier);

/**
 * Before the reads were started together (2026-12-30, the same harness on f8c42808c), the last two
 * rounds being the ones after the response: an owner on each plan made 44 calls in 17 rounds for the
 * latest audit and 46 in 19 for an earlier one, and the scoped seat 48 in 17 and 50 in 19.
 */
describe('the overview’s calls and rounds, by who reads it', () => {
  const READERS: [string, 'free' | 'pro' | 'agency', () => Person][] = [
    ['Free owner', 'free', () => owner],
    ['Pro owner', 'pro', () => owner],
    ['Agency owner', 'agency', () => owner],
    // On two accounts, their own among them, so the seat they act in is looked up (`landingSeat`).
    ['scoped seat', 'agency', () => scoped],
  ];

  it.each(READERS)('%s', async (_name, tier, who) => {
    await tierIs(tier);
    const more = who() === scoped ? 4 : 0;
    for (const [[name, id], calls, rounds] of [
      [LATER, 23, 5],
      [EARLIER, 24, 7],
    ] as const) {
      const got = await request(who(), overview(id));
      expect(got.error, name).toBeNull();
      expect({ calls: got.sent.length, rounds: got.rounds }, name).toEqual({
        calls: calls + more,
        rounds,
      });
      // What the page is given is what each read alone, one after another, gives.
      const [, page] = got.out as unknown as [unknown, ReactElement<{ read: CheckRead }>];
      expect(page.props.read, name).toEqual(await oneByOne(id, tier));
      // Every audit read, Storage's included, was sent after the membership answer.
      const membership = got.sent.find((s) => s.name === 'sites')!;
      const audit = got.sent.filter(isAuditRead);
      expect(audit.length).toBeGreaterThan(10);
      for (const s of audit) expect(s.round, s.name).toBeGreaterThan(membership.round);
    }
  });

  it('an Agency owner’s render asks for each thing once', async () => {
    const { byName, sent } = await request(owner, overview(SECOND));
    expect(byName).toEqual({
      getUser: 1,
      // The viewer's seats, and the theme's with its account's time zone (session-theme.ts).
      seats: 2,
      accounts: 1,
      // Membership, by the caller's own role; the service role's read is of the row.
      sites: 1,
      'admin sites': 1,
      // The check's own row, then its site's checks.
      'admin checks': 2,
      'admin accounts': 1,
      'admin page_results': 1,
      'admin access_tests': 1,
      'admin changes': 1,
      'admin report_schedules': 1,
      'admin usage_events': 1,
      'admin measurement_lineages': 1,
      // One edge at all, then the edges into error pages.
      'admin link_edges': 2,
      // The live fixes, which fixes have a packet, the lead's packet, and the fixes proven here.
      'admin site_fixes': 4,
      'admin fix_events': 1,
      download: 1,
    });
    // The drawing is not waited for by anything, so it is asked for with the first audit reads.
    const first = Math.min(...sent.filter(isAuditRead).map((s) => s.round));
    expect(sent.find((s) => s.name === 'download')!.round).toBe(first);
  });

  it('the report event names the keeping account, with no read of its own', async () => {
    const { sent } = await request(owner, overview(SECOND));
    expect(h.captured).toEqual([
      expect.objectContaining({ event: 'report_viewed', accountId: owner.accountId }),
    ]);
    // The rounds pinned above hold what runs after the response.
    expect(sent.filter((s) => s.name === 'admin checks')).toHaveLength(2);
  });
});

/** Reads that hold what an audit found: all but the check's row and its site's, which decide access. */
const isAuditRead = (s: Sent): boolean =>
  s.name === 'download' ||
  (s.name.startsWith('admin ') &&
    !['admin checks', 'admin sites', 'admin users'].includes(s.name)) ||
  (s.name === 'admin checks' && s.round > 2);

/**
 * What the overview is given of check `id`, put together from reads made one after another, none
 * handed to the next: the check and its site are read again by `loadCheckParts`.
 */
async function oneByOne(id: string, tier: 'free' | 'pro' | 'agency'): Promise<CheckRead> {
  const read = supabaseCheckReader(postgrestOver(db));
  const { dataset, packeted } = await loadCheckParts(read, id, 'overview', 'overview');
  const siteChecks = await read.rows('checks', 'site_id', [siteId]);
  const [own] = await read.rows('checks', 'id', [id]);
  return {
    state: 'ready',
    checkId: id,
    host: 'built-site.test',
    kept: true,
    plan: tier === 'free' ? 'free' : 'pro',
    competitors: GATES[tier].competitorsPerSite,
    dataset: withSiteHistory(dataset, id, siteChecks),
    map: await storedDrawing(evidence, own!.map_path as string),
    packeted: packeted!,
  };
}

describe('a caller the overview refuses starts no read of the audit', () => {
  const NOT_FOUND = { digest: expect.stringMatching(/404/) };
  /** The check's row and its site's, once each, and the caller's own membership answer. */
  const DECIDING = (signedIn: boolean) => ({
    'admin checks': 1,
    'admin sites': 1,
    ...(signedIn && { sites: 1 }),
  });
  const ofAudit = (byName: Record<string, number>) =>
    Object.fromEntries(
      Object.entries(byName).filter(([n]) => /^(admin (?!users)|download|sites)/.test(n)),
    );

  it('a stranger, a visitor, a removed seat and a seat scoped to another site', async () => {
    const gone = await person(db, 'gone');
    await removeSeat(db, await addSeat(db, owner.accountId, gone, 'account_manager'));
    const elsewhere = await person(db, 'elsewhere');
    const other = await keptSite(db, owner.accountId);
    await addSeat(db, owner.accountId, elsewhere, 'developer', [other.id]);
    for (const [who, person_] of [
      ['stranger', stranger],
      ['visitor', null],
      ['removed', gone],
    ] as const) {
      const got = await request(person_, overview(SECOND));
      expect(got.error, who).toMatchObject(NOT_FOUND);
      expect(ofAudit(got.byName), who).toEqual(DECIDING(person_ !== null));
      expect(h.captured, who).toEqual([]);
    }
    // Two seats: which one they act in is looked up with a read of their own site besides.
    const got = await request(elsewhere, overview(SECOND));
    expect(got.error).toMatchObject(NOT_FOUND);
    expect(got.sent.filter(isAuditRead)).toEqual([]);
    expect(ofAudit(got.byName)).toEqual({ ...DECIDING(true), sites: 2 });
  });

  it('a membership read that fails is thrown, with nothing of the audit asked for', async () => {
    const asked: string[] = [];
    const read = pgliteCheckReader(db);
    const deps = {
      ...publicDeps(db, Date.now),
      read: {
        rows: (...a: Parameters<typeof read.rows>) => {
          asked.push(`${a[0]}.${a[1]}`);
          return read.rows(...a);
        },
      },
      // Recorded, not only refused: a drawing that cannot be read is no error (`storedDrawing`).
      evidence: {
        get: async () => {
          asked.push('download');
          throw new Error('no object');
        },
      },
      isMember: async () => Promise.reject(new Error('membership failed')),
      planOf: async () => Promise.reject(new Error('the plan was asked for')),
    };
    const viewer = { userId: owner.id };
    await expect(loadCheckFor(deps, SECOND, viewer, 'overview', 'overview')).rejects.toThrow(
      'membership failed',
    );
    expect(asked).toEqual(['checks.id', 'sites.id']);
  });

  it('an audit past its time shows its notice and reads none of its rows, to its owner too', async () => {
    await db.query(`update public.checks set expires_at = '2026-12-06T10:00:00Z' where id = $1`, [
      SECOND,
    ]);
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-06T10:00:00Z'));
    try {
      const { out, sent } = await request(owner, overview(SECOND));
      const [, page] = out as unknown as [unknown, ReactElement<{ read: CheckRead }>];
      expect(page.props.read.state).toBe('expired');
      expect(sent.filter(isAuditRead)).toEqual([]);
      expect(sent.filter((s) => s.name.startsWith('admin ')).map((s) => s.name)).toEqual([
        'admin checks',
        'admin sites',
      ]);
    } finally {
      vi.restoreAllMocks();
      await keepSite(db, siteId, owner.accountId);
    }
  });

  it('an audit that has not finished, or failed, reads none of its rows', async () => {
    // Finished rows of the same site are there to be read; this check's own status decides.
    const status = async (value: string) => {
      const { rows } = await db.query<{ row: Record<string, unknown> }>(
        `select to_jsonb(c) as row from public.checks c where id = $1`,
        [SECOND],
      );
      return {
        ...rows[0]!.row,
        status: value,
        failure_reason: value === 'failed' ? 'stalled' : null,
      };
    };
    const read = pgliteCheckReader(db);
    for (const [value, state] of [
      ['running', 'waiting'],
      ['deferred', 'waiting'],
      ['failed', 'failed'],
    ] as const) {
      const row = await status(value);
      const asked: string[] = [];
      const deps = {
        ...publicDeps(db, Date.now),
        read: {
          rows: async (...a: Parameters<typeof read.rows>) => {
            asked.push(`${a[0]}.${a[1]}`);
            return a[0] === 'checks' ? [row] : read.rows(...a);
          },
        },
        // Recorded, not only refused: a drawing that cannot be read is no error (`storedDrawing`).
        evidence: {
          get: async () => {
            asked.push('download');
            throw new Error('no object');
          },
        },
        planOf: async () => Promise.reject(new Error('the plan was asked for')),
      };
      const got = await loadCheckFor(deps, SECOND, { userId: owner.id }, 'overview', 'overview');
      expect(got?.state, value).toBe(state);
      expect(asked, value).toEqual(['checks.id', 'sites.id']);
    }
  });
});

describe('when several reads fail, the first by the order they were once made in is thrown', () => {
  /** The error of a read of SECOND whose reads named in `failing` fail; null when it is read. */
  const thrown = async (failing: readonly string[]) => {
    const read = pgliteCheckReader(db);
    const base = publicDeps(db, Date.now);
    const deps = {
      ...base,
      read: {
        rows: async (...a: Parameters<typeof read.rows>) => {
          const name = `${a[0]}.${a[1]}`;
          if (failing.includes(name)) throw new Error(name);
          return read.rows(...a);
        },
      },
      planOf: async (id: string) => {
        if (!failing.includes('plan')) return base.planOf(id);
        // The slowest of them to fail.
        await new Promise((resolve) => setTimeout(resolve, 20));
        throw new Error('plan');
      },
    };
    return loadCheckFor(deps, SECOND, { userId: owner.id }, 'overview', 'overview').then(
      () => null,
      (e: Error) => e.message,
    );
  };

  // A promise left to reject with nothing listening fails the run, so each case shows that too.
  it.each([
    ['the plan before the check’s rows', ['plan', 'page_results.check_id'], 'plan'],
    [
      'the pages before the edges',
      ['page_results.check_id', 'link_edges.check_id'],
      'page_results.check_id',
    ],
    [
      'the rows before the lineages',
      ['usage_events.check_id', 'measurement_lineages.id'],
      'usage_events.check_id',
    ],
    ['a lineage read alone', ['measurement_lineages.id'], 'measurement_lineages.id'],
    ['the edges alone', ['link_edges.check_id'], 'link_edges.check_id'],
  ])('%s', async (_name, failing, error) => {
    expect(await thrown(failing)).toBe(error);
  });

  it('nothing is thrown when none fails', async () => {
    expect(await thrown([])).toBeNull();
  });
});
