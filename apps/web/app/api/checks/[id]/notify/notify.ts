/**
 * `POST /api/checks/[id]/notify {email}` (CC-22b D9): stores where to send a check's result and
 * emits `check.notify_requested`. Nothing is sent to the address here (CC-28 sends).
 *
 * The address is stored in `checks.notify_email`. It is not in the response, the event or a log
 * line of this file, and the per-address limit's bucket is keyed by a hash of it
 * (../_lib/limit-keys.ts).
 *
 * The day-2 follow-up (issue #529). A form that told the reader of it sends `follow_up: true`; the
 * address then waits for the follow-up as well, on an audit no account keeps. A body without the field,
 * as a page opened before this shipped sends, stores the address for the result alone.
 */
import { z } from 'zod';
import type { CheckNotifyRequested } from '../../../../../../../inngest/check-events';
import type { FollowUpStore } from '../../../../../lib/v2/mail/follow-up-store';
import { isExpired, readableCheck, type Viewer } from '../../../../../lib/v2/pipeline/public';
import type { StreamStore } from '../../../../../lib/v2/pipeline/stream-store';
import type { CheckReader } from '../../../../../lib/v2/pipeline/types';
import type { CheckRouteLimits } from '../_lib/limit-keys';

const BodySchema = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  follow_up: z.unknown().optional(),
});

/** One `check.notify_requested` per check within Inngest's 24-hour deduplication of event ids. */
export const notifyEventId = (checkId: string): string => `check-notify:${checkId}`;

export interface NotifyEvent {
  id: string;
  name: 'check.notify_requested';
  data: CheckNotifyRequested;
}

/** One `follow_up.requested` per check within the same 24 hours. */
export const followUpEventId = (checkId: string): string => `follow-up:${checkId}`;

export interface FollowUpEvent {
  id: string;
  name: 'follow_up.requested';
  data: { checkId: string };
}

export interface NotifyDeps {
  read: CheckReader;
  isMember(siteId: string, userId: string): Promise<boolean>;
  store: Pick<StreamStore, 'setNotifyEmail'>;
  limits: Pick<CheckRouteLimits, 'notifyIp' | 'notifyAddress'>;
  followUps: Pick<FollowUpStore, 'enroll'>;
  send(event: NotifyEvent | FollowUpEvent): Promise<unknown>;
  clientIp(req: Request): string;
  now(): number;
}

const answer = (status: number, body: Record<string, unknown>): Response =>
  Response.json(body, { status });

/** `body` is the request's JSON as the route read it; null when it was not JSON. */
export async function notify(
  req: Request,
  body: unknown,
  checkId: string,
  viewer: Viewer,
  deps: NotifyDeps,
): Promise<Response> {
  const access = await readableCheck(deps, checkId, viewer);
  if (access === null || isExpired(access, deps.now())) return answer(404, { code: 'not_found' });

  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return answer(400, { code: 'invalid_email' });
  const { email } = parsed.data;

  if (!(await deps.limits.notifyIp(deps.clientIp(req)))) {
    return answer(429, { code: 'rate_limited' });
  }
  if (!(await deps.limits.notifyAddress(email))) return answer(429, { code: 'rate_limited' });

  if (!(await deps.store.setNotifyEmail(checkId, email))) {
    return answer(409, { code: 'check_ended' });
  }
  await deps.send({
    id: notifyEventId(checkId),
    name: 'check.notify_requested',
    data: { checkId, siteId: access.siteId },
  });
  if (parsed.data.follow_up === true && access.accountId === null) {
    // The result's email is stored and asked for by now: a follow-up that cannot be is logged, and the
    // reader's request is still answered as done.
    try {
      await deps.followUps.enroll(access.checkId, email);
      await deps.send({
        id: followUpEventId(access.checkId),
        name: 'follow_up.requested',
        data: { checkId: access.checkId },
      });
    } catch {
      console.warn(JSON.stringify({ event: 'follow_up.not_enrolled' }));
    }
  }
  return answer(200, { ok: true });
}
