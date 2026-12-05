/**
 * Owner rule R4 (1 Dec): an alert is confirmed before it is sent. The pure half.
 *
 * A check that fired an alert on a crawler-access change waits `CONFIRM_DELAY_MS` (inngest/alerts.ts), then reads the
 * site again the way the daily sentinel looks (one page per template, each identity, through the
 * worker's access batch; sentinel-work.ts), and compares that second read with the check that fired.
 *
 * - `agree`: the second read sees what the check saw, so the change is sent, marked confirmed.
 * - `disagree`: it does not, so the change was a blip (a timeout, a one-off 5xx, a challenge page, a
 *   deploy in progress). It is not sent; its channel rows are `suppressed`, reason `unconfirmed`.
 * - `unread`: the second read could not answer for it. It is read once more after the same delay;
 *   unread twice, it is sent marked "seen once", since silence on a real block costs more than one
 *   marked message.
 *
 * What counts as a second read of robots.txt is narrower than any answer (`usableRobots`): the
 * worker caches robots.txt across batches for 10 minutes (packages/worker/src/batch/site-rules.ts,
 * ROBOTS_TTL_MS), so a cached copy is the first read again; a 5xx, an unreachable file and a 429 are
 * "could not read", never agreement. The worker reads every 4xx as "no robots.txt" and so answers a
 * crawler `allowed` after a 429; that answer is not taken as disagreement either.
 *
 * This confirms crawler access only (`needsConfirming`); the other subjects are sent as they were
 * before R4: their second read is a later change.
 */
import type { Change } from '@crawlmouse/types/v2';
import { movements, verdictClass, type Look } from './sentinel';

type ChangeSubject = Change['subject'];

export type Reading = 'agree' | 'disagree' | 'unread';

/** One robots.txt reading of a look, as the worker reports it (`RobotsEvidenceSchema`). */
export interface RobotsRead {
  state: 'rules' | 'none' | 'unreachable' | 'too_large' | 'refused';
  status: number | null;
  from_cache: boolean;
  body: string | null;
  body_complete: boolean;
}

/** The check that fired, as the comparison reads it. */
export interface CheckSide {
  /** Its access tests. */
  tests: readonly Look[];
  /** The robots.txt it read (`checks.diff_inputs.robots_txt`); null when it found none. */
  robotsTxt: string | null;
}

/** The second read: a look's access tests and its robots.txt readings. */
export interface SecondRead {
  tests: readonly Look[];
  robots: readonly RobotsRead[];
}

export interface ConfirmChange {
  id: string;
  subject: ChangeSubject;
  ua: string | null;
  where: string;
}

/** Whether a change waits for a second read before it is sent (increment 1: crawler access). */
export const needsConfirming = (c: { subject: ChangeSubject }): boolean =>
  c.subject === 'crawler_access';

/**
 * The look's robots.txt reading when every origin it read was read afresh and answered: rules, or a
 * 4xx other than 429 (no file). Null when any origin was cached, rate limited, a 5xx, unreachable, too
 * large or refused, or when there is no reading.
 */
export function usableRobots(reads: readonly RobotsRead[]): RobotsRead | null {
  if (reads.length === 0) return null;
  const ok = (r: RobotsRead) =>
    !r.from_cache &&
    (r.state === 'rules' || r.state === 'none') &&
    r.status !== 429 &&
    (r.status === null || r.status < 500);
  return reads.every(ok) ? reads[0]! : null;
}

const known = (t: Look) => verdictClass(t.verdict) !== 'unknown';
const sameSlot = (a: Look, b: Look) =>
  a.identity_role === b.identity_role && a.ua === b.ua && a.template_key === b.template_key;

/** What the second read says about one crawler-access change of the check. */
export function judge(change: ConfirmChange, check: CheckSide, second: SecondRead): Reading {
  const throughRobots = change.ua === null || change.where === 'robots.txt';
  const file = usableRobots(second.robots);
  if (throughRobots && file === null) return 'unread';
  if (change.ua === null) {
    // "robots.txt changed": the file itself, read again.
    if (file!.state === 'none') return check.robotsTxt === null ? 'agree' : 'disagree';
    if (file!.body === null || !file!.body_complete) return 'unread';
    return file!.body === check.robotsTxt ? 'agree' : 'disagree';
  }
  const before = check.tests.filter((t) => t.ua === change.ua && known(t));
  const now = second.tests.filter(
    (t) => t.ua === change.ua && known(t) && before.some((b) => sameSlot(b, t)),
  );
  if (now.length === 0) return 'unread';
  return movements(before, now).some((m) => 'to' in m) ? 'disagree' : 'agree';
}

export interface Confirmation {
  /** Changes a read disagreed with: not sent. */
  dropped: string[];
  /** Changes neither read could answer for: sent, marked seen once. */
  seenOnce: string[];
  /** When the read that confirmed the last agreeing change was taken; null when none agreed. */
  confirmedAt: string | null;
}

/**
 * The outcome of the first read (`first`, taken at `firstAt`) and, for the changes it left unread,
 * the second (`second`, at `secondAt`; null when none was needed).
 */
export function settle(
  first: Readonly<Record<string, Reading>>,
  firstAt: string,
  second: Readonly<Record<string, Reading>> | null,
  secondAt: string | null,
): Confirmation {
  const dropped: string[] = [];
  const seenOnce: string[] = [];
  let confirmedAt: string | null = null;
  for (const [id, r1] of Object.entries(first)) {
    if (r1 === 'agree') {
      confirmedAt ??= firstAt;
      continue;
    }
    if (r1 === 'disagree') {
      dropped.push(id);
      continue;
    }
    const r2 = second?.[id] ?? 'unread';
    if (r2 === 'agree') confirmedAt = secondAt;
    else if (r2 === 'disagree') dropped.push(id);
    else seenOnce.push(id);
  }
  return { dropped, seenOnce, confirmedAt };
}
