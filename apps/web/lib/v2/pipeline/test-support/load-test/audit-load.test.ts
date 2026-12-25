/**
 * Issue #512's acceptance: a set number of audits starts at once against local test sites, and the
 * run records queue wait, time to first result, completion, failures and how many finished. The
 * first block is a real run, small and with the pipeline's sleeps shortened; the worker's gap between
 * requests at a site (500 ms at the start, down to 200 ms for a site that answers fast) is not, so it
 * takes some seconds.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { POLL_MS } from '../../../../../app/api/checks/[id]/stream/serve';
import { loadArgs } from './args';
import {
  FIRST_RESULT_POLL_MS,
  LOAD_DEFAULTS,
  createSlots,
  createWaits,
  runAuditLoad,
} from './audit-load';
import { answerOf, pathsOf, startLocalSites } from './local-sites';
import {
  auditsPerDay,
  countsOf,
  limitOf,
  percentile,
  renderReport,
  type AuditRecord,
  type LoadReport,
} from './report';

describe('three audits at once, two worker slots', () => {
  let report: LoadReport;
  beforeAll(async () => {
    report = await runAuditLoad({
      ...LOAD_DEFAULTS,
      audits: 3,
      pages: 2,
      latencyMs: 5,
      workerSlots: 2,
      waitScale: 0.02,
    });
  }, 240_000);

  it('starts the number asked for, each on a site of its own, and finishes them', () => {
    expect(report.audits.map((a) => a.host)).toEqual(['load-1.test', 'load-2.test', 'load-3.test']);
    expect(report.audits.map((a) => a.error)).toEqual([null, null, null]);
    expect(countsOf(report)).toMatchObject({ started: 3, finished: 3, failed: 0 });
    // Every page of each site was crawled and stored.
    expect(report.audits.map((a) => a.pages)).toEqual([2, 2, 2]);
  });

  it('runs them together: both worker slots in use, and never a third', () => {
    expect(report.peak_batches).toBe(2);
    expect(report.wall_ms).toBeLessThan(
      report.audits.reduce((total, a) => total + a.completion_ms, 0),
    );
  });

  it('records the wait of the audit that found no slot, and none for the two that did', () => {
    const waits = report.audits.map((a) => a.queue_wait_ms).sort((a, b) => a - b);
    // A slot is held for a crawl batch: two pages, robots.txt and the declaration files, 500 ms apart
    // at the start and down to 200 ms apart as the site answers fast.
    expect(waits[2]).toBeGreaterThan(1_000);
    expect(waits[1]).toBeLessThan(1_000);
    // Whatever else this machine is doing: how busy it was is not what is asked here.
    expect(limitOf({ ...report, loop_utilization: 0 }).limit).toBe('worker_slots');
  });

  it('records a first result after the queue wait and before completion', () => {
    for (const a of report.audits) {
      expect(a.first_result_ms).not.toBeNull();
      expect(a.first_result_ms!).toBeGreaterThan(a.queue_wait_ms);
      expect(a.first_result_ms!).toBeLessThan(a.completion_ms);
    }
  });
});

describe('the local test sites', () => {
  it('are the only sites the load test can ask', async () => {
    const sites = await startLocalSites(1, { pages: 2, latencyMs: 0 });
    try {
      expect(sites.localUrl('https://load-1.test/a?b=1')).toMatch(
        /^http:\/\/127\.0\.0\.1:\d+\/a\?b=1$/,
      );
      for (const url of [
        'https://example.com/',
        'https://load-2.test/',
        'https://load-1.test:8443/',
      ])
        expect(() => sites.localUrl(url), url).toThrow('not one of its local test sites');
      await expect(sites.fetch('https://example.com/')).rejects.toThrow('local test sites');
      const home = await sites.fetch('https://load-1.test/');
      expect(home).toMatchObject({ status: 200, finalUrl: 'https://load-1.test/' });
      expect(sites.requests('load-1.test')).toBe(1);
    } finally {
      await sites.close();
    }
  });

  it('serve as many distinct pages as asked, all in the sitemap', () => {
    const paths = pathsOf(5);
    expect(new Set(paths).size).toBe(5);
    const map = answerOf('load-1.test', paths, '/sitemap.xml').body;
    for (const p of paths) {
      expect(answerOf('load-1.test', paths, p).status).toBe(200);
      expect(map).toContain(`<loc>https://load-1.test${p}</loc>`);
    }
    expect(answerOf('load-1.test', paths, '/none').status).toBe(404);
  });
});

describe('createSlots', () => {
  it('runs at most the limit, in the order asked, and says how long each queued', async () => {
    const slots = createSlots(2);
    const order: number[] = [];
    const waited: number[] = [];
    let now = 0;
    let most = 0;
    await Promise.all(
      [0, 1, 2, 3, 4].map((i) =>
        slots.run(
          async () => {
            order.push(i);
            most = Math.max(most, ++now);
            await new Promise((r) => setTimeout(r, 20));
            now -= 1;
          },
          (ms) => (waited[i] = ms),
        ),
      ),
    );
    expect(most).toBe(2);
    expect(slots.peak()).toBe(2);
    expect(order).toEqual([0, 1, 2, 3, 4]);
    expect(waited.slice(0, 2)).toEqual([0, 0]);
    for (const ms of waited.slice(2)) expect(ms).toBeGreaterThan(0);
  });

  it('gives the slot back when a task throws', async () => {
    const slots = createSlots(1);
    const failing = slots.run(
      async () => {
        throw new Error('no');
      },
      () => undefined,
    );
    await expect(failing).rejects.toThrow('no');
    await expect(
      slots.run(
        async () => 'ran',
        () => undefined,
      ),
    ).resolves.toBe('ran');
  });
});

describe('createWaits', () => {
  const posted = { status: 'posted' };
  const busy = { status: 'busy' };

  it('ends the queue wait when the worker takes the first crawl batch', () => {
    const w = createWaits();
    w.slot(40);
    expect(w.step('discover', {}, 50)).toBe(false);
    expect(w.step('crawl-1-post', busy, 100)).toBe(false);
    // Inside the busy wait, and already counted by it.
    w.slot(10);
    expect(w.step('crawl-1-post-1', posted, 700)).toBe(true);
    w.slot(5);
    expect(w.step('access-1-post', busy, 1_000)).toBe(false);
    expect(w.step('access-1-post-1', posted, 1_300)).toBe(false);
    expect(w.end(2_000)).toEqual({
      queue_wait_ms: 640,
      step_slot_wait_ms: 45,
      worker_slot_wait_ms: 900,
    });
  });

  it('counts an audit the worker never took as waiting to its end', () => {
    const w = createWaits();
    w.step('crawl-1-post', busy, 100);
    w.step('crawl-1-post-1', busy, 400);
    expect(w.end(500)).toMatchObject({ queue_wait_ms: 400, worker_slot_wait_ms: 400 });
  });
});

describe('the report', () => {
  const audit = (over: Partial<AuditRecord> = {}): AuditRecord => ({
    host: 'load-1.test',
    status: 'finished',
    failure_reason: null,
    error: null,
    pages: 5,
    site_requests: 60,
    queue_wait_ms: 0,
    first_result_ms: 2_000,
    completion_ms: 60_000,
    step_slot_wait_ms: 0,
    worker_slot_wait_ms: 0,
    ...over,
  });
  const reportOf = (audits: AuditRecord[], over: Partial<LoadReport> = {}): LoadReport => ({
    started_at: '2026-12-24T00:00:00.000Z',
    commit: 'a'.repeat(40),
    machine: { cpus: 4, node: '22.0.0', platform: 'linux' },
    settings: {
      audits: audits.length,
      pages: 5,
      latency_ms: 150,
      step_slots: 16,
      worker_slots: 16,
      wait_scale: 1,
      busy_wait_ms: 30_000,
    },
    wall_ms: 100_000,
    peak_steps: 3,
    peak_batches: 2,
    mean_batches: 1.5,
    loop_utilization: 0.1,
    site_gap_ms: 500,
    audits,
    ...over,
  });
  const failed = audit({
    host: 'load-9.test',
    status: 'failed',
    failure_reason: 'capacity_wait_exceeded',
    first_result_ms: null,
  });

  it('counts a partial audit as finished and leaves a failed one out of the day', () => {
    const r = reportOf([audit(), audit({ status: 'partial' }), failed]);
    expect(countsOf(r)).toEqual({ started: 3, finished: 2, partial: 1, failed: 1 });
    // 2 in 100 s is 1,728 a day.
    expect(auditsPerDay(r)).toBe(1_728);
  });

  it('takes percentiles by nearest rank', () => {
    expect(percentile([4, 1, 3, 2], 50)).toBe(2);
    expect(percentile([4, 1, 3, 2], 90)).toBe(4);
    expect(percentile([], 50)).toBeNull();
  });

  it('names what limited the run from what the audits waited for', () => {
    const worker = { worker_slot_wait_ms: 9_000, step_slot_wait_ms: 10 };
    expect(limitOf(reportOf([audit(worker)])).limit).toBe('worker_slots');
    // The wait is a fixed one, so the report says how full the slots were beside it.
    expect(limitOf(reportOf([audit(worker)])).why).toContain(
      'asks again after 30.0 s, not when a slot frees, and the slots in use averaged 1.5.',
    );
    expect(limitOf(reportOf([audit({ step_slot_wait_ms: 10 })])).limit).toBe('step_slots');
    expect(limitOf(reportOf([audit()])).limit).toBe('site_pace');
    // A saturated test machine is said before anything it would have slowed.
    expect(limitOf(reportOf([audit(worker)], { loop_utilization: 0.95 })).limit).toBe(
      'test_machine',
    );
  });

  it('prints the counts, the limit and each failure with its reason', () => {
    const r = reportOf([audit(), failed]);
    const text = renderReport(r);
    expect(text).toContain('| 2 | 1 | 0 | 1 | 100.0 s | 864 |');
    expect(text).toContain(limitOf(r).why);
    expect(text).toContain('- load-9.test: capacity_wait_exceeded');
    expect(renderReport(reportOf([audit()]))).toContain('## Failures\n\nNone.');
  });
});

describe('the command line', () => {
  it("defaults to production's slots and the pipeline's own waits", () => {
    expect(loadArgs(['--'])).toEqual({ options: LOAD_DEFAULTS, out: null });
    expect(LOAD_DEFAULTS).toMatchObject({ stepSlots: 16, workerSlots: 16, waitScale: 1 });
  });

  it('takes the number of audits, and refuses one it cannot run', () => {
    expect(loadArgs(['--audits=7', '--out=x'])).toMatchObject({ options: { audits: 7 }, out: 'x' });
    for (const bad of ['0', '-1', '1.5', 'many', '', '201'])
      expect(() => loadArgs([`--audits=${bad}`]), bad).toThrow('--audits must be');
    // The worker's own ceiling: a level it refuses to start at is not a level to measure.
    expect(() => loadArgs(['--worker-slots=17'])).toThrow('from 1 to 16');
  });

  it('has no option that names a site', () => {
    expect(() => loadArgs(['--url=https://example.com'])).toThrow();
  });
});

it('asks for the first page as often as the progress stream does', () => {
  expect(FIRST_RESULT_POLL_MS).toBe(POLL_MS);
});
