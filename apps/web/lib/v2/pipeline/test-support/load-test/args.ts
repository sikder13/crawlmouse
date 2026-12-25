/** The load test's command line (run.ts). A value that is not usable throws, naming its option. */
import { parseArgs } from 'node:util';
import { PLAN_CONCURRENCY_CAP } from '../../../../../../../inngest/concurrency';
import { MAX_BATCH_CONCURRENCY } from '../../../../../../../packages/worker/src/config';
import { LOAD_DEFAULTS, type LoadOptions } from './audit-load';

function wholeNumber(
  name: string,
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (raw.trim() === '' || !Number.isInteger(n) || n < min || n > max) {
    throw new Error(`--${name} must be a whole number from ${min} to ${max}`);
  }
  return n;
}

export function loadArgs(argv: readonly string[]): { options: LoadOptions; out: string | null } {
  const { values: v } = parseArgs({
    // pnpm passes the `--` that separates its own arguments on to the script.
    args: argv.filter((a) => a !== '--'),
    options: {
      audits: { type: 'string' },
      pages: { type: 'string' },
      'latency-ms': { type: 'string' },
      'step-slots': { type: 'string' },
      'worker-slots': { type: 'string' },
      out: { type: 'string' },
    },
  });
  const d = LOAD_DEFAULTS;
  return {
    options: {
      audits: wholeNumber('audits', v.audits, d.audits, 1, 200),
      pages: wholeNumber('pages', v.pages, d.pages, 1, 500),
      latencyMs: wholeNumber('latency-ms', v['latency-ms'], d.latencyMs, 0, 10_000),
      stepSlots: wholeNumber('step-slots', v['step-slots'], d.stepSlots, 1, PLAN_CONCURRENCY_CAP),
      workerSlots: wholeNumber(
        'worker-slots',
        v['worker-slots'],
        d.workerSlots,
        1,
        MAX_BATCH_CONCURRENCY,
      ),
      waitScale: d.waitScale,
    },
    out: v.out ?? null,
  };
}
