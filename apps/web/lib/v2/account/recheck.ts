/**
 * The re-check request a route makes for a site (D4, D5): workstream A implements it over migration
 * 20261112000001's capped insert and `requestCheck`; the mark-done route (B) calls it with
 * `fix_recheck`. The caller has already established membership and read the site's entitlement.
 */
export type RecheckTrigger = 'manual' | 'fix_recheck' | 'deploy';

export type RecheckOutcome =
  /** A check was queued now, or this 2-minute bucket's check is still queued. */
  | { queued: true; checkId: string; created: boolean }
  /** The site's re-checks in the last 24 hours are at the cap; the next is allowed then. */
  | { queued: false; reason: 'capped'; nextAllowedAt: string }
  /** This bucket's check has already started, so it cannot take this request (plan revision R6). */
  | { queued: false; reason: 'check_running'; checkId: string }
  /**
   * This bucket's check has already ended (finished, failed or deferred): a request inside the same
   * 2-minute bucket would name it again, so the next is allowed when the bucket ends.
   */
  | { queued: false; reason: 'recently_checked'; nextAllowedAt: string }
  /** The day's `global:audits:day` ceiling is reached (owner ruling: the global ceiling). */
  | { queued: false; reason: 'capacity' }
  | { queued: false; reason: 'removed' | 'paused' };

export interface RecheckRequest {
  siteId: string;
  trigger: RecheckTrigger;
  /**
   * `GATES[tier].manualChecksPerSiteDay` of the site's own account; for a deploy, `checksPerSiteDay`,
   * counted over deploy checks alone.
   */
  cap: number;
  /** The member who asked; none for a deploy, which a hook asks for. */
  requestedByUserId?: string;
  /**
   * Row 17: a full render, queued under the check id the route took the month's use for
   * (`requestCheck`'s `fullRender`).
   */
  fullRender?: { checkId: string };
}

export type RequestRecheck = (req: RecheckRequest) => Promise<RecheckOutcome>;
