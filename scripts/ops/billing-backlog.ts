import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { inngest } from '../../inngest/client';
import {
  readBacklog,
  reconcileBacklog,
  reportBacklog,
  type ReconcileSummary,
} from '../../apps/web/lib/billing/clock-backlog';
import type { EffectSinks } from '../../apps/web/lib/billing/effects';
import { supabaseEntitlementStore } from '../../apps/web/lib/billing/state-machine-apply';
import { credentials } from './supabase-rest';

/**
 * S-01: the trial-expiry and past-due backlog the scheduled jobs left while they failed.
 *
 *   tsx scripts/ops/billing-backlog.ts report
 *       Read only. Prints counts: distinct accounts, no-card trials past their end, past-due
 *       accounts past their grace, and of each how many hold limits that are not their plan's.
 *
 *   tsx scripts/ops/billing-backlog.ts reconcile
 *       Dry run. Prints the counts, then one line per account: what the entitlement machine would
 *       decide (`would_apply` / `would_ignore`). Writes nothing and sends nothing.
 *
 *   tsx scripts/ops/billing-backlog.ts reconcile --write
 *       Applies `trial_expired` or `past_due_lapsed` to each account, as the scheduled jobs do, and
 *       sends each plan through Inngest (INNGEST_EVENT_KEY). Logs one line per account. Running it
 *       again changes nothing: an account moved to Free is no longer read, and the machine ignores an
 *       event that no longer applies.
 *
 * The lines carry account ids, states and counts, never an email or a name. Credentials:
 * scripts/ops/supabase-rest.ts.
 */

const USAGE = 'usage: billing-backlog.ts report | reconcile [--write]';

export type Command = { kind: 'report' } | { kind: 'reconcile'; write: boolean };

export function parseCommand(args: readonly string[]): Command {
  const [cmd, ...rest] = args;
  if (cmd === 'report' && rest.length === 0) return { kind: 'report' };
  if (cmd === 'reconcile' && rest.length === 0) return { kind: 'reconcile', write: false };
  if (cmd === 'reconcile' && rest.length === 1 && rest[0] === '--write') {
    return { kind: 'reconcile', write: true };
  }
  throw new Error(USAGE);
}

/** Sinks that send through Inngest; any other kind of plan entry is refused. */
export function inngestSinks(send: EffectSinks['send']): EffectSinks {
  return {
    send,
    cancel: async () => {
      throw new Error('the clock plans no cancellation');
    },
    alert: async () => {
      throw new Error('the clock plans no alert');
    },
  };
}

async function main(args: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  const command = parseCommand(args);
  const { url, key } = credentials(env);
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const at = new Date();
  const print = (line: string) => console.log(line);
  if (command.kind === 'report') {
    print(JSON.stringify(reportBacklog(await readBacklog(sb, at), at)));
    return 0;
  }
  if (command.write && !env.INNGEST_EVENT_KEY?.trim()) {
    throw new Error('reconcile --write sends each plan through Inngest: set INNGEST_EVENT_KEY');
  }
  const summary: ReconcileSummary = await reconcileBacklog({
    sb,
    store: supabaseEntitlementStore(sb),
    sinks: inngestSinks(async (events) => {
      await inngest.send([...events]);
    }),
    at,
    write: command.write,
    log: print,
  });
  return summary.outcomes.failed > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), process.env).then(
    (code) => process.exit(code),
    (e: Error) => {
      console.error(e.message);
      process.exit(1);
    },
  );
}
