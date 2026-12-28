/**
 * The repair history through the check's own steps (issue #627): discover, the crawl post, render,
 * build, persist and finalize, over stores in memory. The history store keeps the tables' rules
 * (test-support/memory-history.ts) and throws where the database would refuse a row. persistStep is a
 * stand-in that saves the built fixes, their events and the check's end; PGlite runs the real one
 * (persist-wiring.test.ts).
 *
 * The site: a home page linking ten pages, each linking one address that redirects twice. That is one
 * `redirect_chain` fix, whose originals are the ten pages.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GRADE_VERSION, RULE_VERSIONS, type RenderOutcome } from '@crawlmouse/engine/v2/pipeline';
import type { CrawlPage, Fix } from '@crawlmouse/types/v2';
import type { RunSoFar } from '../../../../../../inngest/check';
import type { CheckRequested } from '../../../../../../inngest/check-events';
import { recordedInput } from '../../../../../../packages/engine/fixtures/v2/build/recorded';
import {
  CHECK as ROWS_CHECK,
  crawlBatch,
  crawlRow,
  edge,
  SITE,
} from '../../../../../../packages/engine/fixtures/v2/build/rows';
import {
  fakeClient,
  memoryDailyBudget,
} from '../../../../../../packages/engine/src/v2/render/fakes';
import { getJson, putJson } from '../evidence';
import type { RepairHistoryStore } from '../history-store';
import type { PersistInput } from '../types';
import { fakeWorker, memoryStore, queuedCheck } from '../test-support/fakes';
import { memoryEvidenceStore } from '../test-support/memory-evidence';
import { memoryHistory } from '../test-support/memory-history';
import { UNUSED_PERSIST_DB } from '../test-support/unused-persist-db';
import { NO_DAILY_BUDGET } from './deps';
import type { StoredBuilt } from './finish';
import { checkSteps, type StepDeps } from './index';
import { pathOf } from './stored';

vi.mock('server-only', () => ({}));
const save = vi.hoisted(() => ({ run: (() => true) as (input: unknown) => boolean }));
vi.mock('../persist', async (original) => ({
  ...(await original<object>()),
  persistStep: async (_db: unknown, input: unknown) => ({
    next: null,
    outcome: { written: save.run(input), counts: {}, verified: [] },
  }),
}));

const HOST = 'repair.lab.crawlmouse.com';
const HOME = `https://${HOST}`;
const TARGET = `${HOME}/old-price`;
const NEW = `${HOME}/price`;
const ORIGINALS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map((n) => `${HOME}/${n}`);
const LAST = ORIGINALS[9]!;
const ACCOUNT = 'a0000000-0000-4000-8000-0000000000a1';
const ON = { V2_REPAIR_HISTORY: '1' };
const DAY = 86_400_000;
const T0 = Date.parse('2026-11-05T02:30:00Z');
const idOf = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** What one check meets on the site. */
interface Meets {
  /** The linked address still redirects twice. */
  chained: boolean;
  timedOut?: string[];
}

function crawlOf(checkId: string, { chained, timedOut = [] }: Meets) {
  const page = (url: string, links_out: number) =>
    crawlRow({ url, outcome: 'fetched', status: 200, links_out });
  const target: CrawlPage = chained
    ? {
        ...crawlRow({ url: TARGET, outcome: 'fetched', status: 200, final_url: NEW }),
        redirect: {
          hops: [
            { from: TARGET, status: 301, location: `${HOME}/newer-price` },
            { from: `${HOME}/newer-price`, status: 301, location: NEW },
          ],
          loop: false,
        },
      }
    : page(TARGET, 0);
  const reads = ORIGINALS.filter((u) => !timedOut.includes(u));
  const batch = crawlBatch(
    1,
    [
      page(HOME, ORIGINALS.length + 1),
      page(NEW, 0),
      target,
      ...reads.map((u) => page(u, 1)),
      ...timedOut.map((url) => crawlRow({ url, outcome: 'failed' })),
    ],
    [edge(HOME, NEW), ...ORIGINALS.map((u) => edge(HOME, u)), ...reads.map((u) => edge(u, TARGET))],
  );
  return JSON.parse(JSON.stringify(batch).replaceAll(ROWS_CHECK, checkId)) as typeof batch;
}

/** One site over several checks, with the switch as `env` has it. */
function world({ account = ACCOUNT as string | null, env = ON as Record<string, string> } = {}) {
  const site = { ...recordedInput().site, id: SITE, account_id: account, host: HOST };
  const clock = { now: T0 };
  const memory = memoryStore(site, [], () => new Date(clock.now).toISOString());
  const { rows, fixes, events, store } = memory;
  const evidence = memoryEvidenceStore();
  const history = memoryHistory({
    fix: (id) => fixes.find((f) => f.id === id),
    kept: () => site.account_id !== null,
    check: (id) => rows.has(id),
  });
  const { worker, posted } = fakeWorker(new Map());
  const client = fakeClient([]);
  const deps: StepDeps = {
    store,
    evidence,
    persistDb: UNUSED_PERSIST_DB,
    history: history.store,
    worker: () => worker,
    now: () => clock.now,
    nonce: () => 'nonce-0000000000000001',
    env: { VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40), ...env },
    render: {
      client,
      caps: { perCheckMs: 3_600_000, perDayMs: 36_000_000 },
      daily: NO_DAILY_BUDGET,
      inFlight: 1,
      admit: async () => {},
    },
    discover: {
      fetch: (async (url: string) => ({
        status: 404,
        body: '',
        headers: {},
        finalUrl: url,
      })) as never,
      userAgent: 'UA',
      now: () => clock.now,
    },
  };
  const steps = checkSteps(deps);
  /** Fixes the save withholds: they moved since the build read them. */
  const withheld = new Set<string>();
  save.run = (input) => {
    const { built } = input as PersistInput;
    const row = rows.get(built.check.id)!;
    if (row.status !== 'running') return false;
    for (const f of built.fixes) {
      if (withheld.has(f.id)) continue;
      const i = fixes.findIndex((o) => o.id === f.id);
      if (i < 0) fixes.push(f);
      else fixes[i] = f;
    }
    events.push(...built.fix_events.filter((e) => !withheld.has(e.fix_id)));
    row.status = 'finished';
    return true;
  };

  const eventOf = (n: number, over: Partial<CheckRequested> = {}): CheckRequested => ({
    checkId: idOf(n),
    siteId: SITE,
    accountId: site.account_id,
    host: HOST,
    homepageUrl: HOME,
    trigger: 'first_audit',
    pageCap: 500,
    ...over,
  });
  /** Check `n` as claimed on day `n`. */
  const start = (n: number, event: CheckRequested) => {
    clock.now = T0 + n * DAY;
    const at = new Date(clock.now).toISOString();
    rows.set(idOf(n), {
      ...queuedCheck(idOf(n), SITE, at, GRADE_VERSION),
      trigger: event.trigger,
      status: 'running',
      started_at: at,
      inngest_run_id: 'run',
      heartbeat_at: at,
    });
  };
  /** Check `n` crawled as `meets` says and built; its stored built file. */
  const build = async (n: number, meets: Meets, over: Partial<CheckRequested> = {}) => {
    const event = eventOf(n, over);
    start(n, event);
    const path = pathOf(event, 'batch-1');
    await putJson(evidence, path, crawlOf(event.checkId, meets));
    await store.upsertBatch({
      check_id: event.checkId,
      batch: 1,
      kind: 'crawl',
      nonce: 'nonce-0000000000000001',
      posted_at: new Date(clock.now).toISOString(),
      summary: {},
    });
    await store.endBatch(event.checkId, 1, {
      status: 'done',
      finished_at: new Date(clock.now).toISOString(),
      result_path: path,
    });
    await putJson(evidence, pathOf(event, 'seeds'), [
      { url: `${HOME}/`, source: 'homepage', lastmod: null },
    ]);
    await putJson(evidence, pathOf(event, 'render'), NO_RENDER);
    clock.now += 600_000;
    await steps.build(event, SO);
    return { event, stored: (await getJson(evidence, pathOf(event, 'built'))) as StoredBuilt };
  };
  /** The whole of check `n`: built, saved, and answered with what the save said. */
  const check = async (n: number, meets: Meets, over: Partial<CheckRequested> = {}) => {
    const { event, stored } = await build(n, meets, over);
    const out = await steps.persist(event);
    return { event, stored, out };
  };
  const fix = () => fixes.find((f) => f.type === 'redirect_chain')!;
  /** A person marks the fix done, an hour after the last check. */
  const markDone = () => {
    clock.now += 3_600_000;
    fixes[fixes.indexOf(fix())] = { ...fix(), status: 'marked_done' };
    events.push({
      id: `e0000000-0000-4000-8000-${String(events.length + 1).padStart(12, '0')}`,
      fix_id: fix().id,
      at: new Date(clock.now).toISOString(),
      kind: 'marked_done',
      by_seat_id: null,
    });
  };
  const originalsOf = () => history.originals.filter((o) => o.fix_id === fix().id);
  const rechecksOf = () => history.rechecks.filter((r) => r.fix_id === fix().id);
  return {
    ...memory,
    site,
    clock,
    evidence,
    history,
    posted,
    client,
    deps,
    steps,
    withheld,
    eventOf,
    start,
    build,
    check,
    fix,
    markDone,
    originalsOf,
    rechecksOf,
  };
}

const NO_RENDER: RenderOutcome = {
  pages: [],
  browser_ms: 0,
  estimate: { site_text_share: null, label: null } as never,
  settle_failed: false,
};
const CHAINED: Meets = { chained: true };
const FIXED: Meets = { chained: false };

let warned: { event?: string; stage?: string }[];
beforeEach(() => {
  warned = [];
  vi.spyOn(console, 'warn').mockImplementation((line: string) => {
    warned.push(JSON.parse(line) as (typeof warned)[number]);
  });
});
afterEach(() => vi.restoreAllMocks());
const failures = () => warned.filter((w) => w.event === 'repair_history.failed');

describe('with the switch off', () => {
  it.each([[{}], [{ V2_REPAIR_HISTORY: '0' }]])(
    'reads and writes no history, and stores the built check as before (%j)',
    async (env) => {
      const off = world({ env });
      const { stored, out } = await off.check(1, CHAINED);
      // This crawl has no crawler tests, so a re-check would continue later; as its last run it is saved.
      const last = { n: 2, firstBatch: 1 };
      await off.check(2, FIXED, { trigger: 'fix_recheck', continuation: last });
      expect(out.written).toBe(true);
      expect(off.history.calls).toEqual([]);
      expect(Object.keys(stored).sort()).toEqual(['built', 'cut', 'read', 'vantage']);
      expect('repair_history' in stored.built).toBe(false);
      expect(failures()).toEqual([]);

      // The built check is the one the switch adds its two fields to, and nothing else differs.
      const on = await world().check(1, CHAINED);
      const { repair_history, ...rest } = on.stored.built;
      expect(repair_history).toBeDefined();
      expect(rest).toEqual(stored.built);
    },
  );

  it('asks a re-check for no original, and leaves the evidence it did before', async () => {
    const w = world();
    await w.check(1, CHAINED);
    const off = checkSteps({ ...w.deps, env: { ...w.deps.env, V2_REPAIR_HISTORY: undefined } });
    const calls = w.history.calls.length;
    const event = w.eventOf(2, { trigger: 'fix_recheck' });
    w.start(2, event);
    await off.discover(event, SO);
    await off.post(event, { kind: 'crawl', batch: 1, stage: null }, SO);
    expect(w.posted.at(-1)).toMatchObject({ kind: 'crawl', urls: [HOME] });
    expect(w.history.calls).toHaveLength(calls);
    expect(w.evidence.objects.has(pathOf(event, 'recheck-originals'))).toBe(false);
  });
});

describe('the originals and their re-checks', () => {
  it('carries the addresses to the save, which freezes them once, then stores one re-check', async () => {
    const w = world();
    const { stored } = await w.check(1, CHAINED);
    const affected = stored.built.repair_history!.affected.find(
      (a) => a.rule_id === 'redirect_chain',
    );
    expect(affected).toMatchObject({ urls: ORIGINALS, rule_version: RULE_VERSIONS.redirect_chain });
    expect(w.originalsOf()).toEqual([
      {
        fix_id: w.fix().id,
        generation: 1,
        fingerprint: w.fix().fingerprint,
        rule_id: 'redirect_chain',
        rule_version: 1,
        urls: ORIGINALS,
        baseline_check_id: idOf(1),
        baseline_kind: 'first_seen',
      },
    ]);
    // The check that froze them is not a re-check of them.
    expect(w.rechecksOf()).toEqual([]);

    await w.check(2, CHAINED);
    expect(w.originalsOf()).toHaveLength(1);
    expect(w.rechecksOf()).toMatchObject([
      {
        generation: 1,
        check_id: idOf(2),
        last_confirmed_check_id: idOf(2),
        confirmed_count: 1,
        failed_urls: ORIGINALS,
        unknown_urls: [],
        retired_urls: [],
        not_rechecked_urls: [],
        new_failures: 0,
        rule_version: 1,
      },
    ]);
    expect(failures()).toEqual([]);
  });

  it('confirms the latest row for the same result, inserts for another, and a retry does neither', async () => {
    const w = world();
    await w.check(1, CHAINED);
    await w.check(2, CHAINED);
    const third = await w.check(3, CHAINED);
    expect(w.rechecksOf()).toMatchObject([
      { check_id: idOf(2), last_confirmed_check_id: idOf(3), confirmed_count: 2 },
    ]);
    const retried = async (event: CheckRequested) => {
      const before = JSON.stringify([w.history.originals, w.history.rechecks]);
      expect(await w.steps.persist(event)).toMatchObject({ written: false, next: null });
      expect(JSON.stringify([w.history.originals, w.history.rechecks])).toBe(before);
    };
    await retried(third.event);

    const fourth = await w.check(4, { chained: true, timedOut: [LAST] });
    expect(w.rechecksOf()).toHaveLength(2);
    expect(w.rechecksOf()[1]).toMatchObject({
      check_id: idOf(4),
      confirmed_count: 1,
      failed_urls: ORIGINALS.filter((u) => u !== LAST),
      unknown_urls: [LAST],
    });
    await retried(fourth.event);

    // The first result again is a change from the latest row, so it is a row of its own.
    await w.check(5, CHAINED);
    expect(w.rechecksOf().map((r) => [r.check_id, r.confirmed_count])).toEqual([
      [idOf(2), 2],
      [idOf(4), 1],
      [idOf(5), 1],
    ]);
    expect(failures()).toEqual([]);
  });

  it('writes the history a retry finds missing after the check was saved', async () => {
    const w = world();
    const { event } = await w.build(1, CHAINED);
    // The first attempt saved the check and stopped before its history.
    save.run({ built: ((await getJson(w.evidence, pathOf(event, 'built'))) as StoredBuilt).built });
    expect(w.history.originals).toEqual([]);
    expect((await w.steps.persist(event)).written).toBe(false);
    expect(w.originalsOf()).toHaveLength(1);
  });

  it('writes nothing for a save that found its check failed', async () => {
    const w = world();
    const { event } = await w.build(1, CHAINED);
    w.rows.get(event.checkId)!.status = 'failed';
    await w.steps.persist(event);
    expect(w.history.originals).toEqual([]);
  });

  it('is first_check_after_switch for a fix that existed before the switch', async () => {
    const w = world();
    const off = checkSteps({ ...w.deps, env: { VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40) } });
    const first = await w.build(1, CHAINED);
    await off.build(first.event, SO);
    await off.persist(first.event);
    expect(w.history.originals).toEqual([]);
    await w.check(2, CHAINED);
    expect(w.originalsOf()).toMatchObject([
      { baseline_kind: 'first_check_after_switch', baseline_check_id: idOf(2) },
    ]);
  });

  it('is first_check_after_switch for an audit kept while it waited or ran', async () => {
    const waited = world();
    await waited.check(1, CHAINED, { keptLater: true });
    expect(waited.fix().first_seen_check_id).toBe(idOf(1));
    expect(waited.originalsOf()).toMatchObject([{ baseline_kind: 'first_check_after_switch' }]);

    const ran = world();
    await ran.check(1, CHAINED, { accountId: null });
    expect(ran.originalsOf()).toMatchObject([{ baseline_kind: 'first_check_after_switch' }]);
  });

  it('writes and reads nothing for an audit no account keeps, and starts at the next check once kept', async () => {
    const w = world({ account: null });
    const { stored } = await w.check(1, CHAINED);
    expect(w.history.calls).toEqual([]);
    expect('repair_history' in stored.built).toBe(false);
    w.site.account_id = ACCOUNT;
    await w.check(2, CHAINED);
    expect(w.originalsOf()).toMatchObject([
      { baseline_kind: 'first_check_after_switch', baseline_check_id: idOf(2) },
    ]);
  });

  it('freezes the next generation when the rule version changed, and re-checks that one from then on', async () => {
    const w = world();
    await w.check(1, CHAINED);
    // The row as an engine with another version of the rule stored it.
    Object.assign(w.history.originals.find((o) => o.fix_id === w.fix().id)!, { rule_version: 9 });
    await w.check(2, { chained: true, timedOut: [LAST] });
    expect(w.originalsOf()).toMatchObject([
      { generation: 1, rule_version: 9, urls: ORIGINALS },
      {
        generation: 2,
        rule_version: 1,
        baseline_kind: 'rule_version_change',
        baseline_check_id: idOf(2),
        urls: ORIGINALS.filter((u) => u !== LAST),
      },
    ]);
    expect(w.rechecksOf()).toEqual([]);
    await w.check(3, CHAINED);
    expect(w.originalsOf()).toHaveLength(2);
    // The tenth page is outside the second generation: it is counted, and named nowhere.
    expect(w.rechecksOf()).toMatchObject([{ generation: 2, check_id: idOf(3), new_failures: 1 }]);
    expect(w.rechecksOf()[0]!.failed_urls).not.toContain(LAST);
  });

  it('a rule version change does not close the earlier defect', async () => {
    const w = world();
    await w.check(1, CHAINED);
    Object.assign(w.history.originals.find((o) => o.fix_id === w.fix().id)!, { rule_version: 9 });
    w.markDone();
    await w.check(2, FIXED);
    expect(w.fix().status).not.toBe('verified_resolved');
    expect(w.rechecksOf()).toEqual([]);
  });

  it('leaves out a fix whose rows the save withheld', async () => {
    const w = world();
    await w.check(1, CHAINED);
    w.withheld.add(w.fix().id);
    await w.check(2, CHAINED);
    expect(w.rechecksOf()).toEqual([]);
    w.withheld.clear();
    await w.check(3, CHAINED);
    expect(w.rechecksOf()).toMatchObject([{ check_id: idOf(3) }]);
  });
});

describe('the stored lists', () => {
  /** Check 1 of a new world saved with `urls` as what redirect_chain found. */
  const frozen = async (urls: string[]) => {
    const w = world();
    const { event, stored } = await w.build(1, CHAINED);
    const found = stored.built.repair_history!.affected.find(
      (a) => a.rule_id === 'redirect_chain',
    )!;
    found.urls = urls;
    await putJson(w.evidence, pathOf(event, 'built'), stored);
    expect((await w.steps.persist(event)).written).toBe(true);
    return w.originalsOf();
  };

  it('are in byte order, as the detector spelled them, each once', async () => {
    // JavaScript's own order puts the second of these first.
    const [tilde, rat] = [`${HOME}/\uff5e`, `${HOME}/\u{1f400}`];
    expect([tilde, rat].sort()).toEqual([rat, tilde]);
    const rows = await frozen([rat, `${HOME}/B/`, tilde, `${HOME}/a`, rat]);
    expect(rows[0]!.urls).toEqual([`${HOME}/B/`, `${HOME}/a`, tilde, rat]);
    expect(failures()).toEqual([]);
  });

  it('are not stored, cut or made up when there are none, too many, or one is out of bounds', async () => {
    const many = Array.from({ length: 2_001 }, (_, i) => `${HOME}/p-${i}`);
    expect(await frozen([])).toEqual([]);
    expect(await frozen(many)).toEqual([]);
    expect(await frozen([`${HOME}/a`, `${HOME}/${'x'.repeat(2_048)}`])).toEqual([]);
    expect(await frozen(many.filter((_, i) => i < 2_000))).toHaveLength(1);
    expect(failures()).toEqual([]);
  });
});

describe('verification', () => {
  it('9 of 10 with one timeout stays open; 10 of 10 verifies; a later failure reopens', async () => {
    const w = world();
    await w.check(1, CHAINED);
    w.markDone();
    await w.check(2, { chained: false, timedOut: [LAST] });
    expect(w.fix().status).not.toBe('verified_resolved');
    expect(w.rechecksOf()).toMatchObject([{ failed_urls: [], unknown_urls: [LAST] }]);

    await w.check(3, FIXED);
    expect(w.fix().status).toBe('verified_resolved');
    expect(w.rechecksOf()[1]).toMatchObject({
      check_id: idOf(3),
      failed_urls: [],
      unknown_urls: [],
      retired_urls: [],
      not_rechecked_urls: [],
    });

    const { stored } = await w.check(4, CHAINED);
    expect(stored.built.repair_history!.rechecks.find((r) => r.fix_id === w.fix().id)!.state).toBe(
      'reopened',
    );
    expect(w.fix().status).toBe('reopened');
    expect(w.originalsOf()).toHaveLength(1);
  });

  it('with the switch off the same 9 of 10 verifies, as before', async () => {
    const w = world({ env: {} });
    await w.check(1, CHAINED);
    w.markDone();
    await w.check(2, { chained: false, timedOut: [LAST] });
    expect(w.fix().status).toBe('verified_resolved');
  });
});

describe('a history error leaves the check saved', () => {
  it('a build that cannot read the history builds as with the switch off', async () => {
    const w = world();
    w.history.failing.add('generations');
    const { stored, out } = await w.check(1, CHAINED);
    expect(out.written).toBe(true);
    expect(w.rows.get(idOf(1))!.status).toBe('finished');
    const off = await world({ env: {} }).check(1, CHAINED);
    expect(stored).toEqual(off.stored);
    expect(failures()).toMatchObject([{ stage: 'build_read', check_id: idOf(1) }]);
  });

  it.each<[keyof RepairHistoryStore, string]>([
    ['generations', 'save'],
    ['latestRechecks', 'save'],
    ['freeze', 'freeze'],
    ['record', 'record'],
    ['confirm', 'confirm'],
  ])(
    'a save whose %s fails is finished, and the failure is logged as %s',
    async (method, stage) => {
      const w = world();
      await w.check(1, CHAINED);
      await w.check(2, CHAINED);
      const { event } = await w.build(3, CHAINED);
      w.history.failing.add(method);
      expect(await w.steps.persist(event)).toEqual({ written: true, next: null });
      expect(w.rows.get(event.checkId)!.status).toBe('finished');
      expect(failures()).toMatchObject([{ stage, check_id: event.checkId }]);
    },
  );

  it('a refused originals row does not keep a re-check from being written', async () => {
    const w = world();
    await w.check(1, CHAINED);
    w.history.failing.add('freeze');
    await w.check(2, CHAINED);
    expect(w.rechecksOf()).toHaveLength(1);
  });
});

const SO: RunSoFar = {
  startedAt: T0 + 2 * DAY,
  pageCap: 500,
  crawlFrom: null,
  pagesCrawled: 0,
  linksFound: 0,
  release: null,
  busyMs: 0,
  busyBeforeCrawlMs: 0,
  waitingSince: null,
  discovered: null,
};

describe('a fix_recheck', () => {
  /** Check 2 discovered and its first crawl batch posted; the addresses asked. */
  const asked = async (w: ReturnType<typeof world>, over: Partial<CheckRequested> = {}) => {
    const event = w.eventOf(2, { trigger: 'fix_recheck', ...over });
    w.start(2, event);
    await w.steps.discover(event, SO);
    await w.steps.post(event, { kind: 'crawl', batch: 1, stage: null }, SO);
    const body = w.posted.at(-1)!;
    return { event, urls: body.kind === 'crawl' ? body.urls : [] };
  };
  /** A second fix of the site, with its own originals. */
  const addFix = (w: ReturnType<typeof world>, over: Partial<Fix>, urls: string[]) => {
    const n = w.fixes.length + 50;
    const fix: Fix = {
      ...w.fix(),
      id: `f0000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      fingerprint: String(n).padStart(16, '0'),
      number: n,
      rank: n,
      ...over,
    };
    w.fixes.push(fix);
    w.history.originals.push({
      fix_id: fix.id,
      generation: 1,
      fingerprint: fix.fingerprint,
      rule_id: fix.type,
      rule_version: RULE_VERSIONS[fix.type],
      urls,
      baseline_check_id: idOf(1),
      baseline_kind: 'first_seen',
    });
    return fix;
  };

  it('asks for the originals right after the home page', async () => {
    const w = world();
    await w.check(1, CHAINED);
    const { urls } = await asked(w);
    expect(urls).toEqual([HOME, ...ORIGINALS]);
  });

  it('takes the fixes marked done first, then the other unresolved ones, and no resolved one', async () => {
    const w = world();
    await w.check(1, CHAINED);
    addFix(w, { status: 'verified_resolved', rank: null }, [`${HOME}/resolved`]);
    addFix(w, { status: 'marked_done' }, [`${HOME}/marked`]);
    expect((await asked(w)).urls).toEqual([HOME, `${HOME}/marked`, ...ORIGINALS]);
  });

  it('stays within the check’s page cap', async () => {
    const w = world();
    await w.check(1, CHAINED);
    const { event, urls } = await asked(w, { pageCap: 4 });
    expect(urls).toEqual([HOME, ...ORIGINALS.filter((_, i) => i < 3)]);
    const stored = (await getJson(w.evidence, pathOf(event, 'recheck-originals'))) as {
      crawl: string[];
    };
    expect(stored.crawl).toHaveLength(4);
  });

  it.each([
    ['another trigger', { trigger: 'manual' as const }],
    ['a site no account keeps', { accountId: null }],
  ])('%s keeps the ordinary crawl', async (_what, over) => {
    const w = world();
    await w.check(1, CHAINED);
    const { event, urls } = await asked(w, over);
    expect(urls).toEqual([HOME]);
    expect(w.evidence.objects.has(pathOf(event, 'recheck-originals'))).toBe(false);
  });

  it('keeps the ordinary crawl when the history cannot be read, and says so', async () => {
    const w = world();
    await w.check(1, CHAINED);
    w.history.failing.add('originals');
    expect((await asked(w)).urls).toEqual([HOME]);
    expect(failures()[0]).toMatchObject({ stage: 'recheck_read', check_id: idOf(2) });
  });

  it('prefers the originals of a rendered rule in the render, and finalize removes the list', async () => {
    const w = world();
    await w.check(1, CHAINED);
    addFix(w, { type: 'client_rendered_template', status: 'marked_done' }, [ORIGINALS[7]!]);
    const { event } = await asked(w);
    const lists = await getJson(w.evidence, pathOf(event, 'recheck-originals'));
    expect(lists).toMatchObject({ render: [ORIGINALS[7]] });

    // The crawl of check 2, read; then its render, on a budget that lets every pick through.
    await putJson(w.evidence, pathOf(event, 'batch-1'), crawlOf(event.checkId, FIXED));
    await w.store.endBatch(event.checkId, 1, {
      status: 'done',
      finished_at: new Date(w.clock.now).toISOString(),
      result_path: pathOf(event, 'batch-1'),
    });
    const render = { ...w.deps.render, daily: memoryDailyBudget() };
    await checkSteps({ ...w.deps, render }).render(event, SO);
    const outcome = (await getJson(w.evidence, pathOf(event, 'render'))) as RenderOutcome;
    expect(outcome.pages.map((p) => p.url)).toContain(ORIGINALS[7]);
    expect(w.client.calls.map((c) => c.url)).toContain(ORIGINALS[7]);

    await w.steps.finalize(event);
    expect(w.evidence.objects.has(pathOf(event, 'recheck-originals'))).toBe(false);
  });
});
