/**
 * The look store (issue #641): `public.looks`, over the service-role client. A look is one reading of a
 * site that is not a check: it makes no `checks` row.
 *
 * A daily, manual or deploy look is opened before its work starts, as `failed` with the reason
 * `not_finished`, and settled when the work ends, so a look whose run died says so instead of reading
 * as unchanged. `settle` never takes `changed` back: the watched pages and the crawler tests of one
 * daily look settle the same row, in either order.
 *
 * `body` is read here with the service role only; `authenticated` has no grant on it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { VerdictClass } from './sentinel';

export type LookKind =
  | 'daily_look'
  | 'hourly_robots_day'
  | 'deploy_look'
  | 'rival_look'
  | 'manual_look';

/** How a look ended. A reason is there exactly when it failed or was refused. */
export type LookResult =
  | { outcome: 'unchanged' | 'changed' }
  | { outcome: 'failed' | 'refused'; reason: string };

/** `looks.crawler_access`: what a look found of each crawler, by its registry token. */
export type CrawlerAccess = Record<string, Exclude<VerdictClass, 'unknown'>>;

/**
 * What the robots.txt a look read said to one crawler: for each answer, when it was first and last read
 * so. The hourly reads share one row a day, and a crawler may be let in and shut out in it.
 */
export type DeclaredReads = { [met in 'allowed' | 'blocked']?: [first: string, last: string] };

/** `looks.crawler_access` as stored: a crawler's class, or what robots.txt alone declared of it. */
export type StoredAccess = Record<string, CrawlerAccess[string] | DeclaredReads>;

/** What a daily, manual or deploy look is stored as until it is settled. */
export const NOT_FINISHED = { outcome: 'failed', reason: 'not_finished' } as const;

const REASON = /^[a-z0-9_]{1,40}$/;

/** A site's robots.txt day, as the hourly read finds it. */
export interface RobotsDay {
  id: string;
  outcome: LookResult['outcome'];
  reason: string | null;
  readCount: number;
  failedCount: number;
  finishedAt: string;
  contentHash: string | null;
  body: string | null;
  /** What each crawler was told, over the day's reads; null when none succeeded. */
  access: StoredAccess | null;
}

/** The last robots.txt that was read: its hash and its text. */
export interface RobotsRead {
  contentHash: string;
  body: string;
}

/** What a look compares robots.txt with, and when the hourly reads last read it so. */
export interface RobotsBaseline extends RobotsRead {
  /** Null when a read that failed may have come after it. */
  readAt: string | null;
}

/**
 * When a day's text was last read, or null when the row does not say. `finishedAt` moves on a read that
 * failed too: a day that is not `changed` has its latest read's outcome, and one that is says only how
 * many failed.
 */
export const lastReadAt = (
  d: Pick<RobotsDay, 'outcome' | 'readCount' | 'failedCount' | 'finishedAt'>,
): string | null =>
  d.readCount > 0 && (d.outcome === 'unchanged' || (d.outcome === 'changed' && d.failedCount === 0))
    ? d.finishedAt
    : null;

export interface LookStore {
  /** The site's daily look on `day`, opened when it has none yet. */
  openDaily(siteId: string, day: string, at: string): Promise<string>;
  /** A new manual look. */
  openManual(siteId: string, at: string): Promise<string>;
  /** Takes back a manual look that did not start. */
  dropManual(lookId: string): Promise<void>;
  /** The site's manual looks started after `since`. */
  countManual(siteId: string, since: string): Promise<number>;
  look(
    lookId: string,
  ): Promise<{ siteId: string; kind: LookKind; access: StoredAccess | null } | null>;
  /**
   * Ends a look. A look already `changed` stays so. `access` is stored with the outcome; without it the
   * row keeps the crawler access it has. A row already `changed` keeps the access it has too, unless
   * `merged` says that `access` holds it.
   */
  settle(
    lookId: string,
    result: LookResult,
    at: string,
    access?: StoredAccess | null,
    merged?: boolean,
  ): Promise<void>;
  /** Stores a look's crawler access, and does not end the look. */
  storeAccess(lookId: string, access: StoredAccess): Promise<void>;
  robotsDay(siteId: string, day: string): Promise<RobotsDay | null>;
  /** The last robots.txt the hourly reads read, on a day before `day` when given; null for none. */
  robotsLast(siteId: string, day?: string): Promise<RobotsBaseline | null>;
  /** Opens the day's row with no read counted yet, holding what was last read. */
  openRobotsDay(siteId: string, day: string, at: string, last: RobotsRead | null): Promise<string>;
  /** Counts one read into the day's row; throws when another read counted since `readCount`. */
  countRobotsRead(
    lookId: string,
    readCount: number,
    next: Omit<RobotsDay, 'id' | 'readCount'>,
  ): Promise<void>;
  /** The site's deploy looks started at `since` or later. */
  deployLooks(
    siteId: string,
    since: string,
  ): Promise<{ id: string; deployRef: string | null; startedAt: string }[]>;
  /** A deploy look. */
  insertDeploy(row: {
    siteId: string;
    deployRef: string | null;
    checkId: string | null;
    startedAt: string;
    finishedAt: string;
    result: LookResult;
  }): Promise<string>;
}

/** The UTC day of an instant, `YYYY-MM-DD`. */
export const utcDay = (at: string): string => new Date(at).toISOString().split('T')[0]!;

/** `outcome` and `reason` as the row holds them. */
export function resultColumns(result: LookResult): { outcome: string; reason: string | null } {
  if (!('reason' in result)) return { outcome: result.outcome, reason: null };
  if (!REASON.test(result.reason)) throw new Error(`look store: not a reason: ${result.reason}`);
  return { outcome: result.outcome, reason: result.reason };
}

const UNIQUE_VIOLATION = '23505';

type DbError = { code?: string } | null;
/** Names what was asked and Postgres's code only: a message can quote the row. */
const check = (what: string, error: DbError): void => {
  if (error) throw new Error(`look store: ${what}: ${error.code ?? 'error'}`);
};

export function supabaseLookStore(sb: SupabaseClient): LookStore {
  const insert = async (what: string, row: Record<string, unknown>): Promise<string | null> => {
    const { data, error } = await sb.from('looks').insert(row).select('id').maybeSingle();
    if (error?.code === UNIQUE_VIOLATION) return null;
    check(what, error);
    return (data as { id: string }).id;
  };
  const inserted = async (what: string, row: Record<string, unknown>): Promise<string> => {
    const id = await insert(what, row);
    if (id === null) throw new Error(`look store: ${what}: ${UNIQUE_VIOLATION}`);
    return id;
  };
  const ofDay = async (kind: LookKind, siteId: string, day: string, columns: string) => {
    const { data, error } = await sb
      .from('looks')
      .select(columns)
      .eq('site_id', siteId)
      .eq('kind', kind)
      .eq('day', day)
      .maybeSingle();
    check(`reading the ${kind}`, error);
    return data as Record<string, unknown> | null;
  };
  const opened = (siteId: string, kind: LookKind, day: string, at: string) => ({
    site_id: siteId,
    kind,
    day,
    started_at: at,
    finished_at: at,
    ...NOT_FINISHED,
  });

  return {
    async openDaily(siteId, day, at) {
      const had = await ofDay('daily_look', siteId, day, 'id');
      if (had) return had.id as string;
      const id = await insert('opening a daily look', opened(siteId, 'daily_look', day, at));
      if (id !== null) return id;
      // Another run opened it between the read and the insert (looks_site_daily_uq).
      return (await ofDay('daily_look', siteId, day, 'id'))!.id as string;
    },

    openManual: (siteId, at) =>
      inserted('opening a manual look', opened(siteId, 'manual_look', utcDay(at), at)),

    async dropManual(lookId) {
      const { error } = await sb.from('looks').delete().eq('id', lookId).eq('kind', 'manual_look');
      check('dropping a manual look', error);
    },

    async countManual(siteId, since) {
      const { count, error } = await sb
        .from('looks')
        .select('id', { count: 'exact', head: true })
        .eq('site_id', siteId)
        .eq('kind', 'manual_look')
        .gt('started_at', since);
      check('counting manual looks', error);
      // A count that did not come back must not read as none: the cap rests on it.
      if (count === null) throw new Error('look store: counting manual looks: no count');
      return count;
    },

    async look(lookId) {
      const { data, error } = await sb
        .from('looks')
        .select('site_id, kind, crawler_access')
        .eq('id', lookId)
        .maybeSingle();
      check('reading a look', error);
      return data
        ? {
            siteId: data.site_id as string,
            kind: data.kind as LookKind,
            access: data.crawler_access as StoredAccess | null,
          }
        : null;
    },

    async settle(lookId, result, at, access, merged = false) {
      const said = access ? { crawler_access: access } : {};
      const row = { ...resultColumns(result), finished_at: at, ...said };
      const update = sb.from('looks').update(row).eq('id', lookId);
      const { data, error } = await (
        result.outcome === 'changed' ? update : update.neq('outcome', 'changed')
      ).select('id');
      check('settling a look', error);
      if (!access || (data as unknown[]).length > 0) return;
      // The row is `changed` already and stays so; what the crawlers met is still to be stored.
      const store = sb.from('looks').update(said).eq('id', lookId);
      const { error: unsaid } = await (merged ? store : store.is('crawler_access', null));
      check("storing a look's crawler access", unsaid);
    },

    async storeAccess(lookId, access) {
      const { error } = await sb.from('looks').update({ crawler_access: access }).eq('id', lookId);
      check("storing a look's crawler access", error);
    },

    async robotsDay(siteId, day) {
      const r = await ofDay(
        'hourly_robots_day',
        siteId,
        day,
        'id, outcome, reason, read_count, failed_count, finished_at, content_hash, body, crawler_access',
      );
      return r
        ? {
            id: r.id as string,
            outcome: r.outcome as RobotsDay['outcome'],
            reason: r.reason as string | null,
            readCount: r.read_count as number,
            failedCount: r.failed_count as number,
            finishedAt: r.finished_at as string,
            contentHash: r.content_hash as string | null,
            body: r.body as string | null,
            access: r.crawler_access as StoredAccess | null,
          }
        : null;
    },

    async robotsLast(siteId, day) {
      const read = sb
        .from('looks')
        .select('content_hash, body, outcome, read_count, failed_count, finished_at')
        .eq('site_id', siteId)
        .eq('kind', 'hourly_robots_day')
        .not('content_hash', 'is', null);
      const { data, error } = await (day === undefined ? read : read.lt('day', day))
        .order('day', { ascending: false })
        .limit(1)
        .maybeSingle();
      check('reading the last robots.txt', error);
      return data
        ? {
            contentHash: data.content_hash as string,
            body: (data.body ?? '') as string,
            readAt: lastReadAt({
              outcome: data.outcome as RobotsDay['outcome'],
              readCount: data.read_count as number,
              failedCount: data.failed_count as number,
              finishedAt: data.finished_at as string,
            }),
          }
        : null;
    },

    openRobotsDay: (siteId, day, at, last) =>
      inserted('opening a robots.txt day', {
        site_id: siteId,
        kind: 'hourly_robots_day',
        day,
        started_at: at,
        finished_at: at,
        outcome: 'unchanged',
        read_count: 0,
        failed_count: 0,
        content_hash: last?.contentHash ?? null,
        body: last?.body ?? null,
      }),

    async countRobotsRead(lookId, readCount, next) {
      const { data, error } = await sb
        .from('looks')
        .update({
          outcome: next.outcome,
          reason: next.reason,
          read_count: readCount + 1,
          failed_count: next.failedCount,
          finished_at: next.finishedAt,
          content_hash: next.contentHash,
          body: next.body,
          crawler_access: next.access,
        })
        .eq('id', lookId)
        .eq('read_count', readCount)
        .select('id');
      check('counting a robots.txt read', error);
      if ((data as unknown[]).length === 0) {
        throw new Error('look store: counting a robots.txt read: another read counted first');
      }
    },

    async deployLooks(siteId, since) {
      const { data, error } = await sb
        .from('looks')
        .select('id, deploy_ref, started_at')
        .eq('site_id', siteId)
        .eq('kind', 'deploy_look')
        .gte('started_at', since);
      check('reading deploy looks', error);
      return (data as Record<string, unknown>[]).map((r) => ({
        id: r.id as string,
        deployRef: r.deploy_ref as string | null,
        startedAt: new Date(r.started_at as string).toISOString(),
      }));
    },

    insertDeploy: async (d) =>
      inserted('writing a deploy look', {
        site_id: d.siteId,
        kind: 'deploy_look',
        day: utcDay(d.startedAt),
        started_at: d.startedAt,
        finished_at: d.finishedAt,
        ...resultColumns(d.result),
        deploy_ref: d.deployRef,
        check_id: d.checkId,
      }),
  };
}
