/**
 * The line of big audits: at most BIG_AUDITS_AT_ONCE checks with a page cap over LARGE_CHECK_ABOVE run
 * at once, and the others wait, queued, oldest request first.
 *
 * What counts is the check's row: a check is running from its claim to its end, asleep between crawl
 * batches or not. Inngest's concurrency limit counts executing steps, so it cannot hold this
 * (inngest/concurrency.ts). The claim step asks before it claims (steps/lifecycle.ts), and the running
 * page reads the same rows for the place it shows (load-for.ts).
 *
 * No column holds a check's page cap, so it is worked out as `requestCheck` did: from the clock of the
 * account that keeps the site, at the time the check was queued. An account whose plan has changed
 * since is read on its plan now, so for the rest of such a check it can be counted as the other size.
 */
import { ACCOUNT_CLOCK_COLUMNS, clockFromAccountRow } from './account-clock';
import { BIG_AUDITS_AT_ONCE, LINE_FRESH_S } from './big-audits';
import { LARGE_CHECK_ABOVE } from './limits';
import { pageCapFor } from './page-cap';
import type { CheckReader } from './types';

/** A check that has not ended and is not deferred, as the line reads it. Times in ms. */
export interface OpenCheck {
  id: string;
  siteId: string;
  status: 'queued' | 'running';
  queuedAt: number;
  heartbeatAt: number;
  /** Whether its page cap is over LARGE_CHECK_ABOVE. */
  big: boolean;
}

/** Every queued and running check. The checks come from one read, so they are of one moment. */
export async function readOpenChecks(read: CheckReader): Promise<OpenCheck[]> {
  const checks = await read.rows('checks', 'status', ['queued', 'running'], {
    columns: ['id', 'site_id', 'status', 'queued_at', 'heartbeat_at'],
  });
  const ids = (values: unknown[]) => [
    ...new Set(values.filter((v): v is string => typeof v === 'string')),
  ];
  const sites = await read.rows('sites', 'id', ids(checks.map((c) => c.site_id)), {
    columns: ['id', 'account_id'],
  });
  const accounts = await read.rows('accounts', 'id', ids(sites.map((s) => s.account_id)), {
    columns: ['id', ...ACCOUNT_CLOCK_COLUMNS.split(', ')],
  });
  const clocks = new Map(accounts.map((a) => [a.id, clockFromAccountRow(a)]));
  const clockOfSite = new Map(sites.map((s) => [s.id, clocks.get(s.account_id) ?? null]));
  return checks.map((c) => {
    const queuedAt = Date.parse(String(c.queued_at));
    const cap = pageCapFor(clockOfSite.get(c.site_id) ?? null, new Date(queuedAt));
    return {
      id: String(c.id),
      siteId: String(c.site_id),
      status: c.status as OpenCheck['status'],
      queuedAt,
      heartbeatAt: typeof c.heartbeat_at === 'string' ? Date.parse(c.heartbeat_at) : queuedAt,
      big: cap > LARGE_CHECK_ABOVE,
    };
  });
}

/** How many big checks run, `checkId` left out. */
export const othersRunning = (open: readonly OpenCheck[], checkId: string): number =>
  open.filter((c) => c.big && c.status === 'running' && c.id !== checkId).length;

/**
 * The place in line of the queued big check `checkId` at `now`: 1 for the next to start. Null when it
 * may be claimed, and when it is not queued.
 *
 * It may be claimed when the big checks running and those in line before it leave a place. Counting
 * those before it is what keeps checks that ask at the same moment from each taking the last place,
 * and lets the oldest request go first. A check whose site has a check running cannot be claimed
 * itself, so it holds no place.
 */
export function placeInLine(
  open: readonly OpenCheck[],
  checkId: string,
  now: number,
): number | null {
  const own = open.find((c) => c.id === checkId);
  if (own?.status !== 'queued') return null;
  const busySites = new Set(open.filter((c) => c.status === 'running').map((c) => c.siteId));
  const ahead = open.filter(
    (c) =>
      c.big &&
      c.status === 'queued' &&
      c.id !== checkId &&
      now - c.heartbeatAt <= LINE_FRESH_S * 1000 &&
      !busySites.has(c.siteId) &&
      (c.queuedAt < own.queuedAt || (c.queuedAt === own.queuedAt && c.id < own.id)),
  ).length;
  return othersRunning(open, checkId) + ahead >= BIG_AUDITS_AT_ONCE ? ahead + 1 : null;
}

/** The place in line a page shows for `checkId`: `placeInLine`'s for a big check, null for another. */
export const bigPlace = (
  open: readonly OpenCheck[],
  checkId: string,
  now: number,
): number | null =>
  open.some((c) => c.id === checkId && c.big) ? placeInLine(open, checkId, now) : null;
