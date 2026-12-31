/**
 * Reading a check from outside the pipeline (CC-22b D3): who may read which check, and the shapes
 * the audit pages, the progress stream and the notify and cancel routes share.
 *
 * The rule. A check on a site no account keeps is read by its id, which is the capability. A check
 * on a kept site is read by a member of that site (`isMember`, which production answers with the
 * caller's own database role, so the rule is `is_member_for_site`). `readableCheck` answers null for
 * an id that is not a uuid, a check that does not exist, a check of a removed site and a check the
 * viewer may not read, and its callers turn null into a 404.
 */
import { stableId } from '@crawlmouse/engine/stable-id';
import type { MapDrawing } from '@crawlmouse/engine/v2/pipeline';
import type { Check } from '@crawlmouse/types/v2';
import { isFailureReason, type FailureReason } from '../../../../../inngest/check-events';
import type { CheckDataset, CheckReader, EvidenceStore } from './types';
import type { RobotsMiss } from './robots-miss';
import type { Answer } from './statuses';
import type { Tier } from '../../entitlement-v2';

/** What a viewer's plan opens of a check's fixes: the Free three, or each of them. */
export type FixPlan = 'free' | 'pro';

export interface Viewer {
  /** The signed-in user's id; null for a visitor with no session. */
  userId: string | null;
}

export interface PublicCheckDeps {
  /** A service-role reader: it sees every row, so `readableCheck` decides before anything is returned. */
  read: CheckReader;
  evidence: Pick<EvidenceStore, 'get'>;
  /** Whether `userId` is a member of `siteId`'s account with that site in scope. */
  isMember(siteId: string, userId: string): Promise<boolean>;
  /**
   * The account's effective tier at `now`: it decides what opens of a check's fixes (`free` the Free
   * three, a paid tier each) and how many competitors its pages compare (F-256).
   */
  planOf(accountId: string): Promise<Tier>;
  /** Milliseconds since the epoch. */
  now(): number;
  /**
   * Keeps the count of pages whose links a check does not hold in full, for a check built before it
   * was stored, once a page has counted it (load-for.ts, keep-held.ts). Runs after the response;
   * absent where nothing is kept (a public report, a test).
   */
  keepHeld?(checkId: string, count: number): void;
}

/** A check the viewer may read, as its row and its site's row hold it. */
export interface CheckAccess {
  checkId: string;
  siteId: string;
  /** Null for a site no account keeps. */
  accountId: string | null;
  host: string;
  status: Check['status'];
  trigger: Check['trigger'];
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  expiresAt: string | null;
  failureReason: FailureReason | null;
  progress: Check['progress'];
  /** When a deferred check's continuation is due to start (R1); null in every other status. */
  deferredUntil: string | null;
  /** The stored map drawing's path in the evidence bucket; null when none was drawn. */
  mapPath: string | null;
  /** The two rows the answer was made from, for a reader of the check that would read them again. */
  rows: { check: Record<string, unknown>; site: Record<string, unknown> };
}

/** What `/audit/[id]` shows for a check the viewer may read. */
export type CheckRead =
  | {
      state: 'waiting';
      checkId: string;
      host: string;
      status: 'queued' | 'running' | 'deferred';
      queuedAt: string;
      startedAt: string | null;
      progress: Check['progress'];
      /**
       * When the rest of a deferred check resumes, as its row holds it (R1); null while it is queued
       * or running. The continuation starts at or shortly after it.
       */
      deferredUntil: string | null;
      kept: boolean;
      /** A queued big audit's place in line, 1 for the next to start (big-line.ts). Absent otherwise. */
      place?: number;
      /** V2_RUNNING_FIRST_RESULTS is on for the reader (sprint-flags.ts). Absent otherwise. */
      firstResults?: true;
    }
  | {
      state: 'ready';
      checkId: string;
      host: string;
      kept: boolean;
      /** `free` for a check no account keeps; a kept check's is its account's (`planOf`). */
      plan: FixPlan;
      /** How many competitors the reader's plan compares: `GATES[tier].competitorsPerSite`, 0 unkept. */
      competitors: number;
      dataset: CheckDataset;
      /** The drawing stored when the check was built; null when there is none to read. */
      map: MapDrawing | null;
      /**
       * The ids of the site's fixes with a packet, on the overview's read, which reads one packet
       * (load-fixes.ts). Absent where `dataset` holds the packets.
       */
      packeted?: ReadonlySet<string>;
      /**
       * The check stored no `links_not_all_held` and the overview's read, which never reads the whole
       * link graph, could not count it (load.ts EdgeRead). Absent otherwise.
       */
      linksUncounted?: true;
      /**
       * A partial check whose pause met a crawler update (another worker release): it ended with what
       * the earlier release read (`crawlerUpdated`, redeploy.ts). Absent otherwise.
       */
      crawlerUpdated?: true;
    }
  | {
      state: 'failed';
      checkId: string;
      host: string;
      failedAt: string;
      reason: FailureReason;
      kept: boolean;
      /**
       * A check that read nothing because the site kept answering our crawl 429 and we stopped, as
       * it asked (Q1's break R3b): its page says so rather than blame robots.txt or a firewall.
       */
      backoff: boolean;
      /**
       * A nothing_read or site_unreachable check's homepage robots.txt that could not be used, as its
       * crawl batches recorded it (`robotsMissOf`, robots-miss.ts); null for any other check, and for
       * one whose batches kept none.
       */
      robots: RobotsMiss | null;
      /**
       * A nothing_read check none of whose pages answered 2xx: what they answered, by status, challenge
       * and the host a redirect away led to, most pages first (`answeredOf`, statuses.ts). Empty for any
       * other check, and for one with a crawl batch read before its answers were kept.
       */
      answered: Answer[];
      /**
       * A `canceled` check whose times rule out the run's time limit (`timeLimitRuledOut`,
       * cancel-cause.ts), so it was cancelled. Absent otherwise: for a `canceled` check, the row does
       * not say which of the two it was.
       */
      cancelled?: true;
    }
  | {
      state: 'expired';
      checkId: string;
      host: string;
      expiredAt: string;
      finishedAt: string | null;
    };

/** `loadCheckFor`'s signature (pipeline/load-for.ts): null is a 404. */
export type LoadCheckFor = (
  deps: PublicCheckDeps,
  id: string,
  viewer: Viewer,
) => Promise<CheckRead | null>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export async function readableCheck(
  deps: Pick<PublicCheckDeps, 'read' | 'isMember'>,
  id: string,
  viewer: Viewer,
): Promise<CheckAccess | null> {
  if (!UUID.test(id)) return null;
  const [check] = await deps.read.rows('checks', 'id', [id]);
  if (!check) return null;
  const siteId = String(check.site_id);
  // Asked beside the site's row, since both take the site's id alone. Only a kept site's answer is
  // used, and a failed read of the row is the one thrown when both fail.
  const member = viewer.userId === null ? null : deps.isMember(siteId, viewer.userId);
  member?.catch(() => undefined);
  const [site] = await deps.read.rows('sites', 'id', [siteId]);
  if (!site || site.removed_at !== null) return null;
  const accountId = text(site.account_id);
  if (accountId !== null && (member === null || !(await member))) return null;
  const reason = check.failure_reason;
  return {
    checkId: String(check.id),
    siteId,
    accountId,
    host: String(site.host),
    status: check.status as Check['status'],
    trigger: check.trigger as Check['trigger'],
    queuedAt: String(check.queued_at),
    startedAt: text(check.started_at),
    finishedAt: text(check.finished_at),
    expiresAt: text(check.expires_at),
    failureReason: isFailureReason(reason) ? reason : null,
    progress: (check.progress ?? null) as Check['progress'],
    deferredUntil: text(check.deferred_until),
    mapPath: text(check.map_path),
    rows: { check, site },
  };
}

/** Whether the check's `expires_at` has passed at `now` (milliseconds). A kept check has none. */
export const isExpired = (access: Pick<CheckAccess, 'expiresAt'>, now: number): boolean =>
  access.expiresAt !== null && Date.parse(access.expiresAt) <= now;

/**
 * The ids of the check and the unkept site a public start makes (D2): derived from the caller's
 * request id and the host, so a retried request names the same two rows.
 */
export const publicCheckId = (requestId: string, host: string): string =>
  stableId('public_check', requestId, host);
export const publicSiteId = (requestId: string, host: string): string =>
  stableId('public_site', requestId, host);

/**
 * How a product event names a check. The check id is the capability to read the check, so the
 * server's events carry this hash of it as `check_ref` and not the id (app/api/checks/_lib/events.ts).
 * The audit pages' browser events (`result_viewed`, `fix_opened`, `keep_clicked`) carry `check_ref`
 * too, beside the page's URL, which holds the id.
 */
export const checkRef = (checkId: string): string => stableId('check_ref', checkId);
