/**
 * The account screens' dataset read from the database (CC-26b R10). Run on PGlite with every
 * migration applied: the caller's client through the PostgREST stand-in as that user (row security
 * and column grants apply), the service role's reads through the pipeline's PGlite reader. The
 * check rows come from persisting the engine's recorded build, so they are what the pipeline writes.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { buildCheck, type BuiltCheck } from '@crawlmouse/engine/v2/pipeline';
import {
  AccountSchema,
  ReportSchema,
  ChangeSchema,
  CheckSchema,
  FixEventSchema,
  FixSchema,
  SeatSchema,
  SiteSchema,
  type BatchResult,
  type CrawlPage,
  type FixtureDataset,
} from '@crawlmouse/types/v2';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { recordedBuild } from '../../../../../packages/engine/fixtures/v2/build/recorded';
import { applyAllMigrations, freshDb } from '../../../__tests__/helpers/pglite-migrations';
import { postgrestOver, type Call } from '../../../__tests__/helpers/postgrest-pglite';
import { Rounds } from '../../../__tests__/helpers/rounds';
import { personalAccount, signUp } from '../../../__tests__/helpers/v2-check-tables';
import { ACCOUNT_VIEWERS } from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { fixture } from '../fixtures';
import { supabaseCheckReader } from '../pipeline/load';
import { pageVantage, persistBuiltCheck } from '../pipeline/persist';
import {
  pgliteCheckReader,
  pglitePersistDb,
  seedRunningCheck,
} from '../pipeline/test-support/pglite';
import type { CheckReader } from '../pipeline/types';
import type { Viewer } from '../view/account';
import { agencyClientView } from '../view/agency-client';
import { agencyHomeView } from '../view/agency-matrix';
import { agencyReportsView } from '../view/agency-reports';
import { alertsView } from '../view/alerts';
import { changesLogView } from '../view/changes-log';
import { competitorsView } from '../view/competitors';
import { dashboardView } from '../view/dashboard';
import { proDashboardView } from '../view/dashboard-pro';
import { seatsView } from '../view/seats';
import { sitePage, siteView } from '../view/site';
import { loadAccountDataset, startAccountDataset } from './dataset';
import { eventsOfFixes, packetedAmong, packetedFixIds, withPackets } from './fix-rows';
import { siteLinkGate } from './public-links';
import {
  NEXT_SINCE,
  makePaid,
  person,
  scopeWorld,
  type Person,
  type ScopeWorld,
} from './sites-test-support';

let db: PGlite;
let built: BuiltCheck;
let owner: { userId: string; accountId: string; seatId: string };
let devUserId: string;
let devSeatId: string;
const OTHER_SITE = randomUUID();
// After the rows this file writes: an account is read only from the moment it exists.
const NOW = new Date(Date.now() + 60_000);
const MONTHLY = { cadence: 'monthly', iso_weekday: 4, hour_local: 6 } as const;

const crawlRows = (batches: readonly unknown[]): CrawlPage[] =>
  (batches as BatchResult[]).flatMap((b) => (b.kind === 'crawl' ? b.pages : []));

// Closed when the file ends: a PGlite holds its memory outside the JS heap until then.
afterAll(async () => {
  await db?.close();
});

beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
  const userId = await signUp(db, `owner-${randomUUID().slice(0, 8)}@example.com`);
  owner = { userId, ...(await personalAccount(db, userId)) };

  // The recorded build, persisted for a site the Free account keeps on its monthly schedule.
  const input = recordedBuild();
  built = buildCheck(input);
  await seedRunningCheck(
    db,
    { ...input.site, account_id: owner.accountId, schedule: MONTHLY },
    input.check,
  );
  await persistBuiltCheck(pglitePersistDb(db), {
    built,
    vantage: pageVantage(crawlRows(input.batches)),
    map_path: null,
    // A site's first check: its build read no fixes.
    read: [],
  });

  // A second site with no check yet, and a developer scoped to it alone.
  await db.query(
    `insert into public.sites (id, account_id, host, created_at) values ($1, $2, 'second.example', $3)`,
    [OTHER_SITE, owner.accountId, '2026-11-06T00:00:00Z'],
  );
  devUserId = await signUp(db, `dev-${randomUUID().slice(0, 8)}@example.com`);
  devSeatId = randomUUID();
  await db.query(
    `insert into public.seats (id, account_id, user_id, invited_email, role, status, accepted_at, client_scope_all, theme)
     values ($1, $2, $3, 'dev@example.com', 'developer', 'active', now(), false, 'dark')`,
    [devSeatId, owner.accountId, devUserId],
  );
  await db.query(
    `insert into public.seat_sites (seat_id, site_id, account_id) values ($1, $2, $3)`,
    [devSeatId, OTHER_SITE, owner.accountId],
  );
  await db.query(
    `insert into public.api_keys (account_id, name, prefix, key_hash) values ($1, 'CI', 'cm_ro_ab12', $2)`,
    [owner.accountId, 'f'.repeat(64)],
  );
}, 300_000);

const load = (userId: string, accountId = owner.accountId) =>
  loadAccountDataset(
    {
      session: postgrestOver(db, { as: { userId } }),
      admin: postgrestOver(db),
      records: pgliteCheckReader(db),
    },
    accountId,
    NOW,
  );

describe('loadAccountDataset as the owner', () => {
  it('reads the account, its seats, its live sites and every check record of them', async () => {
    const d = await load(owner.userId);
    expect(d.provenance).toBe('measured');
    expect(d.as_of).toBe(NOW.toISOString());
    expect(d.accounts).toHaveLength(1);
    expect(AccountSchema.safeParse(d.accounts[0]).success).toBe(true);
    expect(d.accounts[0]!.id).toBe(owner.accountId);
    expect(d.accounts[0]!.email).toMatch(/^owner-/);
    expect(d.accounts[0]!.api_keys.map((k) => k.prefix)).toEqual(['cm_ro_ab12']);
    expect(d.seats.map((s) => [s.role, s.client_scope])).toEqual(
      expect.arrayContaining([
        ['owner', 'all'],
        ['developer', [OTHER_SITE]],
      ]),
    );
    for (const s of d.seats) expect(SeatSchema.safeParse(s).success).toBe(true);
    expect(d.sites.map((s) => s.id).sort()).toEqual([built.check.site_id, OTHER_SITE].sort());
    for (const s of d.sites) expect(SiteSchema.safeParse(s).success).toBe(true);
    expect(d.checks.map((c) => c.id)).toEqual([built.check.id]);
    expect(CheckSchema.safeParse(d.checks[0]).success).toBe(true);
    expect(d.fixes).toHaveLength(built.fixes.length);
    for (const f of d.fixes) expect(FixSchema.safeParse(f).success).toBe(true);
    expect(d.fix_events).toHaveLength(built.fix_events.length);
    for (const e of d.fix_events) expect(FixEventSchema.safeParse(e).success).toBe(true);
    expect(d.changes).toHaveLength(built.changes.length);
    for (const c of d.changes) expect(ChangeSchema.safeParse(c).success).toBe(true);
  });

  it('leaves out the collections the screens do not read', async () => {
    const d = await load(owner.userId);
    for (const k of [
      'page_results',
      'link_edges',
      'access_tests',
      'lineages',
      'usage_events',
      'withheld',
      'engine_derived',
    ] as const)
      expect(d[k]).toEqual([]);
  });

  it('a removed site is not read', async () => {
    const gone = randomUUID();
    await db.query(
      `insert into public.sites (id, account_id, host, removed_at) values ($1, $2, 'gone.example', now())`,
      [gone, owner.accountId],
    );
    const d = await load(owner.userId);
    expect(d.sites.map((s) => s.id)).not.toContain(gone);
  });

  it('the screens render from it: a Free site shows its monthly schedule from its record', async () => {
    const d = await load(owner.userId);
    const viewer = { accountId: owner.accountId, seatId: owner.seatId, now: NOW.toISOString() };
    const v = dashboardView(d, viewer);
    const row = v.sites.rows.find((r) => r.key === built.check.site_id)!;
    expect(row.schedule).toBe('monthly, first Thu');
    expect(v.sites.rows.find((r) => r.key === OTHER_SITE)!.schedule).toBe('not scheduled');
    const site = sitePage(d, viewer, built.check.site_id);
    expect(site.kind).toBe('site');
    // The second site has no check: its page is the first-check state, with nothing to watch.
    const second = sitePage(d, viewer, OTHER_SITE);
    expect(second.kind === 'first_check' && second.first.state).toBe('none');
  });
});

describe('fix packets (issue #567)', () => {
  /** The load through the production reader, with every request it sent. */
  const logged = async () => {
    const log: Call[][] = [];
    const d = await loadAccountDataset(
      {
        session: postgrestOver(db, { as: { userId: owner.userId }, log }),
        admin: postgrestOver(db, { log }),
        records: supabaseCheckReader(postgrestOver(db, { log })),
      },
      owner.accountId,
      NOW,
    );
    return { d, log };
  };

  it('no request for the fixes names the packet, or every column', async () => {
    const { d, log } = await logged();
    const selects = log
      .filter((r) => r[0]![1] === 'site_fixes')
      .map((r) => String(r.find(([m]) => m === 'select')![1]).split(', '));
    expect(selects.length).toBeGreaterThan(0);
    for (const columns of selects) {
      expect(columns).toContain('title');
      expect(columns).not.toContain('packet');
      expect(columns).not.toContain('*');
    }
    expect(d.fixes).toHaveLength(built.fixes.length);
    expect(d.fix_events).toHaveLength(built.fix_events.length);
  });

  it('every other field of a fix is as stored', async () => {
    const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);
    const bare = (await load(owner.userId)).fixes.sort(byId);
    const stored = built.fixes.map((f) => ({ ...f, packet: null })).sort(byId);
    expect(bare).toEqual(stored);
  });

  it('withPackets adds the stored packet to the fixes asked for, and to no other', async () => {
    const packeted = built.fixes.filter((f) => f.packet !== null);
    expect(packeted.length).toBeGreaterThan(1);
    const [one] = packeted;
    const d = await withPackets(
      pgliteCheckReader(db),
      await load(owner.userId),
      (f) => f.id === one!.id,
    );
    expect(d.fixes.filter((f) => f.packet !== null).map((f) => f.id)).toEqual([one!.id]);
    expect(d.fixes.find((f) => f.id === one!.id)!.packet).toEqual(one!.packet);
  });

  it('packetedFixIds names the fixes with a packet, reading ids alone', async () => {
    const log: Call[][] = [];
    const ids = await packetedFixIds(supabaseCheckReader(postgrestOver(db, { log })), [
      built.check.site_id,
    ]);
    expect([...ids].sort()).toEqual(
      built.fixes
        .filter((f) => f.packet !== null)
        .map((f) => f.id)
        .sort(),
    );
    for (const r of log) expect(r.find(([m]) => m === 'select')![1]).toBe('id');
  });

  it('packetedAmong names those of the fixes asked for that have a packet, in one request for ids', async () => {
    const log: Call[][] = [];
    const [one, ...others] = built.fixes.filter((f) => f.packet !== null);
    const bare = built.fixes.filter((f) => f.packet === null);
    expect(others.length).toBeGreaterThan(0);
    // A fix with none stored, whichever the fixture holds.
    const none = bare[0]?.id ?? randomUUID();
    const reader = supabaseCheckReader(postgrestOver(db, { log }));
    expect([...(await packetedAmong(reader, [one!.id, none]))]).toEqual([one!.id]);
    expect(log.map((r) => r.find(([m]) => m === 'select')![1])).toEqual(['id']);
    expect((await packetedAmong(reader, [])).size).toBe(0);
    expect(log).toHaveLength(1);
  });

  it('asks for a long list of fixes’ events 100 at a time, keeping every row', async () => {
    const asked: number[] = [];
    let running = 0;
    let most = 0;
    const records: CheckReader = {
      async rows(_table, _column, values) {
        asked.push(values.length);
        most = Math.max(most, ++running);
        await new Promise((r) => setTimeout(r, 1));
        running--;
        return values.map((id) => ({
          id,
          fix_id: id,
          at: '2026-11-06T00:00:00Z',
          kind: 'verified',
          check_id: built.check.id,
        }));
      },
    };
    const fixes = Array.from({ length: 1_230 }, () => ({ id: randomUUID() }));
    const events = await eventsOfFixes(records, fixes);
    expect(events.map((e) => e.fix_id)).toEqual(fixes.map((f) => f.id));
    expect(asked).toEqual([...Array.from({ length: 12 }, () => 100), 30]);
    expect(most).toBe(8);
  });
});

describe('loadAccountDataset as a developer scoped to one site', () => {
  it('reads only that site, none of the other site’s checks, fixes or changes, and no API key', async () => {
    const d = await load(devUserId);
    expect(d.sites.map((s) => s.id)).toEqual([OTHER_SITE]);
    expect(d.checks).toEqual([]);
    expect(d.fixes).toEqual([]);
    expect(d.fix_events).toEqual([]);
    expect(d.changes).toEqual([]);
    expect(d.accounts[0]!.api_keys).toEqual([]);
  });

  it('the frame wears the developer’s own theme', async () => {
    const d = await load(devUserId);
    const v = dashboardView(d, {
      accountId: owner.accountId,
      seatId: devSeatId,
      now: NOW.toISOString(),
    });
    expect(v.shell.theme).toBe('dark');
  });
});

describe('loadAccountDataset for someone who is not a member', () => {
  it('throws: row security hides the account from them', async () => {
    const stranger = await signUp(db, `stranger-${randomUUID().slice(0, 8)}@example.com`);
    await expect(load(stranger)).rejects.toThrow(/no account/);
    // The account's row is the one thing asked for: nothing follows it for them.
    const log: Call[][] = [];
    const session = postgrestOver(db, { as: { userId: stranger }, log });
    const admin = postgrestOver(db, { log });
    const deps = { session, admin, records: supabaseCheckReader(admin) };
    await expect(loadAccountDataset(deps, owner.accountId, NOW)).rejects.toThrow(/no account/);
    expect(log.map((r) => r[0]![1])).toEqual(['accounts']);
  });
});

describe('an account with no site', () => {
  it('reads an empty site list, and the dashboard is day 0', async () => {
    const userId = await signUp(db, `empty-${randomUUID().slice(0, 8)}@example.com`);
    const { accountId, seatId } = await personalAccount(db, userId);
    const d = await load(userId, accountId);
    expect(d.sites).toEqual([]);
    const v = dashboardView(d, { accountId, seatId, now: NOW.toISOString() });
    expect(v.header.title).toBe('Add the site to watch');
  });
});

describe('an account whose plan is set to end', () => {
  it('carries the day it stops, and none for a plan that renews', async () => {
    const p = await person(db, 'set-to-end');
    await makePaid(db, p.accountId, 'pro');
    await db.query(
      `insert into public.subscriptions (id, account_id, status, plan, interval, current_period_end,
         cancel_at_period_end)
       select current_subscription_id, id, 'active', 'pro', 'month', '2099-11-08T10:00:00Z', true
       from public.accounts where id = $1`,
      [p.accountId],
    );
    const ending = await load(p.id, p.accountId);
    expect(ending.accounts[0]!.renews_at).toBeNull();
    expect(ending.planEnds).toEqual({ [p.accountId]: '2099-11-08T10:00:00.000Z' });
    await db.query(
      `update public.subscriptions set cancel_at_period_end = false where account_id = $1`,
      [p.accountId],
    );
    expect((await load(p.id, p.accountId)).planEnds).toBeUndefined();
  });
});

describe('an account whose brand has a stored logo', () => {
  it('loads, and its branding carries the logo’s public URL', async () => {
    const userId = await signUp(db, `logo-${randomUUID().slice(0, 8)}@example.com`);
    const { accountId, seatId } = await personalAccount(db, userId);
    const path = `agency/${accountId}/0123456789abcdef.png`;
    await db.query(
      `insert into public.agency_brands (account_id, agency_name, logo_path) values ($1, 'Northwind', $2)`,
      [accountId, path],
    );
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co');
    try {
      const d = await load(userId, accountId);
      expect(d.accounts[0]?.branding?.agency_name).toBe('Northwind');
      expect(d.accounts[0]?.branding?.logo_url).toBe(
        `https://proj.supabase.co/storage/v1/object/public/report-logos/${path}`,
      );
      // The screens that read the dataset render from it.
      const v = dashboardView(d, { accountId, seatId, now: NOW.toISOString() });
      expect(v.header.title).toBe('Add the site to watch');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('the public links a v2 mint wrote (F-123)', () => {
  const failedCheck = async (siteId: string) =>
    (
      await db.query<{ id: string }>(
        `insert into public.checks
           (site_id, status, trigger, grade_version, queued_at, started_at, finished_at, failure_reason)
         values ($1, 'failed', 'manual', '1.0.0', now(), now(), now(), 'crawl_failed') returning id`,
        [siteId],
      )
    ).rows[0]!.id;
  const mint = async (
    slug: string,
    siteId: string,
    accountId: string,
    extra: 'hidden_at' | 'takedown_requested_at' | null = null,
  ) => {
    const checkId = await failedCheck(siteId);
    await db.query(
      `insert into public.public_reports (slug, check_id, site_id, account_id, domain${
        extra ? `, ${extra}` : ''
      }) values ($1, $2, $3, $4, 'link.example'${extra ? ', now()' : ''})`,
      [slug, checkId, siteId, accountId],
    );
    return checkId;
  };
  const slugs = (d: Awaited<ReturnType<typeof load>>) => d.reports.map((r) => r.public_slug).sort();

  let mainSite: string;
  let shown: string;

  beforeAll(async () => {
    mainSite = built.check.site_id;
    shown = await mint('shown-link', mainSite, owner.accountId);
    await mint('hidden-link', mainSite, owner.accountId, 'hidden_at');
    await mint('taken-down-link', mainSite, owner.accountId, 'takedown_requested_at');
    await mint('scoped-link', OTHER_SITE, owner.accountId);
    // A row on this site carrying another account, and a v1-shaped row with no check.
    const elsewhere = await signUp(db, `elsewhere-${randomUUID().slice(0, 8)}@example.com`);
    await mint('wrong-account-link', mainSite, (await personalAccount(db, elsewhere)).accountId);
    await db.query(
      `insert into public.public_reports (slug, audit_id, site_id, account_id, domain)
       values ('no-check-link', null, $1, $2, 'link.example')`,
      [mainSite, owner.accountId],
    );
    const stranger = await signUp(db, `stranger-${randomUUID().slice(0, 8)}@example.com`);
    const theirs = await personalAccount(db, stranger);
    const theirSite = randomUUID();
    await db.query(
      `insert into public.sites (id, account_id, host) values ($1, $2, 'theirs.example')`,
      [theirSite, theirs.accountId],
    );
    await mint('their-link', theirSite, theirs.accountId);
  });

  it('reads a live link as a public_link report of its check', async () => {
    const d = await load(owner.userId);
    expect(slugs(d)).toEqual(['scoped-link', 'shown-link']);
    const link = d.reports.find((r) => r.public_slug === 'shown-link')!;
    expect(ReportSchema.safeParse(link).success).toBe(true);
    expect(link).toMatchObject({
      kind: 'public_link',
      site_id: mainSite,
      account_id: owner.accountId,
      covers_check_ids: [shown],
    });
  });

  describe('whether a new link may be offered', () => {
    const admin = () => postgrestOver(db);
    const report = (
      slug: string,
      domain: string,
      column: string,
      siteId: string | null,
      accountId: string | null,
    ) =>
      db.query(
        `insert into public.public_reports (slug, site_id, account_id, domain, ${column})
         values ($1, $2, $3, $4, now())`,
        [slug, siteId, accountId, domain],
      );
    const newSite = async (host: string) => {
      const id = randomUUID();
      await db.query(`insert into public.sites (id, account_id, host) values ($1, $2, $3)`, [
        id,
        owner.accountId,
        host,
      ]);
      return { id, host };
    };

    it('is open with nothing withdrawn', async () => {
      const site = await newSite('clear.example');
      expect(await siteLinkGate(admin(), owner.accountId, site)).toEqual({
        gate: 'open',
        hiddenCheckIds: [],
      });
    });

    it('a takedown closes the host, on a v1 row with no site id', async () => {
      const site = await newSite('taken-v1.example');
      await report('v1-down', 'taken-v1.example', 'takedown_requested_at', null, null);
      expect((await siteLinkGate(admin(), owner.accountId, site)).gate).toBe('withdrawn');
    });

    it('a takedown closes a www sibling', async () => {
      await report('www-down', 'sibling.example', 'takedown_requested_at', null, null);
      const www = await newSite('www.sibling.example');
      expect((await siteLinkGate(admin(), owner.accountId, www)).gate).toBe('withdrawn');
    });

    it('a takedown closes a host added again under a new site id', async () => {
      const first = await newSite('readded.example');
      await report(
        're-down',
        'readded.example',
        'takedown_requested_at',
        first.id,
        owner.accountId,
      );
      await db.query(`update public.sites set removed_at = now() where id = $1`, [first.id]);
      const again = await newSite('readded.example');
      expect((await siteLinkGate(admin(), owner.accountId, again)).gate).toBe('withdrawn');
    });

    it('a hide closes nothing, and names the check whose link is hidden', async () => {
      const site = await newSite('hidden-own.example');
      const checkId = await mint('own-hidden', site.id, owner.accountId, 'hidden_at');
      expect(await siteLinkGate(admin(), owner.accountId, site)).toEqual({
        gate: 'open',
        hiddenCheckIds: [checkId],
      });
    });

    it('someone else’s hide of the same domain changes nothing', async () => {
      const site = await newSite('hidden-elsewhere.example');
      await report('v1-hidden', 'hidden-elsewhere.example', 'hidden_at', null, null);
      expect(await siteLinkGate(admin(), owner.accountId, site)).toEqual({
        gate: 'open',
        hiddenCheckIds: [],
      });
    });

    it('a live link of the site leaves it open, with nothing hidden', async () => {
      const site = await newSite('live-only.example');
      await mint('live-only-link', site.id, owner.accountId);
      expect(await siteLinkGate(admin(), owner.accountId, site)).toEqual({
        gate: 'open',
        hiddenCheckIds: [],
      });
    });

    it.each(['takedown_requested_at', 'hidden_at'])(
      'a failed read of %s alone is unknown, not open',
      async (failing) => {
        const client = {
          from: () => {
            let broken = false;
            const q: Record<string, unknown> = {};
            q.select = () => q;
            q.eq = () => q;
            q.not = (column: string) => {
              broken = column === failing;
              return q;
            };
            q.order = () => q;
            q.limit = async () =>
              broken ? { data: null, error: { message: 'down' } } : { data: [], error: null };
            return q;
          },
        } as unknown as ReturnType<typeof admin>;
        expect(
          (await siteLinkGate(client, owner.accountId, { id: OTHER_SITE, host: 'x.example' })).gate,
        ).toBe('unknown');
      },
    );
  });

  it('a seat scoped to one site reads only that site’s link', async () => {
    expect(slugs(await load(devUserId))).toEqual(['scoped-link']);
  });
});

describe('the reads of a dataset, by plan and by round (issue #773)', () => {
  let w: ScopeWorld;
  let empty: Person;
  beforeAll(async () => {
    w = await scopeWorld(db);
    empty = await person(db, 'no-site');
  }, 300_000);

  const PLANS = ['agency', 'pro', 'free'] as const;
  const on = async (plan: (typeof PLANS)[number]) => {
    if (plan !== 'free') return makePaid(db, w.accountId, plan);
    await db.query(
      `update public.accounts set state = 'free', tier = 'free', current_subscription_id = null,
         state_history = state_history || jsonb_build_array(jsonb_build_object('state', 'free', 'since', ${NEXT_SINCE}))
       where id = $1`,
      [w.accountId],
    );
  };

  /** `p`'s dataset begun through held clients; `broken` is a call whose table does not exist. */
  const begin = (p: { id: string }, accountId: string, broken: string | null = null) => {
    const rounds = new Rounds();
    const client = (who: '' | 'admin ', real: SupabaseClient): SupabaseClient =>
      rounds.over(
        {
          from: (table: string) =>
            real.from(`${who}${table}` === broken ? `no_such_${table}` : table),
          rpc: (fn: string, args?: Record<string, unknown>) =>
            real.rpc(`${who}rpc ${fn}` === broken ? `no_such_${fn}` : fn, args),
        } as unknown as SupabaseClient,
        who,
      );
    const admin = client('admin ', postgrestOver(db));
    const load = startAccountDataset(
      {
        session: client('', postgrestOver(db, { as: { userId: p.id } })),
        admin,
        records: supabaseCheckReader(admin),
      },
      accountId,
      NOW,
    );
    return { rounds, load };
  };
  const bySite = (what: 'check' | 'fix' | 'fixEvent' | 'change' | 'rule') =>
    [w.site1[what], w.site2[what]].sort();
  const ids = (list: readonly { id: string }[]) => list.map((x) => x.id).sort();

  it.each(PLANS)('%s: every record of the account and its sites', async (plan) => {
    await on(plan);
    const d = await load(w.owner.id, w.accountId);
    expect(d.accounts.map((a) => [a.id, a.state, a.email])).toEqual([
      [w.accountId, plan, w.owner.email],
    ]);
    expect(ids(d.sites)).toEqual([w.site1.id, w.site2.id].sort());
    expect(ids(d.checks)).toEqual(bySite('check'));
    expect(ids(d.fixes)).toEqual(bySite('fix'));
    expect(ids(d.fix_events)).toEqual(bySite('fixEvent'));
    expect(ids(d.changes)).toEqual(bySite('change'));
    expect(ids(d.alert_rules)).toEqual(expect.arrayContaining(bySite('rule')));
    expect(d.reports.map((r) => r.public_slug).sort()).toEqual(
      [w.site1.slugs[0], w.site2.slugs[0]].sort(),
    );
    expect(d.seats.find((s) => s.id === w.developerSeat)!.client_scope).toEqual([w.site1.id]);
  });

  it.each([...PLANS, 'no site'] as const)(
    '%s: the first part is the whole but for the records read last',
    async (plan) => {
      if (plan !== 'no site') await on(plan);
      const p = plan === 'no site' ? empty : w.owner;
      const { rounds, load } = begin(p, p.accountId);
      await rounds.drain();
      const { fixesLeftOut, ...whole } = await load.whole;
      expect(await load.first).toEqual({
        ...whole,
        fixes: [],
        fix_events: [],
        alert_rules: [],
        reports: [],
      });
      expect(fixesLeftOut).toEqual({});
      expect(await load.sites).toEqual(whole.sites);
      expect([...(await load.siteIds)].sort()).toEqual(ids(whole.sites));
    },
  );

  const OF_ACCOUNT = [
    'agency_brands',
    'alert_rules',
    'api_keys',
    'rpc member_role',
    'seat_sites',
    'seats',
    'sites',
  ];
  const OF_SITES = [
    'admin accounts',
    'admin changes',
    'admin checks',
    'admin public_reports',
    'admin report_schedules',
    'admin sites',
    'admin users',
    'alert_rules',
    'reports',
  ];

  it('sends each read as soon as what it needs has answered', async () => {
    await on('agency');
    const { rounds, load } = begin(w.owner, w.accountId);
    let first = 0;
    void load.first.then(() => (first = rounds.sent.length));
    await rounds.drain();
    expect(rounds.sent.slice(0, 5)).toEqual([
      ['accounts'],
      [...OF_ACCOUNT, 'subscriptions'].sort(),
      OF_SITES,
      // The reader asks for a further page until one is empty.
      ['admin changes', 'admin checks', 'admin report_schedules', 'admin sites'],
      ['admin fix_events', 'admin site_fixes', 'admin site_fixes'],
    ]);
    // The first part waits for no fix.
    expect(first).toBe(4);
    expect(rounds.sent.slice(4).flat()).not.toContain('admin checks');
  });

  it('an account with no subscription and no site asks for neither', async () => {
    const { rounds, load } = begin(empty, empty.accountId);
    await rounds.drain();
    expect(rounds.sent).toEqual([['accounts'], OF_ACCOUNT, ['admin accounts', 'admin users']]);
    expect(await load.whole).toMatchObject({ sites: [], checks: [], fixes: [], reports: [] });
  });

  it('a read waits for no unrelated one: each stuck call holds back only what needs it', async () => {
    await on('agency');
    const withStuck = async (...stuck: string[]) => {
      const { rounds, load } = begin(w.owner, w.accountId);
      for (const name of stuck) rounds.stuck.add(name);
      await rounds.drain();
      const sent = rounds.sent.flat();
      rounds.stuck.clear();
      await rounds.drain();
      await load.whole;
      return sent;
    };
    const all = [...new Set(await withStuck())];
    const missing = async (...stuck: string[]) => {
      const sent = await withStuck(...stuck);
      return all.filter((name) => !sent.includes(name)).sort();
    };
    // The card is read with the service role only after the caller's role has answered.
    expect(await missing('rpc member_role')).toEqual(['admin accounts', 'rpc member_role']);
    expect(await missing('seats')).toEqual(['admin users', 'seats']);
    for (const alone of ['seat_sites', 'api_keys', 'agency_brands', 'subscriptions'])
      expect(await missing(alone)).toEqual([alone]);
    // The fixes come after the checks and the changes.
    for (const named of ['admin checks', 'admin changes'])
      expect(await missing(named)).toEqual([named, 'admin fix_events', 'admin site_fixes'].sort());
    // No record of a site is asked for before the caller's session has said which are theirs.
    expect(await missing('sites')).toEqual(
      [
        'admin changes',
        'admin checks',
        'admin fix_events',
        'admin public_reports',
        'admin report_schedules',
        'admin site_fixes',
        'admin sites',
        'reports',
        'sites',
      ].sort(),
    );
  });

  it('the service role reads nothing before the caller’s session has returned the account', async () => {
    const { rounds, load } = begin(w.stranger, w.accountId);
    await rounds.drain();
    expect(rounds.sent).toEqual([['accounts']]);
    for (const part of [load.siteIds, load.sites, load.first, load.whole])
      await expect(part).rejects.toThrow(`loadAccountDataset: no account ${w.accountId}`);
  });

  it('a scoped developer’s sites are read for their own ids alone, and their card has no digits', async () => {
    const { rounds, load } = begin(w.developer, w.accountId);
    await rounds.drain();
    expect(await load.siteIds).toEqual([w.site1.id]);
    const d = await load.whole;
    expect(ids(d.sites)).toEqual([w.site1.id]);
    expect(ids(d.fixes)).toEqual([w.site1.fix]);
    expect(JSON.stringify(d)).not.toContain(w.site2.host);
    expect(d.accounts[0]!.card_last4).toBeNull();
  });

  it.each([
    ['accounts', /accounts read failed/],
    ['rpc member_role', /member_role failed/],
    ['admin accounts', /card read failed/],
    ['seats', /seats read failed/],
    ['seat_sites', /seat_sites read failed/],
    ['api_keys', /api_keys read failed/],
    ['agency_brands', /agency_brands read failed/],
    ['subscriptions', /subscriptions read failed/],
    ['admin users', /users read failed/],
    ['sites', /no_such_sites/],
    ['admin checks', /no_such_checks/],
  ])('a failed %s read fails both parts, with its own error', async (broken, error) => {
    await on('agency');
    const { rounds, load } = begin(w.owner, w.accountId, broken);
    await rounds.drain();
    await expect(load.first).rejects.toThrow(error);
    await expect(load.whole).rejects.toThrow(error);
  });

  it.each([
    ['alert_rules', /alert_rules read failed/],
    ['reports', /reports read failed/],
    ['admin site_fixes', /no_such_site_fixes/],
  ])('a failed %s read fails the whole, and not the first part', async (broken, error) => {
    await on('agency');
    const { rounds, load } = begin(w.owner, w.accountId, broken);
    await rounds.drain();
    await expect(load.first).resolves.toMatchObject({ provenance: 'measured' });
    await expect(load.whole).rejects.toThrow(error);
  });
});

describe('what the screens read: measured on a fixture', () => {
  // The loader leaves these collections empty. Emptying them in a fixture leaves every model the
  // pages render unchanged, so none of the three views reads them.
  const bad = fixture('bad-site');
  const emptied: FixtureDataset = {
    ...bad,
    page_results: [],
    link_edges: [],
    access_tests: [],
    lineages: [],
    usage_events: [],
    withheld: [],
    engine_derived: [],
    reports: bad.reports.filter((r) => r.kind === 'public_link'),
  };
  const viewer = { accountId: 'a0000000-0000-4000-8000-000000000001', now: bad.as_of };

  it('dashboardView, siteView and the frame give the same models', () => {
    expect(dashboardView(emptied, viewer)).toEqual(dashboardView(bad, viewer));
    for (const s of bad.sites)
      expect(sitePage(emptied, viewer, s.id)).toEqual(sitePage(bad, viewer, s.id));
    expect(siteView(emptied, viewer, bad.sites[0]!.id)).toEqual(
      siteView(bad, viewer, bad.sites[0]!.id),
    );
  });

  describe('with no packet on any fix, as the loader returns them (issue #567)', () => {
    const withoutPackets = (d: FixtureDataset): FixtureDataset => ({
      ...d,
      fixes: d.fixes.map((f) => ({ ...f, packet: null })),
    });
    /** The model of every page that reads the account's records, the site page aside. */
    const models = (d: FixtureDataset, v: Viewer) => ({
      dashboard: dashboardView(d, v),
      pro: proDashboardView(d, v),
      alerts: alertsView(d, v),
      changes: changesLogView(d, v, {}, '/changes'),
      competitors: competitorsView(d, v),
      seats: seatsView(d, v),
      agency: agencyHomeView(d, v),
      agencyReports: agencyReportsView(d, v, {}, '/agency/reports'),
      clients: d.sites
        .filter((s) => s.account_id === v.accountId)
        .map((s) => agencyClientView(d, v, s.id)),
    });

    it('every page but the site page gives the same model', () => {
      const agency = fixture('challenged-site');
      for (const [d, v] of [
        [bad, viewer],
        [agency, ACCOUNT_VIEWERS.withheld()],
      ] as const) {
        expect(d.fixes.some((f) => f.packet !== null)).toBe(true);
        expect(models(withoutPackets(d), v)).toEqual(models(d, v));
      }
    });

    it('the site page does not: it shows its packets, which its page adds', () => {
      const id = bad.sites[0]!.id;
      expect(sitePage(withoutPackets(bad), viewer, id)).not.toEqual(sitePage(bad, viewer, id));
    });
  });

  it('the fixture holds rows in each emptied collection, so the comparison can fail', () => {
    expect(bad.page_results.length).toBeGreaterThan(0);
    expect(bad.link_edges.length).toBeGreaterThan(0);
    expect(bad.access_tests.length).toBeGreaterThan(0);
    expect(bad.lineages.length).toBeGreaterThan(0);
  });
});
