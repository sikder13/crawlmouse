/**
 * The hourly robots.txt look's work (issue #641), which `crawlmouse.look.robots-tick` and
 * `crawlmouse.look.robots-read` (inngest/looks.ts) run.
 *
 * - `robotsDue(hour)`: one `look.robots.requested` per site the daily sentinel would watch (kept, live,
 *   unpaused, not staging, on a paid tier) that the switch is on for.
 * - `robotsRead(site, hour)`: one read, compared with the last one that was read, and counted into the
 *   site's one row for that UTC day.
 *
 * The order inside a read is what makes a retry safe: the day's row is there first, holding what was
 * last read; the events name it; and only then is the new text stored. A run that dies between the
 * two finds the same difference again and records the same events, once.
 *
 * A day's outcome is `changed` from its first change on. Otherwise it is its latest read's, and
 * `failed_count` keeps how many reads failed or were refused. `crawler_access` keeps what each read
 * that succeeded said to each crawler, for the Timeline's grid.
 */
import type { safeFetch } from '@crawlmouse/engine/v2/pipeline';
import { effectiveTier } from '../../entitlement-v2';
import { clockFromAccountRow } from '../pipeline/account-clock';
import type { LookEvent } from '../record/record-event';
import { lastReadAt, utcDay, type LookStore, type RobotsBaseline } from './look-store';
import { inLists } from './paged';
import { diffRobots, fetchRobots, robotsChanges, type RobotsAnswer } from './robots-hourly';
import {
  declaredRead,
  SENTINEL_PAGE,
  type SentinelStore,
  type WatchableSite,
} from './sentinel-work';

export interface RobotsRequested {
  id: string;
  name: 'look.robots.requested';
  data: { siteId: string; hour: string };
}

/** What every look is held to before it starts. */
export interface LookGate {
  /** Whether the monitoring engine is on for this account. */
  on(accountId: string): Promise<boolean>;
  paused(): boolean;
  now(): number;
}

export interface RobotsDeps extends LookGate {
  sites: Pick<SentinelStore, 'watchableSites' | 'watchableSite'>;
  looks: Pick<LookStore, 'robotsDay' | 'robotsLast' | 'openRobotsDay' | 'countRobotsRead'>;
  record(event: LookEvent): Promise<boolean>;
  fetch: typeof safeFetch;
  /** The hour's ceiling on looks across all sites; false when reached or not counted. */
  global(): Promise<boolean>;
  send(events: RobotsRequested[]): Promise<unknown>;
}

/** Whether a site the sentinel's store lists may be looked at: a paid tier now, and the switch on. */
export async function lookable(gate: LookGate, site: WatchableSite): Promise<boolean> {
  const tier = effectiveTier(clockFromAccountRow(site.account), new Date(gate.now()));
  return tier !== 'free' && (await gate.on(site.account.id as string));
}

/**
 * Compares an answer with the last robots.txt read and records each change of rules, for the hourly
 * read and the manual look alike. Answers how many it found, those another look recorded first
 * included; none when either side was not read.
 */
export async function recordRobots(
  record: (event: LookEvent) => Promise<boolean>,
  answer: RobotsAnswer,
  last: RobotsBaseline | null,
  look: Pick<LookEvent, 'siteId' | 'lookId' | 'source' | 'detectedAt' | 'where'>,
): Promise<number> {
  if (!answer.read || last === null || answer.contentHash === last.contentHash) return 0;
  const changes = robotsChanges(diffRobots(last.body, answer.body));
  const robots = { from: last.contentHash, to: answer.contentHash, readAt: last.readAt };
  for (const c of changes) {
    await record({ ...look, ...c, subject: 'crawler_access', pagesAffected: 0, robots });
  }
  return changes.length;
}

export function robotsWork(deps: RobotsDeps) {
  return {
    async robotsDue(hour: string): Promise<{ skip: string } | { sent: number }> {
      if (deps.paused()) return { skip: 'crawl_paused' };
      const due: string[] = [];
      for (let offset = 0; ; offset += SENTINEL_PAGE) {
        const page = await deps.sites.watchableSites(offset);
        for (const s of page.sites) if (await lookable(deps, s)) due.push(s.siteId);
        if (page.scanned < SENTINEL_PAGE) break;
      }
      for (const ids of inLists(due)) {
        await deps.send(
          ids.map((siteId) => ({
            id: `look-robots:${siteId}:${hour}`,
            name: 'look.robots.requested',
            data: { siteId, hour },
          })),
        );
      }
      return { sent: due.length };
    },

    async robotsRead(
      siteId: string,
      hour: string,
    ): Promise<{ skip: string } | { outcome: string; changes: number }> {
      if (deps.paused()) return { skip: 'crawl_paused' };
      const site = await deps.sites.watchableSite(siteId);
      if (site === null || !(await lookable(deps, site))) return { skip: 'not_watched' };
      const day = utcDay(hour);
      const had = await deps.looks.robotsDay(siteId, day);
      if (had && had.readCount > 0 && Date.parse(had.finishedAt) >= Date.parse(hour)) {
        return { skip: 'already_read' };
      }
      if (!(await deps.global())) return { skip: 'capacity' };

      const answer = await fetchRobots(site.host, deps.fetch);
      const at = new Date(deps.now()).toISOString();
      const last =
        had && had.contentHash !== null
          ? { contentHash: had.contentHash, body: had.body ?? '', readAt: lastReadAt(had) }
          : await deps.looks.robotsLast(siteId, day);
      const lookId = had?.id ?? (await deps.looks.openRobotsDay(siteId, day, at, last));

      const changes = await recordRobots(deps.record, answer, last, {
        siteId,
        lookId,
        source: 'hourly_robots_read',
        detectedAt: at,
        // The hour is part of it: a day has one look, and a rule may change and change back in it.
        where: `robots.txt, ${hour.split('T')[1]!.split(':')[0]!}:00 UTC read`,
      });

      const changed = changes > 0 || had?.outcome === 'changed';
      const result = answer.read ? { outcome: 'unchanged' as const, reason: null } : answer.result;
      const kept = answer.read ? answer : last;
      await deps.looks.countRobotsRead(lookId, had?.readCount ?? 0, {
        ...(changed ? { outcome: 'changed' as const, reason: null } : result),
        failedCount: (had?.failedCount ?? 0) + (answer.read ? 0 : 1),
        finishedAt: at,
        contentHash: kept?.contentHash ?? null,
        body: kept?.body ?? null,
        access: answer.read ? declaredRead(answer.body, at, had?.access) : (had?.access ?? null),
      });
      return {
        outcome: changes > 0 ? 'changed' : result.outcome,
        changes,
      };
    },
  };
}
