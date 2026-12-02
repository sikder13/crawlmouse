/**
 * Run the Quotable labeller over a work folder that holds only the draw's labeller/ folder:
 *
 *   pnpm --filter @crawlmouse/scripts exec tsx quotable/label.ts --dir <work> [--cap 40] \
 *     [--concurrency 4] [--effort medium] [--key-file ~/.crawlmouse-labeller.env]
 *   pnpm --filter @crawlmouse/scripts exec tsx quotable/label.ts --dir <work> --dry-run
 *
 * Writes <work>/run/: responses.jsonl (one line a call, appended, so a second run resumes), labels.jsonl,
 * disagreements.jsonl and cost.json. --dry-run reads no key and calls nothing; it prints the estimate.
 * label-lib.ts says what it reads and what it sends.
 */
import { pathToFileURL } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import {
  KEY_FILE,
  MODEL,
  estimate,
  readKey,
  run,
  scrub,
  type Effort,
  type MessagesClient,
  type Summary,
} from './label-lib.js';

export async function main(
  argv: string[],
  deps: {
    makeClient?: (apiKey: string) => MessagesClient;
    log?: (line: string) => void;
  } = {},
): Promise<number> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const arg = (name: string, fallback?: string) => {
    const i = argv.indexOf(`--${name}`);
    return i === -1 ? fallback : argv[i + 1];
  };
  const dir = arg('dir');
  if (!dir) throw new Error('labeller: --dir <work folder> is required');
  const effort = (arg('effort', 'medium') as Effort) ?? 'medium';
  if (!['low', 'medium', 'high'].includes(effort))
    throw new Error('labeller: --effort low|medium|high');
  const cap = Number(arg('cap', '40'));
  if (!(cap > 0)) throw new Error('labeller: --cap must be a positive number of dollars');

  if (argv.includes('--dry-run')) {
    const e = estimate(dir, effort, 2_000);
    log(
      `model ${MODEL}, effort ${effort}, spend cap $${cap} for this run: ${e.calls} calls, ${e.input_bytes} bytes of input; about $${e.typical_usd} at 4 bytes a token and 2,000 output tokens a call; at most $${e.worst_usd} without the cap`,
    );
    return 0;
  }

  const apiKey = readKey(arg('key-file', KEY_FILE));
  // From here on, every line logged and every message thrown has the key taken out.
  const say = (l: string) => log(scrub(l, apiKey));
  try {
    return await labelWith(apiKey, say);
  } catch (e) {
    throw new Error(scrub(e instanceof Error ? e.message : 'labeller: failed', apiKey));
  }

  async function labelWith(apiKey: string, log: (l: string) => void): Promise<number> {
    log(`model ${MODEL}, effort ${effort}, spend cap $${cap} for this run`);
    const client =
      deps.makeClient?.(apiKey) ?? new Anthropic({ apiKey, authToken: null, maxRetries: 4 });
    const s = await run({
      client,
      dir: dir!,
      cap,
      concurrency: Number(arg('concurrency', '4')),
      effort,
      log,
      secret: apiKey,
    });
    return summarise(s, log);
  }
}

function summarise(s: Summary, log: (l: string) => void): number {
  log(
    `${s.calls_done} of ${s.calls_total} calls done (${s.this_run.calls} this run, $${s.this_run.cost_usd}); $${s.spent_usd} spent of the $${s.cap_usd} cap` +
      `${s.stopped_by_cap ? '; STOPPED AT THE CAP: rerun with a higher --cap to finish' : ''}; ${s.refused} refused; ${s.disagreements} disagreements between passes`,
  );
  return s.complete ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e instanceof Error ? e.message : 'labeller: failed');
      process.exit(2);
    },
  );
