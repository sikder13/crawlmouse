/**
 * Which fixes and events an account page reads (issue #572, `accountFixes`), over a contract
 * fixture's rows held in memory: a site that fits one page gives every page the model it had when
 * every fix was read, and a bigger one is counted, not read. The requests are in
 * fix-pages.db.test.ts.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Fix, FixtureDataset } from '@crawlmouse/types/v2';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_VIEWERS } from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { SITE_COPY } from '../copy/site';
import { FIXES_PER_PAGE } from '../fix-page';
import { fixture } from '../fixtures';
import type { CheckReader } from '../pipeline/types';
import type { AccountDataset, Viewer } from '../view/account';
import { agencyClientView } from '../view/agency-client';
import { agencyHomeView } from '../view/agency-matrix';
import { alertsView } from '../view/alerts';
import { changesLogView } from '../view/changes-log';
import { dashboardView } from '../view/dashboard';
import { proDashboardView } from '../view/dashboard-pro';
import { sitePage, siteView } from '../view/site';
import { accountFixes, type FixesAsked } from './fix-rows';

type D = FixtureDataset;
type Row = Record<string, unknown>;
interface Read {
  table: string;
  column: string;
  values: readonly string[];
  rows: number;
}

/** `d`'s fixes and events behind the two readers `accountFixes` takes, with what each read asked. */
function over(d: D) {
  const reads: Read[] = [];
  const counted: string[] = [];
  const records: CheckReader = {
    async rows(table, column, values, { where = {}, whereIn = {}, limit } = {}) {
      const all = (table === 'site_fixes' ? d.fixes : d.fix_events) as unknown as Row[];
      const rows = all
        .filter((r) => values.includes(String(r[column])))
        .filter((r) => Object.entries(where).every(([k, v]) => String(r[k]) === v))
        .filter((r) => Object.entries(whereIn).every(([k, v]) => v.includes(String(r[k]))))
        .filter((_, i) => limit === undefined || i < limit);
      reads.push({ table, column, values, rows: rows.length });
      return rows;
    },
  };
  const admin = {
    from: () => ({
      select: () => ({
        eq: (_: string, siteId: string) => ({
          not: async () => {
            counted.push(siteId);
            const live = d.fixes.filter((f) => f.site_id === siteId && f.rank !== null);
            return { count: live.length, error: null };
          },
        }),
      }),
    }),
  } as unknown as SupabaseClient;
  return { deps: { records, admin }, reads, counted };
}

async function readOf(d: D, asked: Pick<FixesAsked, 'page' | 'everyChange'> = {}) {
  const { deps, reads, counted } = over(d);
  const read = await accountFixes(
    deps,
    d.sites.map((s) => s.id),
    { checks: d.checks, changes: d.changes, ...asked },
  );
  const dataset: AccountDataset = {
    ...d,
    fixes: read.fixes,
    fix_events: read.events,
    fixesLeftOut: read.leftOut,
  };
  return { ...read, dataset, reads, counted };
}

const bad = fixture('bad-site');
const viewer = ACCOUNT_VIEWERS.home();
const SITE = '50000000-0000-4000-8000-000000000001';
const LATEST = bad.checks
  .filter((c) => c.site_id === SITE && (c.status === 'finished' || c.status === 'partial'))
  .sort((a, b) => Date.parse(a.finished_at!) - Date.parse(b.finished_at!))
  .at(-1)!;

const hex = (n: number, width: number) => n.toString(16).padStart(width, '0');
/** An id no fixture row has: theirs carry 8000 in the fourth group. */
const idOf = (kind: string, n: number) => `${kind}0000000-0000-4000-9572-${hex(n, 12)}`;
/** `n` copies of the site's lowest-ranked open fix, `change` applied to each. */
const more = (n: number, change: (i: number) => Partial<Fix>): Fix[] => {
  const model = bad.fixes
    .filter((f) => f.site_id === SITE && f.status === 'open')
    .sort((a, b) => b.rank! - a.rank!)[0]!;
  return Array.from({ length: n }, (_, i) => ({
    ...model,
    id: idOf('f', i + 1),
    fingerprint: hex(i + 1, 16),
    number: 1_000 + i,
    ...change(i),
  }));
};
const liveOf = (d: D) => d.fixes.filter((f) => f.site_id === SITE && f.rank !== null).length;
/** Bad-site with its fixes ranked 1 to n, as the diff leaves them, and `n` more ranked after them. */
const grown = (n: number): D => {
  const before = bad.fixes.filter((f) => f.site_id === SITE && f.rank !== null);
  const rank = new Map(before.sort((a, b) => a.rank! - b.rank!).map((f, i) => [f.id, i + 1]));
  return {
    ...bad,
    fixes: [
      ...bad.fixes.map((f) => (rank.has(f.id) ? { ...f, rank: rank.get(f.id)! } : f)),
      ...more(n, (i) => ({ rank: before.length + i + 1 })),
    ],
  };
};
/** `n` more fixes of the site, each verified at its latest check, a second apart. */
const proven = (n: number): D => {
  const fixes = more(n, () => ({
    status: 'verified_resolved',
    last_state: 'not_detected',
    rank: null,
  }));
  const end = Date.parse(LATEST.finished_at!);
  return {
    ...bad,
    fixes: [...bad.fixes, ...fixes],
    fix_events: [
      ...bad.fix_events,
      ...fixes.map((f, i) => ({
        id: idOf('e', i + 1),
        fix_id: f.id,
        at: new Date(end - (n - i) * 1_000).toISOString(),
        kind: 'verified' as const,
        check_id: LATEST.id,
      })),
    ],
  };
};

describe('a site whose fixes fit one page', () => {
  const models = (d: AccountDataset, v: Viewer) => ({
    dashboard: dashboardView(d, v),
    pro: proDashboardView(d, v),
    alerts: alertsView(d, v),
    changes: changesLogView(d, v, {}, '/changes'),
    agency: agencyHomeView(d, v),
    sites: d.sites
      .filter((s) => s.account_id === v.accountId)
      .map((s) => [sitePage(d, v, s.id), sitePage(d, v, s.id, undefined, { allFixes: true })]),
    clients: d.sites
      .filter((s) => s.account_id === v.accountId)
      .map((s) => agencyClientView(d, v, s.id)),
  });

  it.each([
    ['bad-site', bad, viewer],
    ['challenged-site', fixture('challenged-site'), ACCOUNT_VIEWERS.withheld()],
  ] as const)('%s: every page gives the model it had with every fix read', async (_, d, v) => {
    const { dataset, leftOut, counted } = await readOf(d);
    expect(leftOut).toEqual({});
    expect(counted).toEqual([]);
    // Packets aside: the loader leaves them out, and the site page adds them.
    const bare: D = { ...d, fixes: d.fixes.map((f) => ({ ...f, packet: null })) };
    expect(models(dataset, v)).toEqual(models(bare, v));
  });

  it('the comparison can fail: the fixture has history the models show', () => {
    const none: D = { ...bad, fix_events: [] };
    expect(models(none, viewer)).not.toEqual(models(bad, viewer));
  });
});

describe('a fix’s history', () => {
  it('is asked for no open fix, and is whole for every other fix read', async () => {
    const { fixes, events, reads } = await readOf(bad);
    const asked = new Set(
      reads
        .filter((r) => r.table === 'fix_events' && r.column === 'fix_id')
        .flatMap((r) => r.values),
    );
    const acted = fixes.filter((f) => f.status !== 'open').map((f) => f.id);
    expect(acted.length).toBeGreaterThan(0);
    expect(fixes.length).toBeGreaterThan(acted.length);
    expect([...asked].sort()).toEqual([...acted].sort());
    const ids = (xs: readonly { id: string }[]) => xs.map((e) => e.id).sort();
    expect(ids(events)).toEqual(ids(bad.fix_events.filter((e) => asked.has(e.fix_id))));
  });

  it('no open fix has any, which is why none is asked for', () => {
    const open = new Set(bad.fixes.filter((f) => f.status === 'open').map((f) => f.id));
    expect(bad.fix_events.filter((e) => open.has(e.fix_id))).toEqual([]);
  });
});

describe('a site with more than one page of fixes', () => {
  const big = grown(3_000);
  const total = liveOf(big);

  it('reads the first 50 by rank and counts the rest', async () => {
    const { fixes, leftOut, counted } = await readOf(big);
    const ranks = fixes.flatMap((f) => (f.site_id === SITE && f.rank !== null ? [f.rank] : []));
    expect(ranks.sort((a, b) => a - b)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(leftOut).toEqual({ [SITE]: { live: total, proven: false } });
    expect(counted).toEqual([SITE]);
  });

  it('exactly 50 live fixes are one page, and 51 are not', async () => {
    const spare = liveOf(bad);
    expect((await readOf(grown(50 - spare))).leftOut).toEqual({});
    expect((await readOf(grown(51 - spare))).leftOut).toEqual({
      [SITE]: { live: 51, proven: false },
    });
  });

  it('every screen says the site’s own count, not the number read', async () => {
    const { dataset } = await readOf(big);
    const said = total.toLocaleString('en-US');
    const site = siteView(dataset, viewer, SITE);
    expect(site.fixes.title).toBe(`Fixes · ${said}`);
    expect(site.header.line).toContain(`${said} fixes`);
    expect(site.fixes.rows.map((r) => r.place)).toEqual([1, 2, 3, 4, 5]);
    expect(site.fixes.rest).toMatchObject({
      numbers: `6–${total}`,
      count: total - 5,
      title: `${(total - 5).toLocaleString('en-US')} more`,
      effect: '',
    });
    expect(site.fixes.rest!.show.label).toBe('Show the first 50');
    // The client page counts what is still to raise: all but the fixes marked done.
    const all = agencyClientView(big, viewer, SITE)!;
    const client = agencyClientView(dataset, viewer, SITE)!;
    if (client.kind !== 'client' || all.kind !== 'client') throw new Error('no client page');
    expect(client.fixes.title).toBe(all.fixes.title);
    expect(client.fixes.more).toEqual(all.fixes.more);
  });

  it('a first run’s dashboards count every fix', async () => {
    // Bad-site as its first audit left it: one check, every fix first seen there.
    const first = bad.checks.find((c) => c.site_id === SITE && c.trigger === 'first_audit')!;
    const early: D = {
      ...big,
      sites: big.sites.filter((s) => s.id === SITE),
      checks: [first],
      changes: [],
      fix_events: [],
      reports: [],
      fixes: big.fixes
        .filter((f) => f.site_id === SITE && f.status === 'open')
        .sort((a, b) => a.rank! - b.rank!)
        .map((f, i) => ({ ...f, rank: i + 1, first_seen_check_id: first.id })),
    };
    const { dataset } = await readOf(early);
    expect(dataset.fixes).toHaveLength(50);
    expect(dashboardView(dataset, viewer).topFixes!.foot).toBe(
      dashboardView(early, viewer).topFixes!.foot,
    );
    expect(dashboardView(dataset, viewer).sites.rows[0]!.sinceLabel).toBe(
      `first audit · ${early.fixes.length.toLocaleString('en-US')} fixes`,
    );
    const [part, whole] = [proDashboardView(dataset, viewer), proDashboardView(early, viewer)];
    expect(part.headline).toEqual(whole.headline);
    expect(part.gettingStarted).toEqual(whole.gettingStarted);
    const free = (d: AccountDataset): AccountDataset => ({
      ...d,
      accounts: d.accounts.map((a) => ({
        ...a,
        state: 'free' as const,
        trial_ends_at: null,
        state_history: [{ state: 'free' as const, since: '2026-10-01T00:00:00.000Z' }],
      })),
    });
    const freeOf = (d: AccountDataset) => dashboardView(free(d), viewer).free!;
    expect(freeOf(early).fixes!.total).toBe(early.fixes.length);
    expect(freeOf(dataset)).toEqual(freeOf(early));
  });

  it('a page lists its 50 with their places, and links the pages beside it', async () => {
    const pageOf = async (n: number) => {
      const { dataset } = await readOf(big, { page: n });
      return siteView(dataset, viewer, SITE, undefined, { allFixes: true, fixPage: n }).fixes;
    };
    const places = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => from + i);
    const [one, two] = [await pageOf(1), await pageOf(2)];
    expect(one.rows.map((r) => r.place)).toEqual(places(1, 50));
    expect(one.rest).toBeNull();
    expect(one.pages!.previous).toBeNull();
    expect(two.rows.map((r) => r.place)).toEqual(places(51, 100));
    expect(two.pages).toMatchObject({
      numbers: '51–100',
      title: `shown, of ${total.toLocaleString('en-US')} fixes`,
    });
    expect(one.pages!.next!.href).toBe(`/sites/${SITE}?fixes=all&page=2#fixes`);
    expect(two.pages!.previous!.href).toBe(`/sites/${SITE}?fixes=all&page=1#fixes`);
    const lastPage = Math.ceil(total / FIXES_PER_PAGE);
    const last = await pageOf(lastPage);
    expect(last.rows.map((r) => r.place)).toEqual(places((lastPage - 1) * 50 + 1, total));
    expect(last.pages!.next).toBeNull();
    // Past the last page there is none to show: the first one is.
    expect((await pageOf(lastPage + 1)).rows.map((r) => r.place)).toEqual(places(1, 50));
  });

  it('a fix past the page is still read when it is marked done or a later check’s change names it', async () => {
    const [markedAt, namedAt] = [2_000, 2_500];
    const far = (rank: number) => big.fixes.find((f) => f.site_id === SITE && f.rank === rank)!;
    const change = bad.changes.find((c) => c.previous_check_id !== null && c.fix_id !== null)!;
    const seat = bad.fix_events.find((e) => e.kind === 'marked_done')!;
    const acted: D = {
      ...big,
      fixes: big.fixes.map((f) =>
        f.id === far(markedAt).id ? { ...f, status: 'marked_done' as const } : f,
      ),
      fix_events: [...big.fix_events, { ...seat, id: idOf('e', 1), fix_id: far(markedAt).id }],
      changes: [
        ...big.changes,
        {
          ...change,
          id: idOf('c', 1),
          site_id: SITE,
          check_id: LATEST.id,
          fix_id: far(namedAt).id,
        },
      ],
    };
    const { fixes, events, dataset } = await readOf(acted);
    const ids = fixes.map((f) => f.id);
    expect(ids).toContain(far(markedAt).id);
    expect(ids).toContain(far(namedAt).id);
    expect(events.map((e) => e.fix_id)).toContain(far(markedAt).id);
    // They are no part of the page: the table lists its own 50.
    const { rows } = siteView(dataset, viewer, SITE, undefined, { allFixes: true }).fixes;
    expect(rows.map((r) => r.place)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });
});

describe('the fixes changes and proofs name', () => {
  it('a first audit’s rows name none, so its thousands of fixes are not read through them', async () => {
    const big = grown(200);
    const row = bad.changes.find((c) => c.kind === 'opened')!;
    const audit: D = {
      ...big,
      changes: [
        ...big.changes,
        ...big.fixes
          .filter((f) => f.site_id === SITE)
          .map((f, i) => ({
            ...row,
            id: idOf('c', i + 1),
            site_id: SITE,
            fix_id: f.id,
            previous_check_id: null,
            notified: null,
          })),
      ],
    };
    const ids = async (d: D) => (await readOf(d)).fixes.map((f) => f.id).sort();
    expect(await ids(audit)).toEqual(await ids(big));
  });

  it('are at most 50 a site, the newest, unless the page links every change', async () => {
    const big = grown(200);
    const change = bad.changes.find((c) => c.previous_check_id !== null && c.fix_id !== null)!;
    const past = big.fixes.filter((f) => f.site_id === SITE && (f.rank ?? 0) > 50);
    const end = Date.parse(LATEST.finished_at!);
    const busy: D = {
      ...big,
      changes: past.map((f, i) => ({
        ...change,
        id: idOf('c', i + 1),
        site_id: SITE,
        fix_id: f.id,
        detected_at: new Date(end - i * 1_000).toISOString(),
      })),
    };
    const pastRead = async (asked: Pick<FixesAsked, 'everyChange'>) =>
      (await readOf(busy, asked)).fixes
        .filter((f) => f.site_id === SITE && (f.rank ?? 0) > 50)
        .map((f) => f.id)
        .sort();
    const newest = past.filter((_, i) => i < 50).map((f) => f.id);
    // Two verified fixes of bad-site may take a place each: they are older than these changes.
    expect(await pastRead({})).toEqual([...newest].sort());
    expect(await pastRead({ everyChange: true })).toEqual(past.map((f) => f.id).sort());
  });

  it('proven fixes past 50 are left out, newest kept, and the list says so', async () => {
    const d = proven(80);
    const { dataset, leftOut } = await readOf(d);
    expect(leftOut).toEqual({ [SITE]: { live: null, proven: true } });
    const list = siteView(dataset, viewer, SITE).fixes.proven!;
    expect(list.rows.length).toBeLessThanOrEqual(FIXES_PER_PAGE);
    expect(list.bound).toBe(SITE_COPY.provenCap(FIXES_PER_PAGE));
    expect(list.rows[0]!.key).toBe(idOf('f', 80));
  });

  it('a limited plan is told no proof’s lines when the first proven fix may be unread', async () => {
    const free = (d: AccountDataset): AccountDataset => ({
      ...d,
      accounts: d.accounts.map((a) =>
        a.id === viewer.accountId
          ? {
              ...a,
              state: 'free' as const,
              trial_ends_at: null,
              state_history: [{ state: 'free' as const, since: '2026-10-01T00:00:00.000Z' }],
            }
          : a,
      ),
    });
    const lines = async (d: D) => {
      const { dataset } = await readOf(d);
      return siteView(free(dataset), viewer, SITE).fixes.proven!.rows.filter((r) => r.lines);
    };
    expect(await lines(proven(80))).toEqual([]);
    // With every proven fix read, the plan's one card has its lines.
    const few = proven(3);
    const whole = siteView(free(few), viewer, SITE).fixes.proven!.rows.filter((r) => r.lines);
    expect(await lines(few)).toEqual(whole);
  });
});
