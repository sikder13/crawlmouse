/**
 * What a load run (audit-load.ts) recorded, what limited it, and both as Markdown. The sentences are
 * built from the recorded numbers (docs/OPERATING-RULES.md §10).
 */

/** One audit. Times are milliseconds; those from the request are measured from when it was sent. */
export interface AuditRecord {
  host: string;
  status: string;
  failure_reason: string | null;
  /** The error a step threw, when the run ended on one. */
  error: string | null;
  pages: number;
  /** Requests its site received: discovery, crawl and crawler tests. */
  site_requests: number;
  /** Waiting for a free step slot or worker slot, until the worker took its first crawl batch. */
  queue_wait_ms: number;
  /** From the request to the first crawled page the progress screen could show; null when none was. */
  first_result_ms: number | null;
  /** From the request to the end of its run, finished or failed. */
  completion_ms: number;
  /** Over the whole audit: waiting for a step slot, and waiting on the worker's busy answers. */
  step_slot_wait_ms: number;
  worker_slot_wait_ms: number;
}

export interface LoadSettings {
  audits: number;
  pages: number;
  latency_ms: number;
  step_slots: number;
  worker_slots: number;
  /** What the run's sleeps were multiplied by: 1 keeps the pipeline's own waits. */
  wait_scale: number;
  /** How long an audit the worker answered busy waits before it asks again. */
  busy_wait_ms: number;
}

export interface LoadReport {
  started_at: string;
  commit: string;
  machine: { cpus: number; node: string; platform: string };
  settings: LoadSettings;
  /** From the first request to the end of the last audit. */
  wall_ms: number;
  peak_steps: number;
  peak_batches: number;
  /** Batches the worker was running, averaged over samples through the run. */
  mean_batches: number;
  /** The share of the run this process's event loop was busy, 0 to 1. */
  loop_utilization: number;
  /** The least time between two request starts at one site, which the worker keeps. */
  site_gap_ms: number;
  audits: AuditRecord[];
}

const withResult = (a: AuditRecord) => a.status === 'finished' || a.status === 'partial';

export function countsOf(r: Pick<LoadReport, 'audits'>) {
  const finished = r.audits.filter(withResult).length;
  return {
    started: r.audits.length,
    finished,
    partial: r.audits.filter((a) => a.status === 'partial').length,
    failed: r.audits.length - finished,
  };
}

/** The run's rate carried over a day: audits that finished, over the run's length. */
export const auditsPerDay = (r: Pick<LoadReport, 'audits' | 'wall_ms'>): number =>
  r.wall_ms > 0 ? Math.floor((countsOf(r).finished * 86_400_000) / r.wall_ms) : 0;

/** The nearest-rank percentile; null of nothing. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

/** Past this share of the run, the event loop's own work slows every request and step in it. */
export const BUSY_LOOP = 0.8;

export type Limit = 'test_machine' | 'worker_slots' | 'step_slots' | 'site_pace';

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const s = (ms: number | null) => (ms === null ? 'none' : `${(ms / 1000).toFixed(1)} s`);

/**
 * What limited the run: this machine, when its event loop was busy past BUSY_LOOP; else whichever
 * slots the audits waited longer for; else, when none waited, the pace each site is asked at.
 */
export function limitOf(r: LoadReport): { limit: Limit; why: string } {
  const worker = sum(r.audits.map((a) => a.worker_slot_wait_ms));
  const steps = sum(r.audits.map((a) => a.step_slot_wait_ms));
  const waits = `Added over the audits, they waited ${s(worker)} for a worker slot and ${s(steps)} for a step slot.`;
  if (r.loop_utilization > BUSY_LOOP) {
    return {
      limit: 'test_machine',
      why: `The machine running the test: its event loop was busy ${Math.round(r.loop_utilization * 100)}% of the run, so the times below include its own delay. ${waits}`,
    };
  }
  if (worker > 0 && worker >= steps) {
    return {
      limit: 'worker_slots',
      why: `The worker's batch slots: at most ${r.peak_batches} of ${r.settings.worker_slots} were in use at once. ${waits} An audit refused a slot asks again after ${s(r.settings.busy_wait_ms)}, not when a slot frees, and the slots in use averaged ${r.mean_batches.toFixed(1)}.`,
    };
  }
  if (steps > 0) {
    return {
      limit: 'step_slots',
      why: `The check function's step slots: at most ${r.peak_steps} of ${r.settings.step_slots} were in use at once. ${waits}`,
    };
  }
  const requests = percentile(
    r.audits.map((a) => a.site_requests),
    50,
  );
  return {
    limit: 'site_pace',
    why: `The pace each site is asked at: no audit waited for a slot, and the median site received ${requests ?? 0} requests, started at least ${r.site_gap_ms} ms apart within a batch.`,
  };
}

const table = (head: readonly string[], rows: readonly (readonly string[])[]) =>
  [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((c) => `| ${c.join(' | ')} |`),
  ].join('\n');

export function renderReport(r: LoadReport): string {
  const c = countsOf(r);
  const o = r.settings;
  const spread = (name: string, values: readonly number[]) => [
    name,
    ...[50, 90, 100].map((p) => s(percentile(values, p))),
  ];
  const first = r.audits.flatMap((a) => a.first_result_ms ?? []);
  const failures = r.audits.filter((a) => !withResult(a));
  return [
    `# Audit load test: ${o.audits} at once`,
    `Run ${r.started_at} at commit \`${r.commit}\`, on ${r.machine.cpus} CPUs (${r.machine.platform}, Node ${r.machine.node}). ${o.audits} audits requested together, each of its own local test site: ${o.pages} pages, ${o.latency_ms} ms an answer. Slots: ${o.step_slots} steps, ${o.worker_slots} worker batches.${o.wait_scale === 1 ? '' : ` The pipeline's sleeps were multiplied by ${o.wait_scale}, so the waits are not production's.`}`,
    '## Result',
    table(
      [
        'Started',
        'Finished',
        'Of them partial',
        'Failed',
        'Run length',
        'Audits per day at this rate',
      ],
      [
        [
          String(c.started),
          String(c.finished),
          String(c.partial),
          String(c.failed),
          s(r.wall_ms),
          auditsPerDay(r).toLocaleString('en-US'),
        ],
      ],
    ),
    table(
      ['', 'Median', 'p90', 'Longest'],
      [
        spread(
          'Queue wait',
          r.audits.map((a) => a.queue_wait_ms),
        ),
        spread('Time to first result', first),
        spread(
          'Completion',
          r.audits.filter(withResult).map((a) => a.completion_ms),
        ),
      ],
    ),
    '## What limited it',
    limitOf(r).why,
    `The worker ran ${r.mean_batches.toFixed(1)} batches on average and ${r.peak_batches} at most; ${r.peak_steps} steps ran at once at most; the test process's event loop was busy ${Math.round(r.loop_utilization * 100)}% of the run.`,
    '## Failures',
    failures.length === 0
      ? 'None.'
      : failures
          .map(
            (a) => `- ${a.host}: ${a.failure_reason ?? a.status}${a.error ? ` (${a.error})` : ''}`,
          )
          .join('\n'),
    '## Each audit',
    table(
      ['Site', 'Status', 'Pages', 'Requests', 'Queue wait', 'First result', 'Completion'],
      r.audits.map((a) => [
        a.host,
        a.status,
        String(a.pages),
        String(a.site_requests),
        s(a.queue_wait_ms),
        s(a.first_result_ms),
        s(a.completion_ms),
      ]),
    ),
    '## How to read it',
    [
      '- **Queue wait** is time spent waiting for a free step slot or worker slot, until the worker took the first crawl batch.',
      '- **First result** is the first crawled page the progress screen could show, not the grade. **Completion** is the persisted, graded check.',
      '- **Audits per day** carries the rate of one burst over a day, its start and tail included. It is not a measured day.',
      '- The orchestration, step bodies, worker service, signing and politeness limits are the product code. The database is PGlite, the evidence store is in memory, and both slot limits are kept in this process. Not measured: Vercel, Inngest and Supabase latency, the Fly machine, step retries, and browser rendering, which is off here.',
    ].join('\n'),
    '',
  ].join('\n\n');
}
