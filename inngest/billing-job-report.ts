/**
 * S-04: what the billing jobs (`crawlmouse.trial.clock`, `crawlmouse.billing.past-due-sweep`) say
 * about each run, and how a failed or missed run reaches the owner.
 *
 * - `summarize` builds a run's summary: `due`, `processed`, `skipped` with a count per reason, and
 *   `failed` with account ids. A summary holds account ids, counts, reasons the entitlement machine
 *   gave and a stage name; it holds no address and no error message.
 * - `alertOf` answers the alert a summary calls for: `failed` when an account failed, `exception`
 *   when a stage outside the accounts threw (`error`), else none.
 * - `missedSlots` lists the hourly slots in a window that have no summary: the heartbeat's check
 *   (billing-heartbeat.ts) and the status script's (scripts/ops/billing-job-status.ts).
 * - `recordBillingJobSummary` logs a summary as one JSON line and sends it as the event
 *   `billing.job.summary`; `inngestSummaryHistory` reads those events back from Inngest's REST API.
 *
 * The alert itself (Sentry, which pages the owner) is injected by the app
 * (apps/web/lib/billing/job-report.ts), so this package carries no error-tracker dependency.
 */
import { inngest } from './client';

export const BILLING_JOB_SUMMARY_EVENT = 'billing.job.summary';

export interface SkipReason {
  reason: string;
  count: number;
}

export interface BillingJobSummary {
  /** The job's Inngest function id. */
  job: string;
  /** The run's time, as its `now` step read it, ISO. */
  at: string;
  /** Accounts the run listed. */
  due: number;
  /** Accounts the entitlement machine applied the event to, and whose plan was sent. */
  processed: number;
  /** Accounts the machine ignored, counted by its reason. */
  skipped: { count: number; reasons: SkipReason[] };
  /** Accounts whose step failed past its retries, by id. */
  failed: { count: number; accountIds: string[] };
  /** The stage outside the accounts that failed (`due`, `reminders`, `candidates`), or null. */
  error: string | null;
}

export type AccountOutcome =
  | { accountId: string; outcome: 'applied' }
  | { accountId: string; outcome: 'ignored'; reason: string | null }
  | { accountId: string; outcome: 'failed' };

export type BillingJobAlertKind = 'failed' | 'exception' | 'missed';

export interface BillingJobAlert {
  job: string;
  kind: BillingJobAlertKind;
  /** The run's time, or for `missed` the heartbeat's. */
  at: string;
  failedAccountIds: string[];
  /** For `exception`: the stage that failed. */
  stage: string | null;
  /** For `missed`: the scheduled time that has no run. */
  expectedAt: string | null;
  /** For `missed`: the latest run read, or null when none was. */
  lastRunAt: string | null;
}

export interface BillingJobReport {
  /** Logs the summary and records it where the heartbeat and the status script read it. */
  record(summary: BillingJobSummary): Promise<void>;
  /** Raises the alert: a Sentry event, which pages the owner. Throws when it was not sent. */
  alert(alert: BillingJobAlert): Promise<void>;
}

/** The reason counted when the machine gave none. */
const NO_REASON = 'ignored';

export function summarize(
  job: string,
  at: Date,
  due: number,
  outcomes: readonly AccountOutcome[],
  error: string | null,
): BillingJobSummary {
  let processed = 0;
  const failed: string[] = [];
  const reasons = new Map<string, number>();
  for (const o of outcomes) {
    if (o.outcome === 'applied') processed += 1;
    else if (o.outcome === 'failed') failed.push(o.accountId);
    else {
      const reason = o.reason ?? NO_REASON;
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    }
  }
  const skipped = [...reasons]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => a.reason.localeCompare(b.reason));
  return {
    job,
    at: at.toISOString(),
    due,
    processed,
    skipped: { count: skipped.reduce((n, r) => n + r.count, 0), reasons: skipped },
    failed: { count: failed.length, accountIds: failed },
    error,
  };
}

export function alertOf(summary: BillingJobSummary): BillingJobAlert | null {
  if (summary.failed.count === 0 && summary.error === null) return null;
  return {
    job: summary.job,
    kind: summary.error !== null ? 'exception' : 'failed',
    at: summary.at,
    failedAccountIds: summary.failed.accountIds,
    stage: summary.error,
    expectedAt: null,
    lastRunAt: null,
  };
}

/** A job that runs once an hour, at `minute` past (its cron is `<minute> * * * *`). */
export interface HourlySchedule {
  job: string;
  minute: number;
}

export interface MissedSlot {
  job: string;
  expectedAt: string;
  /** The latest run of the job read, at or before the window's end; null when none was. */
  lastRunAt: string | null;
}

const HOUR_MS = 3_600_000;
/**
 * How far before its slot a run's time may read and still count for it: the run reads the time in
 * its first step, after the cron fired, so only clock skew between Inngest and the app moves it
 * earlier.
 */
export const SLOT_SKEW_MS = 60_000;

/**
 * Each slot of each schedule with `from < slot <= to` that no run is in. A run is in the slot whose
 * time it reads at or after (less SLOT_SKEW_MS), before the next slot (less the same).
 */
export function missedSlots(
  schedules: readonly HourlySchedule[],
  runs: readonly { job: string; at: string }[],
  from: Date,
  to: Date,
): MissedSlot[] {
  const missed: MissedSlot[] = [];
  for (const s of schedules) {
    const times = runs
      .filter((r) => r.job === s.job)
      .map((r) => Date.parse(r.at))
      .filter((t) => Number.isFinite(t))
      .sort((a, b) => a - b);
    const hour = Math.floor(to.getTime() / HOUR_MS) * HOUR_MS;
    let slot = hour + s.minute * 60_000;
    if (slot > to.getTime()) slot -= HOUR_MS;
    const slots: number[] = [];
    for (; slot > from.getTime(); slot -= HOUR_MS) slots.push(slot);
    for (const t of slots.reverse()) {
      const ran = times.some((r) => r >= t - SLOT_SKEW_MS && r < t + HOUR_MS - SLOT_SKEW_MS);
      if (ran) continue;
      const before = times.filter((r) => r <= to.getTime());
      const last = before.length > 0 ? before[before.length - 1]! : null;
      missed.push({
        job: s.job,
        expectedAt: new Date(t).toISOString(),
        lastRunAt: last === null ? null : new Date(last).toISOString(),
      });
    }
  }
  return missed;
}

/** One line per summary, oldest first, then one per missed slot; account ids, counts and reasons. */
export function formatStatus(
  summaries: readonly BillingJobSummary[],
  missed: readonly MissedSlot[],
  truncated: boolean,
): string[] {
  const lines = [...summaries]
    .sort((a, b) => a.at.localeCompare(b.at) || a.job.localeCompare(b.job))
    .map((s) => {
      const reasons = s.skipped.reasons.map((r) => `${r.reason}: ${r.count}`).join('; ');
      return [
        s.at,
        s.job,
        `due=${s.due}`,
        `processed=${s.processed}`,
        `skipped=${s.skipped.count}${reasons === '' ? '' : ` (${reasons})`}`,
        `failed=${s.failed.count}${s.failed.count === 0 ? '' : ` (${s.failed.accountIds.join(', ')})`}`,
        ...(s.error === null ? [] : [`error=${s.error}`]),
      ].join('  ');
    });
  for (const m of missed) {
    lines.push(`${m.expectedAt}  ${m.job}  MISSED  last run: ${m.lastRunAt ?? 'none read'}`);
  }
  if (truncated)
    lines.push('TRUNCATED: more summaries were left unread; the list above is partial');
  if (lines.length === 0) lines.push('no summaries and no missed runs in the window');
  return lines;
}

function isSummary(v: unknown): v is BillingJobSummary {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  const skipped = s.skipped as Record<string, unknown> | null | undefined;
  const failed = s.failed as Record<string, unknown> | null | undefined;
  return (
    typeof s.job === 'string' &&
    typeof s.at === 'string' &&
    typeof s.due === 'number' &&
    typeof s.processed === 'number' &&
    typeof skipped?.count === 'number' &&
    Array.isArray(skipped.reasons) &&
    typeof failed?.count === 'number' &&
    Array.isArray(failed.accountIds) &&
    (s.error === null || typeof s.error === 'string')
  );
}

/** Logs the summary as one JSON line and sends it as `billing.job.summary`. */
export async function recordBillingJobSummary(summary: BillingJobSummary): Promise<void> {
  console.info(JSON.stringify({ event: BILLING_JOB_SUMMARY_EVENT, ...summary }));
  await inngest.send({ name: BILLING_JOB_SUMMARY_EVENT, data: summary });
}

export interface SummaryHistoryOptions {
  /** INNGEST_SIGNING_KEY: the REST API's bearer token. */
  signingKey: string;
  /** INNGEST_ENV, for a branch environment; null or empty for the production one. */
  env?: string | null;
  since: Date;
  fetch?: typeof fetch;
  baseUrl?: string;
  /** Pages read at most; past it the answer says `truncated`. */
  maxPages?: number;
}

export const HISTORY_PAGE = 100;
const HISTORY_MAX_PAGES = 10;

/**
 * The `billing.job.summary` events received since `since`, through Inngest's REST API
 * (`GET /v1/events`, paged by its `cursor`). An event whose data is not a summary is left out.
 */
export async function inngestSummaryHistory(
  opts: SummaryHistoryOptions,
): Promise<{ summaries: BillingJobSummary[]; truncated: boolean }> {
  if (opts.signingKey.trim() === '') throw new Error('billing job history: no signing key');
  const doFetch = opts.fetch ?? fetch;
  const base = opts.baseUrl ?? 'https://api.inngest.com';
  const headers: Record<string, string> = { Authorization: `Bearer ${opts.signingKey}` };
  if (opts.env) headers['X-Inngest-Env'] = opts.env;
  const summaries: BillingJobSummary[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < (opts.maxPages ?? HISTORY_MAX_PAGES); page++) {
    const url = new URL('/v1/events', base);
    url.searchParams.set('name', BILLING_JOB_SUMMARY_EVENT);
    url.searchParams.set('received_after', opts.since.toISOString());
    url.searchParams.set('limit', String(HISTORY_PAGE));
    if (cursor !== null) url.searchParams.set('cursor', cursor);
    const res = await doFetch(url, { headers });
    if (!res.ok) throw new Error(`billing job history: Inngest answered ${res.status}`);
    const body = (await res.json()) as { data?: unknown; cursor?: unknown };
    const events = Array.isArray(body.data) ? body.data : [];
    for (const e of events) {
      const data = (e as { data?: unknown } | null)?.data;
      if (isSummary(data)) summaries.push(data);
    }
    cursor = typeof body.cursor === 'string' && body.cursor !== '' ? body.cursor : null;
    if (cursor === null || events.length < HISTORY_PAGE) return { summaries, truncated: false };
  }
  return { summaries, truncated: true };
}
