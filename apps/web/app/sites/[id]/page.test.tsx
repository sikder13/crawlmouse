/**
 * /sites/[id] (CC-26b D8). Run on PGlite with every migration applied: the session client is the
 * PostgREST stand-in as the signed-in user (row security applies), the service role is the stand-in
 * without one, and the paged reader is the pipeline's PGlite reader.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { buildCheck } from '@crawlmouse/engine/v2/pipeline';
import type { BatchResult, CrawlPage } from '@crawlmouse/types/v2';
import { JSDOM } from 'jsdom';
import type { ComponentProps, ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { recordedBuild } from '../../../../../packages/engine/fixtures/v2/build/recorded';
import { applyAllMigrations, freshDb } from '../../../__tests__/helpers/pglite-migrations';
import { postgrestOver } from '../../../__tests__/helpers/postgrest-pglite';
import { personalAccount, signUp } from '../../../__tests__/helpers/v2-check-tables';
import { pageVantage, persistBuiltCheck } from '../../../lib/v2/pipeline/persist';
import type { CheckReader } from '../../../lib/v2/pipeline/types';
import {
  pgliteCheckReader,
  pglitePersistDb,
  seedRunning,
  seedRunningCheck,
} from '../../../lib/v2/pipeline/test-support/pglite';

const h = vi.hoisted(() => ({
  db: null as unknown,
  userId: null as string | null,
  /** The switcher cookie's value on this request, or null for none. */
  chosen: null as string | null,
  /** How many reads of the fixes asked for their packets. */
  packetReads: 0,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'cm_account' && h.chosen !== null ? { name, value: h.chosen } : undefined,
  }),
}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({
    ...postgrestOver(h.db as PGlite, h.userId ? { as: { userId: h.userId } } : {}),
    auth: {
      getUser: async () => ({ data: { user: h.userId ? { id: h.userId } : null }, error: null }),
    },
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => postgrestOver(h.db as PGlite) }));
vi.mock('@/lib/v2/pipeline/load', () => ({
  supabaseCheckReader: (): CheckReader => {
    const read = pgliteCheckReader(h.db as PGlite);
    return {
      rows(table, column, values, options) {
        if (table === 'site_fixes' && (!options?.columns || options.columns.includes('packet')))
          h.packetReads++;
        return read.rows(table, column, values, options);
      },
    };
  },
}));

import { FirstCheckScreen } from '@/components/v2/screens/site/FirstCheckScreen';
import { SiteScreen } from '@/components/v2/screens/site/SiteScreen';
import { parseDeployHook, verifyDeployHook } from '@/lib/v2/account/deploy-hook';
import { SITE_COPY } from '@/lib/v2/copy/site';
import { siteOfCaller } from '@/lib/v2/account/pages';
import { makePaid } from '@/lib/v2/account/sites-test-support';
import { agencyAccount } from '@/lib/v2/agency/test-support';
import type { ShellView } from '@/lib/v2/view/account-shell';
import { dayDate, hourMinute } from '@/lib/v2/format';
import { CheckWatch } from './CheckWatch';
import SitePage from './page';

let db: PGlite;
let ownerId: string;
let strangerId: string;
let kept: string;
/** The personal account's first site; the session here carries no email, so its name (D-22). */
let keptHost: string;
let empty: string;
let removed: string;
let theirs: string;

const crawlRows = (batches: readonly unknown[]): CrawlPage[] =>
  (batches as BatchResult[]).flatMap((b) => (b.kind === 'crawl' ? b.pages : []));

// Closed when the file ends: a PGlite holds its memory outside the JS heap until then.
afterAll(async () => {
  await db?.close();
});

beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
  h.db = db;
  ownerId = await signUp(db, `owner-${randomUUID().slice(0, 8)}@example.com`);
  const { accountId } = await personalAccount(db, ownerId);
  const input = recordedBuild();
  kept = input.site.id;
  keptHost = input.site.host;
  await seedRunningCheck(db, { ...input.site, account_id: accountId }, input.check);
  await persistBuiltCheck(pglitePersistDb(db), {
    built: buildCheck(input),
    vantage: pageVantage(crawlRows(input.batches)),
    map_path: null,
    // A site's first check: its build read no fixes.
    read: [],
  });
  empty = randomUUID();
  removed = randomUUID();
  await db.query(
    `insert into public.sites (id, account_id, host) values ($1, $2, 'second.example')`,
    [empty, accountId],
  );
  await db.query(
    `insert into public.sites (id, account_id, host, removed_at) values ($1, $2, 'gone.example', now())`,
    [removed, accountId],
  );
  strangerId = await signUp(db, `stranger-${randomUUID().slice(0, 8)}@example.com`);
  const other = await personalAccount(db, strangerId);
  theirs = randomUUID();
  await db.query(
    `insert into public.sites (id, account_id, host) values ($1, $2, 'theirs.example')`,
    [theirs, other.accountId],
  );
}, 300_000);

afterEach(() => {
  vi.unstubAllEnvs();
  h.chosen = null;
});

const open = (id: string, userId: string | null = ownerId, search: Record<string, string> = {}) => {
  h.userId = userId;
  return SitePage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(search) });
};
const notFoundError = { digest: expect.stringMatching(/404/) };
/** What the page wraps in LiveActions: the watch on the site's check, around the screen. */
const watchOf = (el: unknown) =>
  (
    el as ReactElement<{
      children: ReactElement<
        Omit<ComponentProps<typeof CheckWatch>, 'children'> & {
          children: ReactElement<{ notice?: unknown }>;
        }
      >;
    }>
  ).props.children;
const children = (el: unknown) => watchOf(el).props.children;
/** The frame a rendered screen carries: the site screen's own prop, or the first-check view's. */
const shellOf = (screen: ReactElement) => {
  const props = screen.props as { shell?: ShellView; data: { shell: ShellView } };
  return props.shell ?? props.data.shell;
};

describe('/sites/[id] with V2_CHECKS_PUBLIC off', () => {
  it('is a 404 even for the owner of the site', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    await expect(open(kept)).rejects.toMatchObject(notFoundError);
  });
});

describe('/sites/[id] with V2_CHECKS_PUBLIC=1', () => {
  it('sends a signed-out caller to sign in', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    await expect(open(kept, null)).rejects.toMatchObject({
      digest: expect.stringContaining(`;/login?next=${encodeURIComponent(`/sites/${kept}`)};`),
    });
  });

  it('renders a site with a result as the site screen', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const page = children(await open(kept));
    expect(page.type).toBe(SiteScreen);
  });

  it('copies every packet still to do on a paid plan, and reads none on Free (issue #567)', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const { rows: acct } = await db.query<{ id: string }>(
      `select account_id as id from public.sites where id = $1`,
      [kept],
    );
    const accountId = acct[0]!.id;
    const COLUMNS =
      'state, tier, site_limit, seat_limit, competitor_limit, current_subscription_id, state_history';
    const { rows: before } = await db.query<Record<string, unknown>>(
      `select ${COLUMNS} from public.accounts where id = $1`,
      [accountId],
    );
    const copied = async () => {
      h.packetReads = 0;
      const page = children(await open(kept)) as ReactElement<{
        data: { fixes: { copyAll: { text: string } | null } };
      }>;
      return page.props.data.fixes.copyAll?.text ?? null;
    };
    expect(await copied()).toBeNull();
    expect(h.packetReads).toBe(0);
    await makePaid(db, accountId, 'pro');
    try {
      const text = await copied();
      expect(h.packetReads).toBe(1);
      const packeted = buildCheck(recordedBuild()).fixes.filter((f) => f.packet !== null);
      expect(packeted.length).toBeGreaterThan(0);
      for (const f of packeted) expect(text).toContain(f.packet!.change[0]);
    } finally {
      const b = before[0]!;
      await db.query(
        `update public.accounts set state = $2, tier = $3, site_limit = $4, seat_limit = $5,
           competitor_limit = $6, current_subscription_id = $7, state_history = $8::jsonb
         where id = $1`,
        [
          accountId,
          b.state,
          b.tier,
          b.site_limit,
          b.seat_limit,
          b.competitor_limit,
          b.current_subscription_id,
          JSON.stringify(b.state_history),
        ],
      );
    }
  });

  it('lists the page of fixes the address asks for, and links the one before it (issue #572)', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    await db.query(
      `with own as (select count(*)::int as n from public.site_fixes where site_id = $1 and rank is not null),
            model as (select * from public.site_fixes where site_id = $1 and status = 'open'
                       order by rank limit 1)
       insert into public.site_fixes
       select (jsonb_populate_record(null::public.site_fixes, to_jsonb(model) || jsonb_build_object(
                'id', gen_random_uuid(), 'fingerprint', substr(md5('page ' || i), 1, 16),
                'number', 10000 + i, 'rank', i))).*
         from model, own, generate_series(own.n + 1, 60) as i`,
      [kept],
    );
    try {
      const places = async (search: Record<string, string>) => {
        const page = children(await open(kept, ownerId, search)) as ReactElement<{
          data: { fixes: { rows: { place: number }[] } };
        }>;
        return { page, rows: page.props.data.fixes.rows.map((r) => r.place) };
      };
      const run = (from: number, to: number) =>
        Array.from({ length: to - from + 1 }, (_, i) => from + i);
      expect((await places({})).rows).toEqual(run(1, 5));
      expect((await places({ fixes: 'all' })).rows).toEqual(run(1, 50));
      // Without `fixes=all` the table is folded, whatever page is named.
      expect((await places({ page: '2' })).rows).toEqual(run(1, 5));
      const second = await places({ fixes: 'all', page: '2' });
      expect(second.rows).toEqual(run(51, 60));
      const html = renderToStaticMarkup(second.page);
      expect(html).toContain('51–60 shown, of 60 fixes');
      expect(html).toContain(`href="/sites/${kept}?fixes=all&amp;page=1#fixes"`);
      expect(html).not.toContain('page=3');
      // The controls are under the table, which a phone scrolls sideways, and none is in it.
      const drawn = async (search: Record<string, string>) => {
        const { document } = new JSDOM(renderToStaticMarkup((await places(search)).page)).window;
        const region = document.querySelector('table[aria-label="Fixes"]')!.parentElement!;
        const paging = document.querySelector('#fixes [data-v2-fix-paging]')!;
        expect(region.contains(paging)).toBe(false);
        expect(region.querySelector('a[href*="fixes=all"]')).toBeNull();
        const links = [...paging.querySelectorAll('a')].map((a) => a.textContent);
        return { links, rows: [...region.querySelectorAll('tbody tr')] };
      };
      const folded = await drawn({});
      expect(folded.links).toEqual(['Show the first 50']);
      expect((await drawn({ fixes: 'all' })).links).toEqual(['Next 10 fixes']);
      expect((await drawn({ fixes: 'all', page: '2' })).links).toEqual(['Previous 50 fixes']);
      // The row of fixes not shown has no status; the fixes above it keep theirs.
      const summary = folded.rows.pop()!;
      expect(summary.textContent).toContain('55 more');
      expect(summary.textContent).not.toMatch(/\bopen\b/);
      expect(folded.rows).toHaveLength(5);
      for (const r of folded.rows) expect(r.children[4]!.textContent).toMatch(/^open/);
    } finally {
      await db.query(`delete from public.site_fixes where site_id = $1 and number > 10000`, [kept]);
    }
  });

  it('shows a deploy hook the route accepts, signed over the staging row as the route reads it', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    vi.stubEnv('DEPLOY_HOOK_SECRET', 'h'.repeat(40));
    const staging = randomUUID();
    // The hook is a paid plan's: the account is Pro for this case, and put back as it was after.
    const COLUMNS =
      'state, tier, site_limit, seat_limit, competitor_limit, current_subscription_id, state_history';
    const { rows: acct } = await db.query<{ id: string }>(
      `select account_id as id from public.sites where id = $1`,
      [kept],
    );
    const accountId = acct[0]!.id;
    const { rows: before } = await db.query<Record<string, unknown>>(
      `select ${COLUMNS} from public.accounts where id = $1`,
      [accountId],
    );
    await makePaid(db, accountId, 'pro');
    // Microseconds, as Postgres keeps them: the page and the route must round them the same way.
    await db.query(
      `insert into public.sites (id, account_id, host, staging_of_site_id, created_at)
       select $1, account_id, 'staging.example', id, '2026-11-10 12:34:56.123999+00'
         from public.sites where id = $2`,
      [staging, kept],
    );
    try {
      const page = children(await open(kept)) as ReactElement<{
        data: { settings: { rows: { label: string; value: string }[] } };
      }>;
      const row = page.props.data.settings.rows.find((r) => r.label === 'Deploy hook');
      const path = /\/api\/hooks\/deploy\/(\S+)/.exec(row?.value ?? '')?.[1];
      const hook = parseDeployHook(path ?? '');
      expect(hook?.siteId).toBe(staging);
      // The row the route reads, through the same client.
      const { data } = await postgrestOver(db)
        .from('sites')
        .select('id, created_at')
        .eq('id', staging)
        .maybeSingle();
      expect(
        verifyDeployHook(hook!.signature, staging, data!.created_at as string, 'h'.repeat(40)),
      ).toBe(true);
      // With the RISK switch hiding staging deploys, or marking them coming, the row is not drawn.
      for (const value of ['staging_deploys', 'staging_deploys:coming']) {
        vi.stubEnv('V2_HIDE_FEATURES', value);
        const hidden = children(await open(kept)) as ReactElement<{
          data: { settings: { rows: { label: string }[] } };
        }>;
        expect(
          hidden.props.data.settings.rows.map((r) => r.label),
          value,
        ).not.toContain('Deploy hook');
      }
    } finally {
      await db.query(`delete from public.sites where id = $1`, [staging]);
      const b = before[0]!;
      await db.query(
        `update public.accounts set (${COLUMNS}) = ($2, $3, $4, $5, $6, $7, $8) where id = $1`,
        [
          accountId,
          b.state,
          b.tier,
          b.site_limit,
          b.seat_limit,
          b.competitor_limit,
          b.current_subscription_id,
          JSON.stringify(b.state_history),
        ],
      );
    }
  });

  it('a taken-down report of this host: the page offers no new public link', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const row = async () => {
      const page = children(await open(kept));
      const { data } = page.props as unknown as {
        data: {
          settings: { rows: { label: string; publicLink?: { mintCheckId: string | null } }[] };
        };
      };
      return data.settings.rows.find((r) => r.label === 'Public link');
    };
    expect((await row())?.publicLink?.mintCheckId).toEqual(expect.any(String));
    const { rows } = await db.query<{ host: string }>(
      `select host from public.sites where id = $1`,
      [kept],
    );
    await db.query(
      `insert into public.public_reports (slug, domain, takedown_requested_at)
       values ('page-test-down', $1, now())`,
      [rows[0]!.host],
    );
    expect((await row())?.publicLink?.mintCheckId).toBeNull();
    await db.query(`delete from public.public_reports where slug = 'page-test-down'`);
  });

  it('the latest check’s own link hidden: the page offers no new one, and says why', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const { rows } = await db.query<{ id: string; account_id: string }>(
      `select c.id, s.account_id from public.checks c join public.sites s on s.id = c.site_id
        where c.site_id = $1 and c.status = 'finished' order by c.finished_at desc limit 1`,
      [kept],
    );
    await db.query(
      `insert into public.public_reports (slug, check_id, site_id, account_id, domain, hidden_at)
       values ('page-test-hidden', $1, $2, $3, 'hidden-page.example', now())`,
      [rows[0]!.id, kept, rows[0]!.account_id],
    );
    const page = children(await open(kept));
    await db.query(`delete from public.public_reports where slug = 'page-test-hidden'`);
    const { data } = page.props as unknown as {
      data: {
        settings: {
          rows: { label: string; value: string; publicLink?: { mintCheckId: string | null } }[];
        };
      };
    };
    const row = data.settings.rows.find((r) => r.label === 'Public link')!;
    expect(row.publicLink?.mintCheckId).toBeNull();
    expect(row.value).toBe(SITE_COPY.publicLink.hiddenLatest);
  });

  it('names the next check at the time sites.next_check_at holds (CC-28 D8)', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    await db.query(
      `update public.sites set schedule_cadence = 'monthly', schedule_iso_weekday = 2,
              schedule_hour_local = 7, schedule_offset_min = 41 where id = $1`,
      [kept],
    );
    const { rows } = await db.query<{ at: Date; tz: string }>(
      `select s.next_check_at as at, a.timezone as tz
         from public.sites s join public.accounts a on a.id = s.account_id where s.id = $1`,
      [kept],
    );
    const at = rows[0]!.at.toISOString();
    const page = children(await open(kept)) as unknown as ReactElement<{
      data: { header: { line: string } };
    }>;
    expect(page.props.data.header.line).toContain(
      `next ${dayDate(at, rows[0]!.tz)} around ${hourMinute(at, rows[0]!.tz)}`,
    );
    // The monthly time the column holds: minute 41, which no weekly stand-in reads.
    expect(hourMinute(at, rows[0]!.tz)).toMatch(/:41$/);
  });

  it('lists the account’s six default rules for an account that never opened /alerts (S4, Q13)', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const db = h.db as PGlite;
    const userId = await signUp(db, `rules-${randomUUID().slice(0, 8)}@example.com`);
    const { accountId } = await personalAccount(db, userId);
    const site = randomUUID();
    await db.query(
      `insert into public.sites (id, account_id, host) values ($1, $2, 'rules.example')`,
      [site, accountId],
    );
    const before = await db.query(`select 1 from public.alert_rules where account_id = $1`, [
      accountId,
    ]);
    expect(before.rows).toHaveLength(0);
    // Read before the first check finishes, too: the rules exist either way.
    expect(children(await open(site, userId)).type).toBe(FirstCheckScreen);
    const after = await db.query<{ kind: string }>(
      `select kind from public.alert_rules where account_id = $1 and site_id is null order by kind`,
      [accountId],
    );
    expect(after.rows).toHaveLength(6);
    // The owner's account (made after the migrations, so the backfill never saw it) shows them.
    const page = children(await open(kept)) as unknown as ReactElement<{
      data: { alerts: { rows: unknown[] } };
    }>;
    expect(page.props.data.alerts.rows).toHaveLength(6);
  });

  it('renders a site with no check yet as the first-check screen', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const page = children(await open(empty));
    expect(page.type).toBe(FirstCheckScreen);
  });

  // Issue #519, criterion 1: the page watches a check from the ask to its end, and not after.
  it('watches a queued, running and deferred check, and stops once the result shows', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const watch = async (site: string) => {
      const el = watchOf(await open(site));
      expect(el.type).toBe(CheckWatch);
      expect(el.props.siteId).toBe(site);
      return el.props.check;
    };
    const title = async () =>
      (
        children(await open(kept)) as unknown as ReactElement<{
          data: { header: { title: string } };
        }>
      ).props.data.header.title;
    // Finished: the result shows, and nothing is watched. No check at all: the same.
    expect(await watch(kept)).toBeNull();
    expect(await watch(empty)).toBeNull();
    const result = await title();

    const check = randomUUID();
    const first = randomUUID();
    try {
      for (const [id, site] of [
        [check, kept],
        [first, empty],
      ] as const) {
        await db.query(
          `insert into public.checks (id, site_id, status, trigger, grade_version, queued_at, expires_at)
           select $1, $2, 'queued', 'manual', max(grade_version), now() - interval '1 minute', null
             from public.checks`,
          [id, site],
        );
        expect(await watch(site)).toEqual({ id, until: null });
      }
      expect(await title()).not.toBe(result);
      await db.query(`delete from public.checks where id = $1`, [check]);
      const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
      await seedRunning(db, {
        ...recordedBuild().check,
        id: check,
        site_id: kept,
        queued_at: ago(60),
        started_at: ago(30),
      });
      expect(await watch(kept)).toEqual({ id: check, until: null });
      const resumes = new Date(Date.now() + 3_600_000).toISOString();
      await db.query(
        `update public.checks set status = 'deferred', deferred_until = $2 where id = $1`,
        [check, resumes],
      );
      const deferred = await watch(kept);
      expect(deferred!.id).toBe(check);
      expect(Date.parse(deferred!.until!)).toBe(Date.parse(resumes));
    } finally {
      await db.query(`delete from public.checks where id = any($1)`, [[check, first]]);
    }
    expect(await watch(kept)).toBeNull();
    expect(await title()).toBe(result);
  });

  it('says a queued large audit’s place in line, on a site with a result and before the first (issue #588)', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const userId = await signUp(db, `line-${randomUUID().slice(0, 8)}@example.com`);
    const { accountId } = await personalAccount(db, userId);
    await makePaid(db, accountId, 'pro');
    const { rows: was } = await db.query<{ account_id: string }>(
      `select account_id from public.sites where id = $1`,
      [kept],
    );
    const fresh = randomUUID();
    const others = Array.from({ length: 4 }, () => randomUUID());
    const progress = {
      steps: [{ phase: 'crawl', state: 'now' }],
      pages_crawled: 3,
      pages_estimated: 2000,
      links_found: 9,
      elapsed_ms: 5,
      recent_fetches: [],
    };
    const add = (site: string, status: 'queued' | 'running', ago: number) =>
      db.query(
        `insert into public.checks (id, site_id, status, trigger, grade_version, queued_at, started_at,
                                    heartbeat_at, inngest_run_id, progress, expires_at)
         select gen_random_uuid(), $1, $2::text, 'manual', max(grade_version),
                now() - make_interval(secs => $3), case when $2::text = 'running' then now() end,
                now(), case when $2::text = 'running' then 'test-run' end,
                case when $2::text = 'running' then $4::jsonb end, null
           from public.checks`,
        [site, status, ago, JSON.stringify(progress)],
      );
    const line = async (site: string) => {
      const { document } = new JSDOM(renderToStaticMarkup(children(await open(site, userId))))
        .window;
      return document.querySelector('[data-v2-in-line="site"]')?.textContent ?? null;
    };
    try {
      // The site with a result is this Pro account's for the test, so its audits are large.
      await db.query(`update public.sites set account_id = $2 where id = $1`, [kept, accountId]);
      for (const id of [fresh, ...others])
        await db.query(`insert into public.sites (id, account_id, host) values ($1, $2, $3)`, [
          id,
          accountId,
          `${id.slice(0, 8)}.example`,
        ]);
      for (const id of others) await add(id, 'running', 300);
      await add(kept, 'queued', 120);
      await add(fresh, 'queued', 60);
      expect(await line(kept)).toBe('Next in line. It starts as soon as a running audit finishes.');
      expect(await line(fresh)).toBe(
        'In line, number 2. At most four large audits run at once. This one starts by itself when its turn comes, and large audits usually take 20 to 60 minutes each.',
      );
    } finally {
      await db.query(`delete from public.checks where status in ('queued', 'running')`);
      await db.query(`update public.sites set account_id = $2 where id = $1`, [
        kept,
        was[0]!.account_id,
      ]);
      await db.query(`delete from public.sites where id = any($1)`, [[fresh, ...others]]);
    }
    expect(await line(kept).catch(() => 'not theirs')).toBe('not theirs');
  });

  it('another account’s site, a removed site, a missing site and a malformed id are each a 404', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    await expect(open(theirs)).rejects.toMatchObject(notFoundError);
    await expect(open(removed)).rejects.toMatchObject(notFoundError);
    await expect(open(randomUUID())).rejects.toMatchObject(notFoundError);
    await expect(open('not-an-id')).rejects.toMatchObject(notFoundError);
  });

  it('a refused form’s notice is passed to the screen; an unknown one is none', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const shown = children(await open(kept, ownerId, { notice: 'capped' }));
    expect(shown.props.notice).toMatchObject({ code: 'capped' });
    const first = children(await open(empty, ownerId, { notice: 'site_paused' }));
    expect(first.props.notice).toMatchObject({ code: 'site_paused' });
    expect(children(await open(kept, ownerId, { notice: 'whatever' })).props.notice).toBeNull();
    expect(children(await open(kept)).props.notice).toBeNull();
  });

  it('a site of a deleted account is a 404, though its seat and site rows remain', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const db = h.db as PGlite;
    const userId = await signUp(db, `deleted-${randomUUID().slice(0, 8)}@example.com`);
    const { accountId } = await personalAccount(db, userId);
    const site = randomUUID();
    await db.query(
      `insert into public.sites (id, account_id, host) values ($1, $2, 'gone-account.example')`,
      [site, accountId],
    );
    expect(children(await open(site, userId)).type).toBe(FirstCheckScreen);
    await db.query(`update public.accounts set deleted_at = now() where id = $1`, [accountId]);
    await expect(open(site, userId)).rejects.toMatchObject(notFoundError);
  });

  it('siteOfCaller itself refuses a deleted account, whatever the client lets it read', async () => {
    // Row security already hides a deleted account's site from its member (is_member_for_site
    // reads accounts.deleted_at). Read with a client that row security does not stop, the
    // entitlement read is what refuses it.
    const db = h.db as PGlite;
    const userId = await signUp(db, `deleted2-${randomUUID().slice(0, 8)}@example.com`);
    const { accountId } = await personalAccount(db, userId);
    const site = randomUUID();
    await db.query(
      `insert into public.sites (id, account_id, host) values ($1, $2, 'gone2.example')`,
      [site, accountId],
    );
    const unguarded = postgrestOver(db);
    const now = new Date();
    expect(await siteOfCaller(unguarded, userId, site, now)).not.toBeNull();
    await db.query(`update public.accounts set deleted_at = now() where id = $1`, [accountId]);
    expect(await siteOfCaller(unguarded, userId, site, now)).toBeNull();
  });

  it('a person with one seat has no switcher in the rail', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    expect(shellOf(children(await open(kept))).switcher).toBeNull();
    expect(shellOf(children(await open(empty))).switcher).toBeNull();
  });

  describe('for a person with a seat on a second account', () => {
    let agencyId: string;
    let client: string;
    let ownId: string;

    beforeAll(async () => {
      const db = h.db as PGlite;
      ownId = (await personalAccount(db, ownerId)).accountId;
      agencyId = (await agencyAccount(db, { id: ownerId, email: 'owner@example.com' })).accountId;
      // The personal account on a Pro trial: its rail's card links to billing (or has Keep).
      const ends = new Date(Date.now() + 9 * 86_400_000).toISOString();
      await db.query(
        `update public.accounts set state = 'pro_trial', tier = 'pro', trial_variant = 'no_card',
           trial_ends_at = $2, trial_used_at = now(),
           state_history = state_history || jsonb_build_array(jsonb_build_object('state', 'pro_trial', 'since', now()::text))
         where id = $1`,
        [ownId, ends],
      );
      client = randomUUID();
      await db.query(
        `insert into public.sites (id, account_id, host) values ($1, $2, 'client.example')`,
        [client, agencyId],
      );
    });

    it('acting in the site’s account: the rail names it and lists the other', async () => {
      vi.stubEnv('V2_CHECKS_PUBLIC', '1');
      h.chosen = agencyId;
      expect(shellOf(children(await open(client))).switcher).toMatchObject({
        current: 'Summit Digital',
        visiting: null,
        others: [{ label: keptHost, fields: { accountId: ownId } }],
      });
      // No cookie: the person acts in their default, personal account, whose site this is.
      h.chosen = null;
      for (const site of [kept, empty]) {
        const shell = shellOf(children(await open(site)));
        expect(shell.switcher).toMatchObject({ current: keptHost, visiting: null });
        expect(shell.trial!.keep ?? shell.trial!.billing).not.toBeNull();
      }
    });

    it('a developer’s seat, acting in the site’s account, is shown neither Keep nor a billing link', async () => {
      vi.stubEnv('V2_CHECKS_PUBLIC', '1');
      const db = h.db as PGlite;
      const email = `dev-${randomUUID().slice(0, 8)}@example.com`;
      const devId = await signUp(db, email);
      await db.query(
        `insert into public.seats (account_id, user_id, invited_email, role, status, accepted_at)
         values ($1, $2, $3, 'developer', 'active', now())`,
        [ownId, devId, email],
      );
      h.chosen = ownId;
      for (const site of [kept, empty]) {
        // The owner, on the same pages, is offered one of the two (the case above).
        const shell = shellOf(children(await open(site, devId)));
        expect(shell.switcher).toMatchObject({ visiting: null });
        expect(shell.trial).toMatchObject({ keep: null, billing: null });
      }
    });

    it('acting in another account: the rail offers the switch to the site’s, with no Keep and no billing link', async () => {
      vi.stubEnv('V2_CHECKS_PUBLIC', '1');
      // The person acts in the agency and opens their personal account's sites by address: one
      // with a result (the site screen takes the frame as a prop) and one with no check yet.
      h.chosen = agencyId;
      for (const site of [kept, empty]) {
        const shell = shellOf(children(await open(site)));
        expect(shell.switcher!.visiting).toMatchObject({
          acting: 'Summit Digital',
          switchTo: {
            label: `Switch to ${keptHost}`,
            href: '/api/seats/switch',
            fields: { accountId: ownId },
          },
        });
        expect(shell.trial).toMatchObject({ keep: null, billing: null });
      }
      // And the other way: acting in the personal account, on the agency's site.
      h.chosen = null;
      expect(shellOf(children(await open(client))).switcher!.visiting!.switchTo.fields).toEqual({
        accountId: agencyId,
      });
    });
  });

  it('the other account’s owner opens their own site and not this one', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    expect(children(await open(theirs, strangerId)).type).toBe(FirstCheckScreen);
    await expect(open(kept, strangerId)).rejects.toMatchObject(notFoundError);
  });
});
