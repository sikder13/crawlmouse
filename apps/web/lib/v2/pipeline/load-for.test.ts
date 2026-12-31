import { gzipSync } from 'node:zlib';
import type { PGlite } from '@electric-sql/pglite';
import { checkMap, type BuiltCheck } from '@crawlmouse/engine/v2/pipeline';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedBuild } from '../../../../../packages/engine/fixtures/v2/build/recorded';
import { accountOf, anonymousCheck, doorDb, signUp } from '../../../__tests__/v2/_lib/door-pglite';
import { FAILURE_REASONS } from '../../../../../inngest/check-events';
import type { EntitlementClock } from '../../entitlement-v2';
import { gzipJson } from './evidence';
import { loadCheck } from './load';
import { linksNotAllHeld } from '../view/segment/links-facts';
import { fixPlanOf, loadCheckFor, storedDrawing } from './load-for';
import type { Viewer } from './public';
import {
  FIRST,
  SECOND,
  keepSite,
  persistBuild,
  publicDeps,
  secondInput,
  type TestDeps,
} from './test-support/public-checks';
import { evidencePath } from './types';

/** After each recorded check was queued and before any of them expires. */
const NOW = Date.parse('2026-11-07T00:00:00Z');
const anonymous: Viewer = { userId: null };

describe('loadCheckFor: the five states', () => {
  let db: PGlite;
  let deps: TestDeps;

  beforeAll(async () => {
    db = await doorDb();
    deps = publicDeps(db, () => NOW);
  }, 120_000);

  it('answers null for an id that names no check', async () => {
    expect(await loadCheckFor(deps, '00000000-0000-4000-8000-000000000000', anonymous)).toBeNull();
  });

  it('a queued check is waiting, with what its row holds', async () => {
    const { checkId } = await anonymousCheck(db, 'queued.example', new Date(NOW + 60_000));
    const read = await loadCheckFor(deps, checkId, anonymous);
    expect(read).toMatchObject({
      state: 'waiting',
      checkId,
      host: 'queued.example',
      status: 'queued',
      startedAt: null,
      progress: null,
      deferredUntil: null,
      kept: false,
    });
  });

  it('a running check is waiting, with its progress; a deferred one is waiting', async () => {
    const running = await anonymousCheck(db, 'running.example', new Date(NOW + 60_000));
    const progress = {
      steps: [{ phase: 'crawl', state: 'now' }],
      pages_crawled: 7,
      pages_estimated: null,
      links_found: 12,
      elapsed_ms: 900,
      recent_fetches: [],
    };
    await db.query(
      `update public.checks set status = 'running', started_at = now(), heartbeat_at = now(),
              inngest_run_id = 'run', progress = $2::jsonb where id = $1`,
      [running.checkId, JSON.stringify(progress)],
    );
    expect(await loadCheckFor(deps, running.checkId, anonymous)).toMatchObject({
      state: 'waiting',
      status: 'running',
      progress,
      deferredUntil: null,
    });

    const deferred = await anonymousCheck(db, 'deferred.example', new Date(NOW + 60_000));
    await db.query(
      `update public.checks set status = 'deferred', deferred_until = '2026-11-07T01:20:00Z'
        where id = $1`,
      [deferred.checkId],
    );
    const read = await loadCheckFor(deps, deferred.checkId, anonymous);
    expect(read).toMatchObject({ state: 'waiting', status: 'deferred' });
    // When the rest resumes, as the row holds it (R1): the deferred page says it.
    expect(
      read?.state === 'waiting' && read.deferredUntil !== null && Date.parse(read.deferredUntil),
    ).toBe(Date.parse('2026-11-07T01:20:00Z'));
  });

  it.each(FAILURE_REASONS)('a check failed as %s is failed with that reason', async (reason) => {
    const { checkId } = await anonymousCheck(db, `${reason}.example`, new Date(NOW + 60_000));
    await db.query(
      `update public.checks set status = 'failed', failure_reason = $2,
              started_at = '2026-11-06T11:59:00Z', finished_at = '2026-11-06T12:00:00Z'
        where id = $1`,
      [checkId, reason],
    );
    const read = await loadCheckFor(deps, checkId, anonymous);
    expect(read).toMatchObject({ state: 'failed', reason, kept: false });
    expect(read?.state === 'failed' && Date.parse(read.failedAt)).toBe(
      Date.parse('2026-11-06T12:00:00Z'),
    );
  });

  // Issue #586: a cancel and the run's time limit are stored alike; the row's times can rule out the limit.
  it.each([
    ['canceled', '2026-11-06T12:00:00Z', true],
    ['canceled', '2026-11-06T14:03:40Z', undefined],
    ['stalled', '2026-11-06T12:00:00Z', undefined],
  ] as const)(
    'a check failed as %s, stopped at %s: cancelled %s',
    async (reason, at, cancelled) => {
      const { checkId } = await anonymousCheck(
        db,
        `cause-${reason}-${Date.parse(at)}.example`,
        new Date(NOW + 60_000),
      );
      await db.query(
        `update public.checks set status = 'failed', failure_reason = $2,
              started_at = '2026-11-06T11:59:00Z', finished_at = $3
        where id = $1`,
        [checkId, reason, at],
      );
      const read = await loadCheckFor(deps, checkId, anonymous);
      expect(read?.state === 'failed' && [read.reason, read.cancelled]).toEqual([
        reason,
        cancelled,
      ]);
    },
  );

  // Q1's break R3b: a check that read nothing because our crawl backed off at the site's 429s.
  it.each([
    ['six_consecutive_429_responses', 'crawl', true],
    ['three_429_responses', 'crawl', true],
    ['four_consecutive_challenged_pages', 'crawl', false],
    ['three_429_responses', 'access', false],
    [null, 'crawl', false],
  ] as const)(
    'a nothing_read check whose %s batch (%s) stopped it: backoff %s',
    async (stoppedBy, kind, backoff) => {
      const { checkId } = await anonymousCheck(
        db,
        `backoff-${stoppedBy}-${kind}.example`,
        new Date(NOW + 60_000),
      );
      await db.query(
        `update public.checks set status = 'failed', failure_reason = 'nothing_read',
                started_at = '2026-11-06T11:59:00Z', finished_at = '2026-11-06T12:00:00Z'
          where id = $1`,
        [checkId],
      );
      await db.query(
        `insert into public.crawl_batches (check_id, batch, kind, nonce, status, posted_at,
                                           finished_at, summary)
         values ($1, 1, $2, 'nonce-nonce-nonce-1', 'done', now(), now(), $3::jsonb)`,
        [
          checkId,
          kind,
          JSON.stringify({
            pages: 0,
            links: 0,
            access_tests: 0,
            partial: true,
            release: null,
            stopped_by: stoppedBy,
          }),
        ],
      );
      expect(await loadCheckFor(deps, checkId, anonymous)).toMatchObject({
        state: 'failed',
        reason: 'nothing_read',
        backoff,
      });
    },
  );

  // ebay (staging fe4ab547): every page answered 403. The failed page names what the pages answered,
  // read from the crawl batches' summaries; anything short of every crawl batch saying so names none.
  describe('a nothing_read check’s answers: what its pages answered, when none answered 2xx', () => {
    type A = { status: number; challenged: boolean; moved_to: string | null; pages: number };
    const ans = (status: number, pages: number, more: Partial<A> = {}): A => ({
      status,
      challenged: false,
      moved_to: null,
      pages,
      ...more,
    });
    const failedWith = async (
      name: string,
      reason: string,
      batches: { kind: 'crawl' | 'access'; answers?: A[] }[],
    ) => {
      const { checkId } = await anonymousCheck(db, `${name}.example`, new Date(NOW + 60_000));
      await db.query(
        `update public.checks set status = 'failed', failure_reason = $2,
                started_at = '2026-11-06T11:59:00Z', finished_at = '2026-11-06T12:00:00Z'
          where id = $1`,
        [checkId, reason],
      );
      for (const [i, b] of batches.entries()) {
        await db.query(
          `insert into public.crawl_batches (check_id, batch, kind, nonce, status, posted_at,
                                             finished_at, summary)
           values ($1, $2, $3, $4, 'done', now(), now(), $5::jsonb)`,
          [
            checkId,
            i + 1,
            b.kind,
            `nonce-nonce-nonce-${i + 1}`,
            JSON.stringify({
              pages: 0,
              links: 0,
              access_tests: 0,
              partial: false,
              release: null,
              stopped_by: null,
              ...(b.answers && { answers: b.answers }),
            }),
          ],
        );
      }
      const read = await loadCheckFor(deps, checkId, anonymous);
      return read?.state === 'failed' ? read.answered : 'not failed';
    };

    it('sums every crawl batch’s answers by status, challenge and host, most pages first', async () => {
      expect(
        await failedWith('refused-403', 'nothing_read', [
          {
            kind: 'crawl',
            answers: [ans(403, 480), ans(503, 4, { challenged: true })],
          },
          {
            kind: 'crawl',
            answers: [ans(403, 2), ans(404, 18), ans(301, 1, { moved_to: 'new.example' })],
          },
          // An access batch's pages are the crawler tests', not the crawl's: never counted.
          { kind: 'access', answers: [ans(200, 5)] },
        ]),
      ).toEqual([
        ans(403, 482),
        ans(404, 18),
        ans(503, 4, { challenged: true }),
        ans(301, 1, { moved_to: 'new.example' }),
      ]);
    });

    it.each([
      [
        'a 2xx answered',
        'refused-2xx',
        'nothing_read',
        [{ kind: 'crawl', answers: [ans(403, 3), ans(200, 1)] }],
      ],
      [
        'a crawl batch was read before answers were kept',
        'refused-old',
        'nothing_read',
        [{ kind: 'crawl', answers: [ans(403, 3)] }, { kind: 'crawl' }],
      ],
      ['no page answered', 'refused-none', 'nothing_read', [{ kind: 'crawl', answers: [] }]],
      ['there is no crawl batch', 'refused-nobatch', 'nothing_read', []],
      [
        'the check failed for another reason',
        'refused-other',
        'internal',
        [{ kind: 'crawl', answers: [ans(403, 3)] }],
      ],
    ] as const)('is empty when %s', async (_, name, reason, batches) => {
      expect(await failedWith(name, reason, [...batches] as never)).toEqual([]);
    });
  });

  // bombas (staging 719094c5): robots.txt answered 429, read as a challenge. webflow (cd710b21): the
  // request failed with no status. The failed page reads what the crawl batches kept of it.
  describe('a check that read nothing: the homepage robots.txt it could not use', () => {
    const failedWith = async (
      name: string,
      reason: string,
      batches: { kind: 'crawl' | 'access'; robots?: readonly unknown[] }[],
    ) => {
      const { checkId } = await anonymousCheck(db, `${name}.example`, new Date(NOW + 60_000));
      await db.query(
        `update public.checks set status = 'failed', failure_reason = $2,
                started_at = '2026-11-06T11:59:00Z', finished_at = '2026-11-06T12:00:00Z'
          where id = $1`,
        [checkId, reason],
      );
      for (const [i, b] of batches.entries()) {
        await db.query(
          `insert into public.crawl_batches (check_id, batch, kind, nonce, status, posted_at,
                                             finished_at, summary)
           values ($1, $2, $3, $4, 'done', now(), now(), $5::jsonb)`,
          [
            checkId,
            i + 1,
            b.kind,
            `nonce-nonce-nonce-${i + 1}`,
            JSON.stringify({
              pages: 0,
              links: 0,
              access_tests: 0,
              partial: true,
              release: null,
              stopped_by: null,
              ...(b.robots && { robots_unreachable: b.robots }),
            }),
          ],
        );
      }
      const read = await loadCheckFor(deps, checkId, anonymous);
      return read?.state === 'failed' ? read.robots : 'not failed';
    };
    const home = (name: string) => `https://${name}.example`;

    it.each([
      ['nothing_read', 'robots-challenged', 'challenged', 429],
      ['site_unreachable', 'robots-network', 'network', null],
    ] as const)(
      'a %s check reads its homepage origin’s (%s)',
      async (reason, name, why, status) => {
        expect(
          await failedWith(name, reason, [
            {
              kind: 'crawl',
              robots: [{ origin: `https://www.${name}.example`, why: 'timeout', status: null }],
            },
            { kind: 'crawl', robots: [{ origin: home(name), why, status }] },
          ]),
        ).toEqual({ why, status });
      },
    );

    it.each([
      [
        'another reason',
        'robots-other',
        'internal',
        [
          {
            kind: 'crawl',
            robots: [{ origin: home('robots-other'), why: 'network', status: null }],
          },
        ],
      ],
      ['a row read before it was kept', 'robots-old', 'nothing_read', [{ kind: 'crawl' }]],
      [
        'only an access batch’s',
        'robots-access',
        'nothing_read',
        [
          {
            kind: 'access',
            robots: [{ origin: home('robots-access'), why: 'network', status: null }],
          },
        ],
      ],
    ] as const)('is null for %s', async (_, name, reason, batches) => {
      expect(await failedWith(name, reason, [...batches])).toBeNull();
    });
  });

  it('an expired check is expired whatever its status, at the instant it expires and after', async () => {
    const expiry = new Date(NOW - 1);
    const queued = await anonymousCheck(db, 'expired-queued.example', expiry);
    const atTheInstant = await anonymousCheck(db, 'expired-now.example', new Date(NOW));
    const failed = await anonymousCheck(db, 'expired-failed.example', expiry);
    await db.query(
      `update public.checks set status = 'failed', failure_reason = 'internal',
              started_at = now(), finished_at = now()
        where id = $1`,
      [failed.checkId],
    );
    for (const { checkId } of [queued, atTheInstant, failed]) {
      const read = await loadCheckFor(deps, checkId, anonymous);
      expect(read?.state).toBe('expired');
    }
    const oneMsEarlier = publicDeps(db, () => NOW - 1);
    expect((await loadCheckFor(oneMsEarlier, atTheInstant.checkId, anonymous))?.state).toBe(
      'waiting',
    );
  });
});

describe('loadCheckFor: when an expired check was crawled', () => {
  let db: PGlite;
  let deps: TestDeps;
  const ENDED = '2026-11-06T12:00:00Z';

  beforeAll(async () => {
    db = await doorDb();
    deps = publicDeps(db, () => NOW);
  }, 120_000);

  const expired = async (host: string, set: string) => {
    const { checkId } = await anonymousCheck(db, host, new Date(NOW - 1));
    await db.query(
      `update public.checks set ${set}, started_at = '2026-11-06T11:59:00Z', finished_at = $2
        where id = $1`,
      [checkId, ENDED],
    );
    const read = await loadCheckFor(deps, checkId, anonymous);
    if (read?.state !== 'expired') throw new Error(`expected expired, got ${read?.state}`);
    return read;
  };

  it('a check that ended ungraded has no crawl time, though its row has a finish time', async () => {
    for (const reason of ['canceled', 'worker_unavailable', 'internal'] as const) {
      const read = await expired(
        `expired-${reason.replace('_', '-')}.example`,
        `status = 'failed', failure_reason = '${reason}'`,
      );
      expect(read.finishedAt, reason).toBeNull();
    }
  });
});

describe('loadCheckFor: a finished check built by the engine and persisted', () => {
  let db: PGlite;
  let deps: TestDeps;
  let first: BuiltCheck;
  let second: BuiltCheck;
  let owner: string;
  let stranger: string;

  beforeAll(async () => {
    db = await doorDb();
    deps = publicDeps(db, () => NOW);
    first = await persistBuild(db, deps.evidence, recordedBuild());
    second = await persistBuild(db, deps.evidence, secondInput(first, { partial: true }), {
      siteSeeded: true,
      map: false,
    });
    owner = await signUp(db, 'owner@example.com');
    stranger = await signUp(db, 'stranger@example.com');
  }, 180_000);

  // #299's follow-up: a partial check whose continuation met another worker release kept that batch's
  // row (not built). Its page reads that from the rows, and only a partial check's are read.
  describe('a check whose pause met a crawler update', () => {
    const batchRow = (checkId: string, batch: number, release: string) =>
      db.query(
        `insert into public.crawl_batches (check_id, batch, kind, nonce, status, posted_at,
                                           finished_at, summary)
         values ($1, $2, 'crawl', $3, 'done', now(), now(), $4::jsonb)`,
        [
          checkId,
          batch,
          `nonce-redeploy-${batch}`.padEnd(22, '0'),
          JSON.stringify({ pages: 1, links: 0, partial: false, release, stopped_by: null }),
        ],
      );
    afterEach(async () => {
      await db.query(`delete from public.crawl_batches where nonce like 'nonce-redeploy-%'`);
    });

    it('a partial check with a batch of another release reads crawlerUpdated', async () => {
      await batchRow(SECOND, 101, 'aaaaaaaaaaaa');
      await batchRow(SECOND, 102, 'bbbbbbbbbbbb');
      expect(await loadCheckFor(deps, SECOND, anonymous)).toMatchObject({
        state: 'ready',
        crawlerUpdated: true,
      });
    });

    it('one release reads nothing of it; nor does a finished check, whose rows are not read', async () => {
      await batchRow(SECOND, 101, 'aaaaaaaaaaaa');
      await batchRow(SECOND, 102, 'aaaaaaaaaaaa');
      expect(await loadCheckFor(deps, SECOND, anonymous)).not.toHaveProperty('crawlerUpdated');
      await batchRow(FIRST, 101, 'aaaaaaaaaaaa');
      await batchRow(FIRST, 102, 'bbbbbbbbbbbb');
      expect(await loadCheckFor(deps, FIRST, anonymous)).not.toHaveProperty('crawlerUpdated');
    });
  });

  // S-610: a partial check stored before `coverage.stopped.refused` was kept reads it from its last
  // crawl batch's row, under the stop's name or its old one.
  describe('a check the site refused, stored before its coverage said so', () => {
    let stored: unknown;
    const stopped = { page_cap: 500, at_cap: true, time_ran_out: false, site_stopped: true };
    const stop = (batch: number, stopped_by: string | null, kind = 'crawl') =>
      db.query(
        `insert into public.crawl_batches (check_id, batch, kind, nonce, status, posted_at,
                                           finished_at, summary)
         values ($1, $2, $3, $4, 'done', now(), now(), $5::jsonb)`,
        [
          SECOND,
          batch,
          kind,
          `nonce-refused-${batch}`.padEnd(22, '0'),
          JSON.stringify({ pages: 1, links: 0, partial: true, release: null, stopped_by }),
        ],
      );
    const readStopped = async () => {
      const read = await loadCheckFor(deps, SECOND, anonymous);
      if (read?.state !== 'ready') throw new Error(`expected ready, got ${read?.state}`);
      return read.dataset.checks.find((c) => c.id === SECOND)!.coverage!.stopped;
    };
    beforeEach(async () => {
      stored = (
        await db.query<{ v: unknown }>(
          `select coverage -> 'stopped' as v from public.checks where id = $1`,
          [SECOND],
        )
      ).rows[0]!.v;
      await db.query(
        `update public.checks set coverage = jsonb_set(coverage, '{stopped}', $2::jsonb) where id = $1`,
        [SECOND, JSON.stringify(stopped)],
      );
    });
    afterEach(async () => {
      await db.query(`delete from public.crawl_batches where nonce like 'nonce-refused-%'`);
      await db.query(
        `update public.checks set coverage = jsonb_set(coverage, '{stopped}', $2::jsonb) where id = $1`,
        [SECOND, JSON.stringify(stored)],
      );
    });

    it.each(['three_429_responses', 'six_consecutive_429_responses'])(
      'is read as refused for %s',
      async (reason) => {
        await stop(201, null);
        await stop(202, reason);
        await stop(203, null, 'access');
        // The stored record says the cap ended it, by rows no request was made for; it read fewer.
        expect(await readStopped()).toEqual({ ...stopped, at_cap: false, refused: true });
      },
    );

    it('is not for challenged pages, nor for a stop a later crawl batch went on from', async () => {
      await stop(201, 'three_429_responses');
      await stop(202, 'four_consecutive_challenged_pages');
      expect(await readStopped()).toEqual(stopped);
      await stop(203, null);
      expect(await readStopped()).toEqual(stopped);
    });
  });

  // e1 note 036: a check built before #259 keeps its count the first time a page reads it whole.
  describe('a check stored before links_not_all_held was kept', () => {
    let stored: unknown;
    beforeEach(async () => {
      stored = (
        await db.query<{ v: unknown }>(
          `select coverage -> 'links_not_all_held' as v from public.checks where id = $1`,
          [FIRST],
        )
      ).rows[0]!.v;
      await db.query(
        `update public.checks set coverage = coverage - 'links_not_all_held' where id = $1`,
        [FIRST],
      );
    });
    afterEach(async () => {
      await db.query(
        `update public.checks set coverage = jsonb_set(coverage, '{links_not_all_held}', $2::jsonb) where id = $1`,
        [FIRST, JSON.stringify(stored)],
      );
    });
    /** What the page counts for it: the view's rule over every stored row of the check. */
    const counted = async () => {
      const pages = await db.query(`select * from public.page_results where check_id = $1`, [
        FIRST,
      ]);
      const edges = await db.query(`select * from public.link_edges where check_id = $1`, [FIRST]);
      const d = await loadCheck(deps.read, FIRST, 'all');
      expect(d.page_results).toHaveLength(pages.rows.length);
      expect(d.link_edges).toHaveLength(edges.rows.length);
      return linksNotAllHeld(d.page_results, d.link_edges).length;
    };

    it('a page reading the edges into error pages keeps the count it counted, once', async () => {
      const kept: [string, number][] = [];
      const withKeep = { ...deps, keepHeld: (id: string, n: number) => void kept.push([id, n]) };
      expect(await loadCheckFor(withKeep, FIRST, anonymous, 'into-errors')).toMatchObject({
        state: 'ready',
      });
      expect(kept).toEqual([[FIRST, await counted()]]);
    });

    it('a page that reads every edge or none keeps nothing; nor does a check that has its count', async () => {
      const kept: [string, number][] = [];
      const withKeep = { ...deps, keepHeld: (id: string, n: number) => void kept.push([id, n]) };
      await loadCheckFor(withKeep, FIRST, anonymous, 'all');
      await loadCheckFor(withKeep, FIRST, anonymous, 'none');
      expect(kept).toEqual([]);
      await db.query(
        `update public.checks set coverage = jsonb_set(coverage, '{links_not_all_held}', '0') where id = $1`,
        [FIRST],
      );
      await loadCheckFor(withKeep, FIRST, anonymous, 'into-errors');
      expect(kept).toEqual([]);
    });
  });

  // The batches are read beside the check's rows, and only their failure alone is the page's error. A
  // promise left to reject with nothing listening fails the run, so this shows that too.
  it('a partial check’s failed rows are thrown before its failed batches', async () => {
    const thrown = (failing: readonly string[]) =>
      loadCheckFor(
        {
          ...deps,
          read: {
            rows: async (...a: Parameters<typeof deps.read.rows>) => {
              if (failing.includes(a[0])) throw new Error(a[0]);
              return deps.read.rows(...a);
            },
          },
        },
        SECOND,
        anonymous,
      ).then(
        () => null,
        (e: Error) => e.message,
      );
    expect(second.check.status).toBe('partial');
    expect(await thrown(['crawl_batches', 'measurement_lineages'])).toBe('measurement_lineages');
    expect(await thrown(['crawl_batches'])).toBe('crawl_batches');
    expect(await thrown([])).toBeNull();
  });

  it('once expired, a finished and a partial check carry the time each finished', async () => {
    // Both were persisted to expire on 6 Dec 2026 (test-support/public-checks.ts).
    const late = publicDeps(db, () => Date.parse('2026-12-06T10:00:00Z'));
    for (const built of [first, second]) {
      const read = await loadCheckFor(late, built.check.id, anonymous);
      expect(read).toMatchObject({ state: 'expired' });
      expect(read?.state === 'expired' && Date.parse(read.finishedAt!)).toBe(
        Date.parse(built.check.finished_at!),
      );
    }
    expect([first.check.status, second.check.status]).toEqual(['finished', 'partial']);
  });

  it('is ready for a visitor: the dataset loadCheck reads, on the Free plan, with the stored drawing', async () => {
    const read = await loadCheckFor(deps, FIRST, anonymous);
    if (read?.state !== 'ready') throw new Error(`expected ready, got ${read?.state}`);
    expect(read).toMatchObject({
      checkId: FIRST,
      host: 'built-site.test',
      kept: false,
      plan: 'free',
      // A visitor compares no competitor (F-256).
      competitors: 0,
    });
    expect(read.dataset).toEqual(await loadCheck(deps.read, FIRST));
    expect(read.dataset.checks.map((c) => c.id)).toEqual([FIRST]);
    // Independently computed: the drawing the engine makes of the built check's own rows.
    expect(read.map).toEqual(checkMap(first.page_results, first.link_edges));
    expect(read.map!.nodes.length).toBeGreaterThan(5);
  });

  it("a re-check carries the site's earlier check, which its fixes and previous_check_id name", async () => {
    const read = await loadCheckFor(deps, SECOND, anonymous);
    if (read?.state !== 'ready') throw new Error(`expected ready, got ${read?.state}`);
    expect(read.dataset.checks.map((c) => c.id)).toEqual([FIRST, SECOND]);
    expect(second.check.previous_check_id).toBe(FIRST);
    const firstSeen = new Set(read.dataset.fixes.map((f) => f.first_seen_check_id));
    expect(firstSeen.has(FIRST)).toBe(true);
    const ids = new Set(read.dataset.checks.map((c) => c.id));
    expect([...firstSeen].filter((id) => !ids.has(id))).toEqual([]);
    // The rest is what loadCheck reads of the second check.
    expect({ ...read.dataset, checks: [] }).toEqual({
      ...(await loadCheck(deps.read, SECOND)),
      checks: [],
    });
    // No drawing was stored for it.
    expect(read.map).toBeNull();
  });

  it('the earlier check does not carry the later one', async () => {
    const read = await loadCheckFor(deps, FIRST, anonymous);
    expect(read?.state === 'ready' && read.dataset.checks.map((c) => c.id)).toEqual([FIRST]);
  });

  it('answers map: null for a drawing that is missing, not gzip, not JSON, or of another shape', async () => {
    const path = evidencePath(
      { accountId: null, siteId: first.check.site_id, checkId: FIRST },
      'map',
    );
    const stored = deps.evidence.objects.get(path)!;
    const drawing = checkMap(first.page_results, first.link_edges);
    const [anyNode] = drawing.nodes;
    const positionsLessOne = Object.fromEntries(
      Object.entries(drawing.positions).filter(([id]) => id !== anyNode!.id),
    );
    const cases: Record<string, Uint8Array | null> = {
      missing: null,
      'not gzip': new TextEncoder().encode('{"version":1}'),
      'not JSON': gzipSync(Buffer.from('not json')),
      'another version': gzipJson({ ...drawing, version: 2 }),
      'a node with no position': gzipJson({ ...drawing, positions: positionsLessOne }),
      'a node of an unknown kind': gzipJson({
        ...drawing,
        nodes: [{ ...anyNode, kind: 'hub' }, ...drawing.nodes.slice(1)],
      }),
    };
    try {
      for (const [name, bytes] of Object.entries(cases)) {
        if (bytes === null) deps.evidence.objects.delete(path);
        else deps.evidence.objects.set(path, bytes);
        const read = await loadCheckFor(deps, FIRST, anonymous);
        expect(read?.state === 'ready' ? read.map : name, name).toBeNull();
      }
    } finally {
      deps.evidence.objects.set(path, stored);
    }
    expect(await storedDrawing(deps.evidence, path)).toEqual(drawing);
    expect(await storedDrawing(deps.evidence, null)).toBeNull();
  });

  describe('once an account keeps the site', () => {
    let accountId: string;
    beforeAll(async () => {
      accountId = (await accountOf(db, owner)).id;
      await keepSite(db, first.check.site_id, accountId);
    });

    it('its member reads it, kept, on the plan of the account', async () => {
      const read = await loadCheckFor(deps, SECOND, { userId: owner });
      expect(read).toMatchObject({ state: 'ready', kept: true });
      const tier = await deps.planOf(accountId);
      expect(read?.state === 'ready' && read.plan).toBe(tier === 'free' ? 'free' : 'pro');
    });

    it("a visitor, and another account's member, get null", async () => {
      expect(await loadCheckFor(deps, FIRST, anonymous)).toBeNull();
      expect(await loadCheckFor(deps, FIRST, { userId: stranger })).toBeNull();
      expect(await loadCheckFor(deps, SECOND, { userId: stranger })).toBeNull();
    });

    it('a member whose seat is removed gets null', async () => {
      expect((await loadCheckFor(deps, FIRST, { userId: owner }))?.state).toBe('ready');
      await db.query(
        `update public.seats set status = 'removed', removed_at = now() where user_id = $1`,
        [owner],
      );
      try {
        expect(await loadCheckFor(deps, FIRST, { userId: owner })).toBeNull();
      } finally {
        await db.query(
          `update public.seats set status = 'active', removed_at = null where user_id = $1`,
          [owner],
        );
      }
    });

    it('asks for the plan of the account that keeps the site, and never for an unkept check', async () => {
      const asked: string[] = [];
      const spying = {
        ...deps,
        planOf: async (id: string) => {
          asked.push(id);
          return 'pro' as const;
        },
      };
      const kept = await loadCheckFor(spying, FIRST, { userId: owner });
      expect(kept?.state === 'ready' && kept.plan).toBe('pro');
      // Pro compares one competitor per site (F-256).
      expect(kept?.state === 'ready' && kept.competitors).toBe(1);
      expect(asked).toEqual([accountId]);
      const unkept = await anonymousCheck(db, 'unkept.example', new Date(NOW + 60_000));
      await loadCheckFor(spying, unkept.checkId, anonymous);
      expect(asked).toEqual([accountId]);
    });

    it('Agency compares three competitors, and reads every fix (F-256)', async () => {
      const agency = { ...deps, planOf: async () => 'agency' as const };
      const read = await loadCheckFor(agency, FIRST, { userId: owner });
      expect(read?.state === 'ready' && [read.plan, read.competitors]).toEqual(['pro', 3]);
    });
  });
});

describe('fixPlanOf', () => {
  const at = new Date('2026-11-07T00:00:00Z');
  const clock = (over: Partial<EntitlementClock>): EntitlementClock => ({
    state: 'free',
    tier: 'free',
    pastDueTier: null,
    pastDueSince: null,
    trialVariant: null,
    trialEndsAt: null,
    ...over,
  });

  it.each([
    ['a Free account', clock({}), 'free'],
    ['a Pro account', clock({ state: 'pro', tier: 'pro' }), 'pro'],
    ['an Agency account', clock({ state: 'agency', tier: 'agency' }), 'pro'],
    [
      'a no-card trial before its end',
      clock({
        state: 'pro_trial',
        tier: 'pro',
        trialVariant: 'no_card',
        trialEndsAt: new Date('2026-11-08T00:00:00Z'),
      }),
      'pro',
    ],
    [
      'a no-card trial at its end',
      clock({ state: 'pro_trial', tier: 'pro', trialVariant: 'no_card', trialEndsAt: at }),
      'free',
    ],
  ] as const)('%s opens %s', (_name, account, plan) => {
    expect(fixPlanOf(account, at)).toBe(plan);
  });
});
