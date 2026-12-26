/**
 * Issue #575: at most BIG_AUDITS_AT_ONCE big audits run at once and the others wait in a line the
 * running page shows. The claim step and the page's loader run here over PGlite with every migration.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CheckRequested } from '../../../../../inngest/check-events';
import { accountOf, anonymousCheck, doorDb, signUp } from '../../../__tests__/v2/_lib/door-pglite';
import { BIG_AUDITS_AT_ONCE, LINE_FRESH_S } from './big-audits';
import { othersRunning, placeInLine, type OpenCheck } from './big-line';
import { REAP_AFTER_S } from './limits';
import { loadCheckFor } from './load-for';
import type { StepDeps } from './steps/deps';
import { lifecycleSteps } from './steps/lifecycle';
import type { PipelineStore } from './store';
import { keepSite, publicDeps } from './test-support/public-checks';
import { sqlPipelineStore } from './test-support/sql-store';

describe('placeInLine', () => {
  const NOW = 1_000_000_000;
  const check = (id: string, over: Partial<OpenCheck> = {}): OpenCheck => ({
    id,
    siteId: `site-${id}`,
    status: 'queued',
    queuedAt: NOW - 60_000,
    heartbeatAt: NOW,
    big: true,
    ...over,
  });
  const running = (n: number) =>
    Array.from({ length: n }, (_, i) => check(`r${i}`, { status: 'running' }));

  it('is null while a place is left, and 1 when the last is taken', () => {
    const own = check('own');
    expect(placeInLine([...running(BIG_AUDITS_AT_ONCE - 1), own], 'own', NOW)).toBeNull();
    expect(placeInLine([...running(BIG_AUDITS_AT_ONCE), own], 'own', NOW)).toBe(1);
  });

  it('counts those queued earlier, and by id when queued at one moment', () => {
    const open = [
      ...running(BIG_AUDITS_AT_ONCE),
      check('b'),
      check('a'),
      check('z', { queuedAt: NOW - 90_000 }),
    ];
    expect(['z', 'a', 'b'].map((id) => placeInLine(open, id, NOW))).toEqual([1, 2, 3]);
  });

  it('leaves the last place to the check before it in line', () => {
    const open = [
      ...running(BIG_AUDITS_AT_ONCE - 1),
      check('first', { queuedAt: NOW - 90_000 }),
      check('second'),
    ];
    expect(placeInLine(open, 'first', NOW)).toBeNull();
    expect(placeInLine(open, 'second', NOW)).toBe(2);
  });

  it('gives no place to a small check, one with an old heartbeat, or one whose site is busy', () => {
    const before = { queuedAt: NOW - 90_000 };
    const others = [
      check('small', { ...before, big: false }),
      check('dead', { ...before, heartbeatAt: NOW - LINE_FRESH_S * 1000 - 1 }),
      check('busy', { ...before, siteId: 'site-r0' }),
    ];
    const open = [...running(BIG_AUDITS_AT_ONCE), ...others, check('own')];
    expect(placeInLine(open, 'own', NOW)).toBe(1);
    const fresh = check('dead', { ...before, heartbeatAt: NOW - LINE_FRESH_S * 1000 });
    expect(placeInLine([...open.filter((c) => c.id !== 'dead'), fresh], 'own', NOW)).toBe(2);
  });

  it('is null for a check that is running, or not open', () => {
    const open = running(BIG_AUDITS_AT_ONCE + 1);
    expect(placeInLine(open, 'r0', NOW)).toBeNull();
    expect(placeInLine(open, 'none', NOW)).toBeNull();
  });

  it('othersRunning leaves the check itself and small checks out', () => {
    const open = [...running(3), check('s', { status: 'running', big: false }), check('q')];
    expect(othersRunning(open, 'r0')).toBe(2);
    expect(othersRunning(open, 'q')).toBe(3);
  });
});

describe('six big audits (issue #575)', () => {
  let db: PGlite;
  let store: PipelineStore;
  let now: number;

  interface Audit {
    event: CheckRequested;
    userId: string;
  }

  /** A queued check of a site kept by an account of its own, on Pro unless `free`. */
  async function audit(n: number, { free = false } = {}): Promise<Audit> {
    const userId = await signUp(db, `owner-${n}@example.com`);
    const accountId = (await accountOf(db, userId)).id;
    if (!free) {
      await db.query(
        `update public.accounts set state = 'pro_trial', tier = 'pro', trial_variant = 'no_card',
                trial_ends_at = '2999-01-01T00:00:00Z', trial_used_at = '2020-01-01T00:00:00Z',
                state_history = state_history || jsonb_build_array(
                  jsonb_build_object('state', 'pro_trial', 'since', '2020-01-01T00:00:00.000Z'))
          where id = $1`,
        [accountId],
      );
    }
    const host = `site-${n}.example`;
    const { siteId, checkId } = await anonymousCheck(db, host, null);
    await keepSite(db, siteId, accountId);
    // Requested a second apart, in the order of `n`.
    await db.query(
      `update public.checks set queued_at = $2::timestamptz, heartbeat_at = $2::timestamptz where id = $1`,
      [checkId, new Date(now - 60_000 + n * 1000).toISOString()],
    );
    return {
      userId,
      event: {
        checkId,
        siteId,
        accountId,
        host,
        homepageUrl: `https://${host}`,
        trigger: 'manual',
        pageCap: free ? 500 : 2000,
      },
    };
  }

  const claim = async (a: Audit, over: Partial<PipelineStore> = {}) => {
    const deps = { store: { ...store, ...over }, env: {}, now: () => now } as unknown as StepDeps;
    const out = await lifecycleSteps(deps).claim(a.event, {
      runId: `run-${a.event.checkId}`,
      startedAt: null,
    });
    return out.outcome;
  };
  const statuses = async (audits: Audit[]) => {
    const { rows } = await db.query<{ id: string; status: string }>(
      `select id, status from public.checks`,
    );
    const by = new Map(rows.map((r) => [r.id, r.status]));
    return audits.map((a) => by.get(a.event.checkId));
  };
  /** What the audit's page reads for its owner: its status and place in line. */
  const page = async (a: Audit) => {
    const read = await loadCheckFor(
      publicDeps(db, () => now),
      a.event.checkId,
      { userId: a.userId } as never,
    );
    return read?.state === 'waiting' ? [read.status, read.place ?? null] : read;
  };
  const several = async (n: number) => {
    const out: Audit[] = [];
    for (let i = 0; i < n; i++) out.push(await audit(i));
    return out;
  };

  beforeEach(async () => {
    db = await doorDb();
    store = sqlPipelineStore(db);
    now = Date.now();
  });

  it('runs four and shows two as queued, with their places', async () => {
    const audits = await several(6);
    const outcomes = await Promise.all(audits.map((a) => claim(a)));
    expect(outcomes).toEqual([...Array(4).fill('claimed'), 'in_line', 'in_line']);
    expect(await statuses(audits)).toEqual([...Array(4).fill('running'), 'queued', 'queued']);
    expect(await page(audits[3]!)).toEqual(['running', null]);
    expect(await page(audits[4]!)).toEqual(['queued', 1]);
    expect(await page(audits[5]!)).toEqual(['queued', 2]);
  });

  it('counts an audit between crawl batches as running, and gives its place on when it ends', async () => {
    const audits = await several(6);
    for (const a of audits) await claim(a);
    // The first audit's batch is done and the next is not posted: nothing of it executes.
    const { checkId } = audits[0]!.event;
    const at = new Date(now).toISOString();
    await store.upsertBatch({
      check_id: checkId,
      batch: 1,
      kind: 'crawl',
      nonce: randomUUID().replaceAll('-', '').slice(0, 24),
      posted_at: at,
      summary: { urls: 50, max_seconds: 240 },
    } as never);
    await store.endBatch(checkId, 1, { status: 'done', finished_at: at } as never);
    expect(await claim(audits[4]!)).toBe('in_line');

    await store.fail(checkId, 'canceled', null);
    // The place is the first in line's, whoever asks first.
    expect(await claim(audits[5]!)).toBe('in_line');
    expect(await claim(audits[4]!)).toBe('claimed');
    expect(await claim(audits[5]!)).toBe('in_line');
    expect(await page(audits[5]!)).toEqual(['queued', 1]);
  });

  it('keeps an audit that waits for hours queued: the reaper fails only one that stopped asking', async () => {
    const audits = await several(6);
    for (const a of audits) await claim(a);
    now += (REAP_AFTER_S + 3600) * 1000;
    expect(await claim(audits[4]!)).toBe('in_line');
    const reaped = await store.reap(new Date(now - REAP_AFTER_S * 1000).toISOString());
    const ids = reaped.map((r) => r.checkId);
    expect(ids).not.toContain(audits[4]!.event.checkId);
    expect(ids).toContain(audits[5]!.event.checkId);
    expect((await statuses(audits))[4]).toBe('queued');
  });

  it('puts an audit back in line when the four places went between its count and its claim', async () => {
    const audits = await several(5);
    for (const a of audits.slice(0, 4)) await claim(a);
    const late = audits[4]!;
    // Its first count is one taken before the four were claimed.
    let reads = 0;
    const stale = { openChecks: async () => (reads++ === 0 ? [] : store.openChecks()) };
    expect(await claim(late, stale)).toBe('in_line');
    expect(reads).toBe(2);
    expect(await statuses(audits)).toEqual([...Array(4).fill('running'), 'queued']);
    expect(await page(late)).toEqual(['queued', 1]);
    await store.fail(audits[0]!.event.checkId, 'canceled', null);
    expect(await claim(late)).toBe('claimed');
  });

  it('leaves small audits out: they start while four big ones run, and take no big one’s place', async () => {
    const small = await audit(10, { free: true });
    const audits = await several(5);
    for (const a of audits.slice(0, 3)) await claim(a);
    expect(await claim(small)).toBe('claimed');
    expect(await claim(audits[3]!)).toBe('claimed');
    expect(await claim(audits[4]!)).toBe('in_line');
    const other = await audit(11, { free: true });
    expect(await page(other)).toEqual(['queued', null]);
    expect(await claim(other)).toBe('claimed');
  });
});
