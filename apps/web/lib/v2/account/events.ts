/**
 * The product events CC-26b's routes send from the server (D11). Names and properties are ARCH-2
 * §8's (`check_started` in the one shape the product uses, `{trigger, check_ref}`), and each name is
 * in `FUNNEL_EVENTS` (`SERVER_EVENTS` is checked against it by the compiler).
 *
 * What is sent: the distinct id is the acting person's `users.id`, or `account:<id>` for an event
 * no person caused (CC-41 D1, `distinctIdFor`), with the account as `account_id`; no email, host, IP or
 * header value is put in properties; a check is named by its `check_ref`, never its id. They go through the product's one
 * server sender, `captureServerEvent` (lib/analytics-server.ts), which reads the visitor's consent
 * from the request's cookie header (`serverCaptureAllowed`) and drops a send that fails.
 */
import type { FunnelEvent } from '../../analytics-events';
import {
  captureServerEvent,
  distinctIdFor,
  type EventKey,
  type SendCapture,
} from '../../analytics-server';
import { checkRef } from '../pipeline/public';

/** The names, each required to be in `FUNNEL_EVENTS` by `satisfies`. */
export const SERVER_EVENTS = [
  'site_added',
  'check_started',
  'fix_marked_done',
  'fix_closed',
  'trial_started',
  'ticket_sent',
  'retest_requested',
  'fix_verified',
] as const satisfies readonly FunnelEvent[];

export type ServerEventName = (typeof SERVER_EVENTS)[number];

export interface ServerEvents extends Record<ServerEventName, object> {
  site_added: { n: number };
  check_started: { trigger: 'manual' | 'fix_recheck' | 'first_audit'; check_ref: string };
  fix_marked_done: { type: string };
  fix_closed: { type: string; checksToClose: number };
  trial_started: { kind: 'pro'; variant: 'no_card' };
  /** S-10: a developer ticket sent by email. No ticket text, address or URL. */
  ticket_sent: { finding_type: string; plan: 'free' | 'pro' | 'agency'; tickets_used: number };
  /** S-14: a URL-level retest started. */
  retest_requested: { finding_type: string; scheduled: boolean; plan: 'free' | 'pro' | 'agency' };
  /** S-14: a fix re-check confirmed the fix. */
  fix_verified: { finding_type: string; hours_to_fix: number; plan: 'free' | 'pro' | 'agency' };
}

/**
 * A sender for a step with no request, keyed by event, account and properties: a step's event is the
 * account's (no person acted), sent as `account:<id>` with `account_id`.
 */
export type Sender = (
  event: ServerEventName,
  accountId: string,
  properties: Readonly<Record<string, unknown>>,
) => Promise<void>;

export interface Capture {
  <E extends ServerEventName>(event: E, key: EventKey, properties: ServerEvents[E]): Promise<void>;
}

/** The capture for one request: the product's sender, given the request's cookie header. */
export function captureFor(req: Request, send?: SendCapture): Capture {
  const cookie = req.headers.get('cookie');
  const userAgent = req.headers.get('user-agent');
  return (event, key, properties) =>
    captureServerEvent(
      cookie,
      {
        event,
        distinctId: distinctIdFor(cookie, key),
        accountId: key.accountId,
        properties,
        userAgent,
      },
      send,
    );
}

/**
 * The sender for a step with no request (the persist step's `fix_closed`): there is no cookie header,
 * so `serverCaptureAllowed` reads none (a known gap, docs/specs/v2/26b-dashboard-wiring.md).
 */
export const sendWithoutRequest: Sender = (event, accountId, properties) =>
  captureServerEvent(null, { event, distinctId: `account:${accountId}`, accountId, properties });

/** `check_started`'s properties for a check: its trigger and its reference, not its id. */
export const checkStarted = (
  trigger: ServerEvents['check_started']['trigger'],
  checkId: string,
): ServerEvents['check_started'] => ({ trigger, check_ref: checkRef(checkId) });
