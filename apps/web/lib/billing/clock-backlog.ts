/**
 * The backlog our clock left behind (S-01): no-card Pro trials past their end that were never moved
 * to Free, and past-due accounts past their grace that were never downgraded. The trial clock and
 * the past-due sweep read the same accounts (./clock.ts, ./trial-clock.ts) but at most 100 a run;
 * this reads all of them, a page at a time.
 *
 * `reportBacklog` counts and writes nothing. `reconcileBacklog` is a dry run unless it is given
 * `write: true`: a dry run asks the entitlement machine what it would decide for each account and
 * logs it; a write applies the same clock event the scheduled jobs apply (`applyClockEvent`) and
 * sends its plan. The machine ignores an event that no longer applies, and an account it has moved
 * to Free is no longer read, so a second run changes nothing.
 *
 * Neither prints an email address or a name: a line carries the account id, states and counts.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { PAST_DUE_GRACE_DAYS } from '../entitlement-v2';
import { applyClockEvent, type ClockEvent } from './clock';
import { dispatchPlanned, type EffectSinks } from './effects';
import { limitsMatchPlan, type AccountRow, type EntitlementStore } from './state-machine-apply';
import { next } from './state-machine';

const DAY_MS = 86_400_000;
/** Rows read at a time: under PostgREST's default `db-max-rows` of 1000. */
export const BACKLOG_PAGE = 500;

export type BacklogKind = 'expire' | 'lapse';

export interface BacklogRow {
  accountId: string;
  /** `expire`: a no-card trial past its end. `lapse`: a past-due account past its grace. */
  kind: BacklogKind;
  /** Whether the written limits are the plan's; false for a Pro row holding Free's 1/1/0. */
  limitsMatchPlan: boolean;
}

type Row = Pick<AccountRow, 'tier' | 'seat_limit' | 'site_limit' | 'competitor_limit'> & {
  id: string;
};

const COLUMNS = 'id, tier, seat_limit, site_limit, competitor_limit';

/** Every row of one narrowing read, `size` rows a page, in id order. */
async function allPages(
  size: number,
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{
    data: unknown[] | null;
    error: { message: string } | null;
  }>,
): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw new Error(`backlog read failed: ${error.message}`);
    const rows = (data ?? []) as Row[];
    out.push(...rows);
    if (rows.length < size) return out;
  }
}

/**
 * The accounts our clock should have moved by `at`, through PostgREST; `sb` must be the
 * service-role client. Accounts marked for deletion are left out, as the jobs leave them out.
 */
export async function readBacklog(
  sb: SupabaseClient,
  at: Date,
  pageSize = BACKLOG_PAGE,
): Promise<BacklogRow[]> {
  const accounts = () =>
    sb.from('accounts').select(COLUMNS).is('deleted_at', null).is('deletion_confirmed_at', null);
  // One read after the other: the script runs once by hand, and nothing waits on it.
  const ended = await allPages(pageSize, (from, to) =>
    accounts()
      .eq('state', 'pro_trial')
      .eq('trial_variant', 'no_card')
      .lt('trial_ends_at', new Date(at.getTime() + 1).toISOString())
      .order('id', { ascending: true })
      .range(from, to),
  );
  const lapsed = await allPages(pageSize, (from, to) =>
    accounts()
      .eq('state', 'past_due')
      .lt('past_due_since', new Date(at.getTime() - PAST_DUE_GRACE_DAYS * DAY_MS).toISOString())
      .order('id', { ascending: true })
      .range(from, to),
  );
  const row = (kind: BacklogKind) => (r: Row) => ({
    accountId: r.id,
    kind,
    limitsMatchPlan: limitsMatchPlan(r),
  });
  return [...ended.map(row('expire')), ...lapsed.map(row('lapse'))];
}

export interface BacklogCount {
  accounts: number;
  /** Of those, how many hold limits that are not their plan's. */
  limitsMismatch: number;
}

export interface BacklogReport {
  at: string;
  /** Distinct accounts in either group. */
  distinctAccounts: number;
  trialsPastExpiry: BacklogCount;
  pastDueNotDowngraded: BacklogCount;
}

/** Counts only: no id, email or name. */
export function reportBacklog(rows: readonly BacklogRow[], at: Date): BacklogReport {
  const count = (kind: BacklogKind): BacklogCount => {
    const of = rows.filter((r) => r.kind === kind);
    return {
      accounts: new Set(of.map((r) => r.accountId)).size,
      limitsMismatch: new Set(of.filter((r) => !r.limitsMatchPlan).map((r) => r.accountId)).size,
    };
  };
  return {
    at: at.toISOString(),
    distinctAccounts: new Set(rows.map((r) => r.accountId)).size,
    trialsPastExpiry: count('expire'),
    pastDueNotDowngraded: count('lapse'),
  };
}

export interface ReconcileDeps {
  sb: SupabaseClient;
  store: EntitlementStore;
  /** Where a write sends each plan. Not used by a dry run. */
  sinks: EffectSinks;
  at: Date;
  /** False (the default) logs what would change and writes nothing. */
  write?: boolean;
  log: (line: string) => void;
}

export type ReconcileOutcome = 'would_apply' | 'would_ignore' | 'applied' | 'ignored' | 'failed';

export interface ReconcileSummary {
  write: boolean;
  report: BacklogReport;
  outcomes: Record<ReconcileOutcome, number>;
}

const eventOf = (kind: BacklogKind, at: Date): ClockEvent =>
  kind === 'expire' ? { type: 'trial_expired', at } : { type: 'past_due_lapsed', at };

/**
 * Logs one line per account: what the machine decides for it, and whether that was written. An
 * account that fails is logged and the rest go on; the summary counts it.
 */
export async function reconcileBacklog(deps: ReconcileDeps): Promise<ReconcileSummary> {
  const write = deps.write === true;
  const rows = await readBacklog(deps.sb, deps.at);
  const report = reportBacklog(rows, deps.at);
  const outcomes: Record<ReconcileOutcome, number> = {
    would_apply: 0,
    would_ignore: 0,
    applied: 0,
    ignored: 0,
    failed: 0,
  };
  deps.log(`${write ? 'WRITE' : 'DRY RUN'} at ${report.at}: ${JSON.stringify(report)}`);
  for (const r of rows) {
    const event = eventOf(r.kind, deps.at);
    const limits = r.limitsMatchPlan ? '' : ' limits:mismatch';
    try {
      const stored = await deps.store.load(r.accountId);
      if (stored === null) throw new Error('account not found');
      const from = stored.snapshot.state;
      if (!write) {
        const t = next(stored.snapshot, event);
        const outcome = t.outcome === 'applied' ? 'would_apply' : 'would_ignore';
        outcomes[outcome] += 1;
        deps.log(
          `${outcome} ${r.accountId} ${event.type} ${from} -> ${t.state.state}${limits}` +
            (t.outcome === 'ignored' ? ` (${t.reason})` : ''),
        );
        continue;
      }
      const decision = await applyClockEvent(deps.store, r.accountId, event);
      await dispatchPlanned(decision.planned, deps.sinks);
      outcomes[decision.outcome] += 1;
      const to = decision.outcome === 'applied' ? 'free' : from;
      deps.log(
        `${decision.outcome} ${r.accountId} ${event.type} ${from} -> ${to}${limits}` +
          (decision.reason === null ? '' : ` (${decision.reason})`),
      );
    } catch (e) {
      outcomes.failed += 1;
      deps.log(
        `failed ${r.accountId} ${event.type}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  deps.log(`${write ? 'WRITE' : 'DRY RUN'} done: ${JSON.stringify(outcomes)}`);
  return { write, report, outcomes };
}
