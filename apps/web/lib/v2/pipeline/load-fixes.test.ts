/**
 * The overview, the link map and a fix page read the fixes they show, not every fix and event of the
 * site (issue #584). Two things are held here: each page's view is the same as the one built from
 * every fix and event, for every check of every fixture on either plan; and what is asked of the
 * database, on a site grown to thousands of fixes.
 */
import type { PGlite } from '@electric-sql/pglite';
import { instant, type Check, type Fix, type FixtureDataset } from '@crawlmouse/types/v2';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { recordedBuild } from '../../../../../packages/engine/fixtures/v2/build/recorded';
import { doorDb } from '../../../__tests__/v2/_lib/door-pglite';
import { auditPage } from '../../../app/audit/[id]/_lib/page-data';
import { AuditPageProvider } from '../../../components/v2/screens/result/AuditPage';
import { ResultScreen } from '../../../components/v2/screens/result/ResultScreen';
import { fixesAsOf, fixesShownAt } from '../dataset-lookups';
import { FIXTURE_NAMES, fixture } from '../fixtures';
import { CHECKS } from '../recordings';
import { fixView } from '../view/fix';
import { fixTicket } from '../view/fix-ticket';
import { linkMapView } from '../view/link-map';
import { recommendedFix, resultView, triageOf, type ResultView } from '../view/result';
import { fixReadOf, INDEX_COLUMNS, shownFixes, type FixRead } from './load-fixes';
import { loadCheckFor } from './load-for';
import {
  FIRST,
  SECOND,
  persistBuild,
  publicDeps,
  secondInput,
  type TestDeps,
} from './test-support/public-checks';
import type { CheckReader, ReadOptions, ReadTable } from './types';

interface Asked {
  table: ReadTable;
  column: string;
  values: readonly string[];
  options: ReadOptions;
  rows: number;
}

/** A reader over `tables`' rows, with the filters a CheckReader takes, that records what it is asked. */
function memoryReader(tables: Partial<Record<ReadTable, readonly object[]>>) {
  const asked: Asked[] = [];
  const read: CheckReader = {
    async rows(table, column, values, options = {}) {
      const { where = {}, notNull, limit, columns } = options;
      const rows = ((tables[table] ?? []) as Record<string, unknown>[])
        .filter((r) => values.includes(String(r[column])))
        .filter((r) => Object.entries(where).every(([k, v]) => String(r[k]) === v))
        .filter((r) => notNull === undefined || (r[notNull] ?? null) !== null)
        .slice(0, limit)
        .map((r) => (columns ? Object.fromEntries(columns.map((c) => [c, r[c]])) : { ...r }));
      asked.push({ table, column, values, options, rows: rows.length });
      return rows;
    },
  };
  return { read, asked };
}

const graded = (c: Check) => c.status === 'finished' || c.status === 'partial';

/**
 * `bad-site` with fixes its later checks moved, which no fixture has beside live ones: 13 resolved by
 * the fifth check, 12 by the sixth, and 11 resolved by the fourth and reopened by the sixth. Fix 8
 * waits on fix 13 for its AI effect and shares its title with fix 12, a fix to another template.
 */
function movedSite(): FixtureDataset {
  const d = structuredClone(fixture('bad-site')) as FixtureDataset;
  const fix = (n: number) =>
    d.fixes.find((f) => f.number === n && f.site_id === d.fixes[0]!.site_id)!;
  const checks = d.checks.filter((c) => c.site_id === d.fixes[0]!.site_id);
  const move = (n: number, at: number, kind: 'verified' | 'reopened') => {
    const check = checks[at - 1]!;
    const id = `b0000000-0000-4000-8000-0000000${String(n * 100 + at).padStart(5, '0')}`;
    d.fix_events.push({
      id,
      fix_id: fix(n).id,
      at: check.finished_at!,
      kind,
      check_id: check.id,
    } as FixtureDataset['fix_events'][number]);
    if (kind === 'reopened') {
      fix(n).status = 'reopened';
      return;
    }
    d.changes.push({
      ...d.changes.find((c) => c.kind === 'resolved')!,
      id: id.replace(/^b/, '9'),
      site_id: check.site_id,
      check_id: check.id,
      previous_check_id: checks[at - 2]!.id,
      detected_at: check.finished_at!,
      fix_id: fix(n).id,
    });
  };
  move(11, 4, 'verified');
  move(11, 6, 'reopened');
  for (const [n, at] of [
    [13, 5],
    [12, 6],
  ] as const) {
    move(n, at, 'verified');
    Object.assign(fix(n), {
      status: 'verified_resolved',
      last_state: 'not_detected',
      last_measured_check_id: checks[at - 1]!.id,
      rank: null,
    });
  }
  fix(8).effect = {
    ...fix(8).effect,
    ai_readability: null,
    ai_readability_pending_on: [fix(13).fingerprint],
    absorbed_by: null,
  };
  fix(12).title = fix(8).title;
  return d;
}

const MOVED = movedSite();

/**
 * The bad site with each check refused after five pages (S-610). The fix every page led with is not one
 * its pages support, so the fix read first and the fix after another differ from the full list's.
 */
function refusedSite(): FixtureDataset {
  const d = structuredClone(fixture('bad-site')) as FixtureDataset;
  for (const c of d.checks.filter(graded))
    c.coverage = {
      ...c.coverage!,
      pages_crawled: 5,
      stopped: {
        page_cap: 500,
        at_cap: false,
        time_ran_out: false,
        site_stopped: true,
        refused: true,
      },
    };
  return d;
}

const REFUSED = refusedSite();
const NAMES = [...FIXTURE_NAMES, 'moved-site', 'refused-site'] as const;
const dataset = (name: (typeof NAMES)[number]): FixtureDataset =>
  name === 'moved-site'
    ? MOVED
    : name === 'refused-site'
      ? REFUSED
      : (fixture(name) as FixtureDataset);
const CASES = NAMES.flatMap((name) =>
  dataset(name)
    .checks.filter(graded)
    .map((c) => [name, c.id] as const),
);

/** The dataset a page of `checkId` gets, with every fix and event, and with what `need` reads. */
async function both(d: FixtureDataset, checkId: string, need: Exclude<FixRead, 'all'>) {
  const check = d.checks.find((c) => c.id === checkId)!;
  const siteChecks = d.checks.filter((c) => c.site_id === check.site_id);
  const history = siteChecks.filter((c) => instant(c.queued_at) <= instant(check.queued_at));
  const seen = new Set(history.map((c) => c.id));
  const changes = d.changes.filter((c) => c.check_id === checkId);
  const fixes = d.fixes.filter((f) => seen.has(f.first_seen_check_id));
  const ids = new Set(fixes.map((f) => f.id));
  const all = {
    ...d,
    checks: history,
    changes,
    fixes,
    fix_events: d.fix_events.filter((e) => ids.has(e.fix_id)),
  };
  const { read, asked } = memoryReader({ site_fixes: d.fixes, fix_events: d.fix_events });
  const shown = await shownFixes(
    read,
    need,
    check,
    Promise.resolve(siteChecks),
    Promise.resolve(changes),
  );
  const narrowed = {
    ...all,
    fixes: [...shown.fixes].sort((a, b) => a.number - b.number),
    fix_events: shown.events,
  };
  return { check, all, narrowed, packeted: shown.packeted, asked };
}

/** What `run` returns, or the message it throws. */
const shownBy = (run: () => unknown) => {
  try {
    return run();
  } catch (e) {
    return { threw: (e as Error).message };
  }
};

const PLANS = ['free', 'pro'] as const;

describe('each page shows the same from the fixes it reads as from every fix', () => {
  it('the fixtures hold a re-check, a resolved fix and a check others came after', () => {
    expect(CASES.length).toBeGreaterThan(4);
    const later = CASES.filter(([name, id]) => {
      const d = dataset(name);
      const own = d.checks.find((c) => c.id === id)!;
      return d.fix_events.some(
        (e) =>
          e.kind === 'verified' &&
          instant(e.at) > instant(own.finished_at!) &&
          d.fixes.some((f) => f.id === e.fix_id && f.site_id === own.site_id),
      );
    });
    expect(later.length).toBeGreaterThan(0);
  });

  it.each(CASES)('%s check %s: the overview', async (name, checkId) => {
    const { check, all, narrowed, packeted } = await both(dataset(name), checkId, 'overview');
    expect(fixesAsOf(narrowed, check).map((f) => f.id)).toEqual(
      fixesAsOf(all, check).map((f) => f.id),
    );
    for (const plan of PLANS) {
      const options = { map: null, plan, fixHref: (id: string) => `/fix/${id}` };
      expect(shownBy(() => resultView(narrowed, checkId, { ...options, packeted }))).toEqual(
        shownBy(() => resultView(all, checkId, options)),
      );
    }
    // Only the recommended fix's packet is read; where the site stopped the crawl, that of each list.
    const packets = narrowed.fixes.filter((f) => f.packet !== null).map((f) => f.id);
    expect(packets.length).toBeLessThanOrEqual(check.coverage?.stopped?.site_stopped ? 2 : 1);
    const lead = recommendedFix(triageOf(check, fixesShownAt(all, check)), all.fixes)?.fix.id;
    if (lead) expect(packets).toContain(lead);
    else if (!check.coverage?.stopped?.site_stopped) expect(packets).toEqual([]);
    // A fixture check with no structure figures has no view to draw.
    const view = shownBy(() => resultView(all, checkId, { map: null, fixHref: (id) => id }));
    const { first } = view as Partial<ResultView>;
    if (first) expect(first.kind === 'fix' ? first.href : undefined).toBe(lead);
  });

  it('a check found to be refused only after its fixes were read shows the same (S-610)', async () => {
    const check = REFUSED.checks.filter(graded)[0]!;
    const stopped = { ...check.coverage!.stopped! };
    delete stopped.refused;
    const older = { ...check, coverage: { ...check.coverage!, stopped } };
    const d = { ...REFUSED, checks: REFUSED.checks.map((c) => (c.id === check.id ? older : c)) };
    const refused = <T extends { checks: Check[] }>(x: T): T => ({
      ...x,
      checks: x.checks.map((c) => (c.id === check.id ? check : c)),
    });
    const options = { map: null, fixHref: (id: string) => `/fix/${id}` };
    const read = await both(d, check.id, 'overview');
    const view = resultView(refused(read.all), check.id, options);
    expect(
      resultView(refused(read.narrowed), check.id, { ...options, packeted: read.packeted }),
    ).toEqual(view);
    // Its list is not the full one, so the two lists' first fixes had to be told apart.
    const whole = resultView(read.all, check.id, options);
    expect(view.fixes!.total).toBeLessThan(whole.fixes!.total);
    expect(view.first.title).not.toBe(whole.first.title);
  });

  it.each(CASES)('%s check %s: the map', async (name, checkId) => {
    const { all, narrowed } = await both(dataset(name), checkId, 'map');
    for (const plan of PLANS)
      for (const scope of ['hubs', 'all'] as const)
        expect(shownBy(() => linkMapView(narrowed, checkId, { scope, plan }))).toEqual(
          shownBy(() => linkMapView(all, checkId, { scope, plan })),
        );
  });

  it.each(CASES)('%s check %s: the page of each fix of the site', async (name, checkId) => {
    const d = dataset(name);
    const site = d.checks.find((c) => c.id === checkId)!.site_id;
    for (const fix of d.fixes.filter((f) => f.site_id === site)) {
      const { all, narrowed } = await both(d, checkId, fixReadOf(fix.id));
      const inAll = all.fixes.some((f) => f.id === fix.id);
      expect(narrowed.fixes.some((f) => f.id === fix.id)).toBe(inAll);
      if (!inAll) continue;
      for (const plan of PLANS) {
        const view = (x: typeof all) =>
          shownBy(() => fixView(x, checkId, fix.id, { plan, asFirstSeen: true }));
        expect(view(narrowed), `fix ${fix.number} on ${plan}`).toEqual(view(all));
      }
      expect(fixTicket(narrowed, checkId, fix.id)).toEqual(fixTicket(all, checkId, fix.id));
    }
  });

  it('a fix page names the resolved fix its AI effect waits on, and a resolved twin of its title', async () => {
    const own = MOVED.fixes.find((f) => f.number === 8)!;
    const check = MOVED.checks.filter((c) => c.site_id === own.site_id).at(-1)!;
    const { all, narrowed } = await both(MOVED, check.id, fixReadOf(own.id));
    const view = fixView(narrowed, check.id, own.id, { plan: 'pro' });
    expect(view).toEqual(fixView(all, check.id, own.id, { plan: 'pro' }));
    expect(view.head.title).toContain(own.template_key);
    expect(view.head.unit).toContain('fix 13');
  });

  it('an id that is not a uuid, or names no fix, reads no fix and is not sent to the database', async () => {
    const d = fixture('bad-site');
    const check = d.checks.filter(graded)[0]!;
    const { narrowed, asked } = await both(d, check.id, fixReadOf('not-a-fix'));
    expect(asked.some((a) => a.values.includes('not-a-fix'))).toBe(false);
    expect(narrowed.fixes.some((f) => f.id === 'not-a-fix')).toBe(false);
  });
});

describe('the overview reads the steps of the fix it recommends (issue #689)', () => {
  const FIX = { fixHref: (id: string) => `/fix/${id}`, map: null };
  const FIX_NOW = resultView(fixture('bad-site'), CHECKS.badFirstAudit, FIX).triage.fixNow;

  /** The first audit of `bad-site` with every fix at no effect but those `effects` names, as read. */
  async function overview(effects: Record<string, [seo: number, ai: number]>) {
    const d = structuredClone(fixture('bad-site')) as FixtureDataset;
    for (const f of d.fixes)
      Object.assign(f.effect, {
        technical_seo: effects[f.id]?.[0] ?? 0,
        technical_seo_pending_on: [],
        ai_readability: effects[f.id]?.[1] ?? 0,
        ai_readability_pending_on: [],
        absorbed_by: null,
      });
    const { narrowed, packeted, asked } = await both(d, CHECKS.badFirstAudit, 'overview');
    const view = resultView(narrowed, CHECKS.badFirstAudit, { ...FIX, packeted });
    return {
      d,
      view,
      markup: renderToStaticMarkup(
        createElement(AuditPageProvider, {
          page: auditPage(CHECKS.badFirstAudit, 'result'),
          children: createElement(ResultScreen, { data: view, checkId: CHECKS.badFirstAudit }),
        }),
      ),
      steps: asked.filter((a) => a.options.columns?.includes('packet') && a.column === 'id'),
    };
  }

  /** The card of `id`, with its steps and copy control, from one read of that fix's packet alone. */
  function expectSteps(
    { d, view, markup, steps }: Awaited<ReturnType<typeof overview>>,
    id: string,
  ) {
    const { change } = d.fixes.find((f) => f.id === id)!.packet!;
    expect(steps.map((r) => r.values)).toEqual([[id]]);
    if (view.first.kind !== 'fix') throw new Error(`no fix is recommended: ${view.first.kind}`);
    expect(view.first.href).toBe(`/fix/${id}`);
    for (const line of change) expect(view.first.steps).toContain(line);
    expect(view.first.prompt).toBeTruthy();
    expect(markup).toContain('Copy as a prompt for your coding tool');
  }

  it('when it is the first Fix now fix', async () => {
    const [first, second] = FIX_NOW as [string, string];
    const r = await overview({ [first]: [5, 0], [second]: [2, 0] });
    expect(r.view.triage.fixNow[0]).toBe(first);
    expectSteps(r, first);
  });

  it('when it is another fix than the one Fix now lists first', async () => {
    // A gain on one grade and a larger loss on the other: recommended, and listed after the others.
    const [, second] = FIX_NOW as [string, string];
    const r = await overview({ [second]: [3, -5] });
    expect(r.view.triage.fixNow.indexOf(second)).toBeGreaterThan(0);
    expectSteps(r, second);
  });

  it('and reads none when no fix moves a grade', async () => {
    const { view, markup, steps } = await overview({});
    expect(view.triage.fixNow.length).toBeGreaterThan(0);
    expect(view.first.title).toBe('No fix moves a grade.');
    expect(steps).toEqual([]);
    expect(markup).not.toContain('Copy as a prompt for your coding tool');
  });
});

describe('what each page asks of the database, on a site with thousands of fixes', () => {
  const MORE = 2_000;
  let db: PGlite;
  let deps: TestDeps;
  const NOW = Date.parse('2026-11-07T00:00:00Z');

  beforeAll(async () => {
    db = await doorDb();
    deps = publicDeps(db, () => NOW);
    const first = await persistBuild(db, deps.evidence, recordedBuild());
    await persistBuild(db, deps.evidence, secondInput(first), { siteSeeded: true, map: false });
    // Copies of a live fix with a packet: `MORE` live ones, and as many resolved by the first check.
    for (const [offset, set] of [
      [10_000, `f.rank + g.n, f.status, f.last_state`],
      [20_000, `null, 'verified_resolved', 'not_detected'`],
    ] as const)
      await db.query(
        `insert into public.site_fixes (id, site_id, fingerprint, number, type, section, title, detail,
           recommendation_class, last_measured_check_id, first_seen_check_id, confidence,
           affected_pages, template_key, crawler_uas, effect, effort, before_after, packet, gone,
           rank, status, last_state)
         select gen_random_uuid(), f.site_id, lpad(to_hex($1::int + g.n), 16, 'a'), $1::int + g.n,
           f.type, f.section, f.title || ' ' || g.n, f.detail, f.recommendation_class, $2, $2,
           f.confidence, f.affected_pages, f.template_key, f.crawler_uas, f.effect, f.effort,
           f.before_after, f.packet, null, ${set}
         from (select * from public.site_fixes
                where packet is not null and rank is not null order by rank limit 1) f,
              generate_series(1, $3::int) as g(n)`,
        [offset, FIRST, MORE],
      );
    await db.query(
      `insert into public.fix_events (id, fix_id, at, kind, check_id)
       select gen_random_uuid(), id, (select finished_at from public.checks where id = $1), 'verified', $1
         from public.site_fixes where number > 20000`,
      [FIRST],
    );
  }, 180_000);

  const asking = async (need: FixRead, edges: 'overview' | 'all' | 'none') => {
    const asked: Asked[] = [];
    const read: CheckReader = {
      async rows(table, column, values, options = {}) {
        const rows = await deps.read.rows(table, column, values, options);
        asked.push({ table, column, values, options, rows: rows.length });
        return rows;
      },
    };
    const got = await loadCheckFor({ ...deps, read }, SECOND, { userId: null }, edges, need);
    if (got?.state !== 'ready') throw new Error(`expected ready, got ${got?.state}`);
    const of = (t: ReadTable) => asked.filter((a) => a.table === t);
    return { got, fixes: of('site_fixes'), events: of('fix_events'), edges: of('link_edges') };
  };
  const total = (reads: Asked[]) => reads.reduce((n, r) => n + r.rows, 0);
  /** The rows of reads that ask for `column`, by name or by asking for every column. */
  const withColumn = (reads: Asked[], column: string) =>
    total(reads.filter((r) => !r.options.columns || r.options.columns.includes(column)));

  it('the site holds what the pages must not read', async () => {
    const all = await asking('all', 'all');
    expect(total(all.fixes)).toBeGreaterThan(2 * MORE);
    expect(total(all.events)).toBeGreaterThan(MORE - 1);
  }, 60_000);

  it('the overview: live fixes without packets, one packet, few events, and no whole link graph', async () => {
    const { got, fixes, events, edges } = await asking('overview', 'overview');
    expect(withColumn(fixes, 'title')).toBeLessThan(MORE + 100);
    expect(withColumn(fixes, 'packet')).toBeLessThanOrEqual(1);
    expect(total(events)).toBeLessThan(20);
    expect(edges.every((r) => r.options.limit === 1 || r.column === 'to_url')).toBe(true);
    expect(got.dataset.fixes.some((f: Fix) => f.number > 20_000)).toBe(false);
  }, 60_000);

  it('the overview reads no whole link graph of a check that stored no count, and does not guess one', async () => {
    const stored = await db.query<{ coverage: unknown }>(
      `select coverage from public.checks where id = $1`,
      [SECOND],
    );
    await db.query(
      `update public.checks set coverage = jsonb_set(coverage, '{links_not_all_held}', 'null') where id = $1`,
      [SECOND],
    );
    try {
      const { got, edges } = await asking('overview', 'overview');
      expect(edges.every((r) => r.options.limit === 1 || r.column === 'to_url')).toBe(true);
      expect(got.linksUncounted).toBe(true);
      const body = (linksUncounted: boolean) =>
        resultView(got.dataset, SECOND, { map: null, packeted: got.packeted, linksUncounted })
          .doors.map((d) => d.body)
          .join(' ');
      expect(body(true)).not.toContain('not all in this check’s record');
      // From the few edges read, the count would be wrong.
      expect(body(false)).toContain('not all in this check’s record');
    } finally {
      await db.query(`update public.checks set coverage = $2::jsonb where id = $1`, [
        SECOND,
        JSON.stringify(stored.rows[0]!.coverage),
      ]);
    }
  }, 60_000);

  it('the map: an index of the live fixes, and no fix whole', async () => {
    const { fixes, events } = await asking('map', 'all');
    expect(withColumn(fixes, 'title')).toBe(0);
    expect(withColumn(fixes, 'packet')).toBe(0);
    for (const r of fixes) expect(r.options.columns).toEqual(INDEX_COLUMNS);
    expect(total(fixes)).toBeLessThan(MORE + 100);
    expect(total(events)).toBeLessThan(20);
  }, 60_000);

  it('a fix page: its own fix whole, the few it names, and an index of the live ones', async () => {
    const { rows } = await db.query<{ id: string }>(
      `select id from public.site_fixes where number = 10005`,
    );
    const { got, fixes, events, edges } = await asking(fixReadOf(rows[0]!.id), 'none');
    expect(withColumn(fixes, 'packet')).toBe(1);
    expect(withColumn(fixes, 'title')).toBeLessThan(10);
    expect(total(fixes)).toBeLessThan(MORE + 100);
    expect(total(events)).toBeLessThan(20);
    expect(edges).toEqual([]);
    expect(got.dataset.fixes.find((f) => f.id === rows[0]!.id)!.packet).not.toBeNull();
  }, 60_000);
});
