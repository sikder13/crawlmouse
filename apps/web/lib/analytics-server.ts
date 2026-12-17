/**
 * The server's sender of product events to PostHog (`check_started`, `check_finished` and the
 * other funnel events): the check routes send through `captureServerEvent`. The security refusal
 * event has a sender of its own (lib/security/refusal-event.ts), which posts to the same endpoint.
 *
 * What it sends: the event name, the caller's distinct id and properties, with
 * `$process_person_profile: false` (no person profile) and `$geoip_disable: true` (PostHog would
 * otherwise locate the event by the address the request came from, which is this server's). It is
 * given the request's `Cookie` header only, to read the visitor's consent, and puts nothing of the
 * request in the event. Callers pass no email and no host in `properties`.
 *
 * When it sends: if `serverCaptureAllowed` says the visitor's consent allows it and there is a
 * project key. A send that fails, or that PostHog has not answered in CAPTURE_TIMEOUT_MS, is logged
 * by event name, without the payload, and dropped: `captureServerEvent` resolves either way. The
 * check routes run it after their response (`after`, app/api/checks/route.ts and
 * app/api/checks/[id]/_lib/deps.ts), so the wait is not the visitor's.
 *
 * Bots (F-050). An event whose caller passes the request's `User-Agent` is dropped when PostHog's own
 * browser rule (`isBlockedUA`) names it a bot, so the server does not count a visit the browser's
 * SDK would have dropped. The list is PostHog's, so a script with a plain agent (`curl`) is not on it.
 *
 * Internal accounts (CC-33 D1). An event about an account marked internal carries `internal: true`.
 * Whether it is about one is read from its distinct id and its `accountId`, when the caller passes
 * one (`isInternalEvent`, lib/v2/ops/internal-marker.ts), only for an event consent lets through.
 * The property is this module's: a caller's own `internal` is dropped.
 *
 * The account axis (CC-41 D1). An event whose caller passes `accountId` carries it as `account_id`;
 * that property is this module's too, so a caller's own `account_id` is dropped.
 *
 * Global properties (A-1). Every event carries `app_env` and `$host` (`serverGlobalProperties`), so
 * the project's host-based test filter applies to server events as it does to the browser's. Both are
 * this module's: a caller's own are dropped. A caller's camelCase property is also sent under its
 * snake_case name, and `auditId` is not sent as it is (`renamedProperties`, analytics-events.ts).
 */
import { isBlockedUA } from 'posthog-js/lib/src/utils/blocked-uas';
import { renamedProperties, type FunnelEvent } from './analytics-events';
import { serverCaptureAllowed } from './consent';
import { isInternalEvent, type InternalLookup } from './v2/ops/internal-marker';

export interface ServerEvent {
  event: FunnelEvent;
  /** Who or what the event is about: an account, a check reference. Not an email. */
  distinctId: string;
  /** The account the event is about, when its distinct id does not name it. */
  accountId?: string | null;
  properties?: Readonly<Record<string, unknown>>;
  /**
   * The request's `User-Agent`, for a caller that holds one. It is read for the bot rule and is not
   * put in the event. A caller with no request (a step, a cron, a webhook) passes none.
   */
  userAgent?: string | null;
}

/** What is posted to PostHog's capture endpoint, less the project key. */
export interface CaptureBody {
  event: FunnelEvent;
  distinct_id: string;
  properties: Record<string, unknown>;
  /** The event's own id, for a sender that sends one event more than once (lib/billing/effect-sinks.ts). */
  uuid?: string;
  /** When the event happened, as ISO, where that is not when it is sent. */
  timestamp?: string;
}

export type SendCapture = (body: CaptureBody) => Promise<void>;

const POSTHOG_CAPTURE_URL = 'https://us.i.posthog.com/i/v0/e/';

/**
 * Where a capture is posted: PostHog's endpoint, or `POSTHOG_CAPTURE_URL` when that server-only
 * variable is set and this is not a Vercel production deployment (the launch walk's capture stub,
 * tests/e2e/harness/posthog.ts). In production the variable is ignored, so production sends to
 * PostHog only.
 */
function captureUrl(): string {
  const override = process.env.POSTHOG_CAPTURE_URL;
  if (!override || process.env.VERCEL_ENV === 'production') return POSTHOG_CAPTURE_URL;
  return override;
}

/** How long a capture waits for PostHog before the request is aborted. */
export const CAPTURE_TIMEOUT_MS = 2000;

/**
 * Posts to PostHog's capture endpoint with the project key; sends nothing without one. The request
 * is aborted, and so rejects, when PostHog has not answered in CAPTURE_TIMEOUT_MS.
 */
export const posthogSend: SendCapture = async (body) => {
  const apiKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!apiKey) return;
  const res = await fetch(captureUrl(), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ api_key: apiKey, ...body }),
    signal: AbortSignal.timeout(CAPTURE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`capture answered ${res.status}`);
};

/** Properties only this module sets. */
const OWNED_PROPERTIES: ReadonlySet<string> = new Set([
  'internal',
  'account_id',
  'app_env',
  '$host',
]);

export type ServerAppEnv = 'production' | 'preview' | 'development';

/** The fixed `$host` of every server event outside production. */
export const PREVIEW_HOST_LABEL = 'preview.crawlmouse';

/**
 * The properties every server event carries (A-1): `app_env` from `VERCEL_ENV` (`production`,
 * `preview`, else `development`), and `$host`: `crawlmouse.com` in production, PREVIEW_HOST_LABEL
 * otherwise.
 */
export function serverGlobalProperties(vercelEnv: string | undefined = process.env.VERCEL_ENV): {
  app_env: ServerAppEnv;
  $host: string;
} {
  const app_env: ServerAppEnv =
    vercelEnv === 'production' ? 'production' : vercelEnv === 'preview' ? 'preview' : 'development';
  return { app_env, $host: app_env === 'production' ? 'crawlmouse.com' : PREVIEW_HOST_LABEL };
}

/** What a browser's PostHog distinct id may be, here: at most 200 of these characters. */
const BROWSER_DISTINCT_ID = /^[A-Za-z0-9._:@-]{1,200}$/;

/**
 * The visitor's browser PostHog distinct id, from the `ph_<project key>_posthog` cookie in this
 * `Cookie` header (URL-encoded JSON, key `distinct_id`), or null. Null as well when consent stops a
 * server capture for this header, when there is no project key, and when the value is not 1-200
 * characters of `[A-Za-z0-9._:@-]`.
 */
export function browserDistinctId(cookieHeader: string | null): string | null {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key || !cookieHeader || !serverCaptureAllowed(cookieHeader)) return null;
  const name = `ph_${key}_posthog=`;
  const pair = cookieHeader
    .split(';')
    .map((p) => p.trim())
    .find((p) => p.startsWith(name));
  if (pair === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeURIComponent(pair.slice(name.length)));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const id: unknown = (parsed as Record<string, unknown>).distinct_id;
  return typeof id === 'string' && BROWSER_DISTINCT_ID.test(id) ? id : null;
}

/**
 * Who an event is about, for its distinct id (CC-41 D1): the human who acted (`userId`, their
 * `users.id`) in `accountId`; or, with no `userId`, the account itself (a system event: a step, a
 * cron or a webhook acting for the account). `visitor` marks an event about someone who may not be
 * signed in (a link holder): with no `userId`, their browser's PostHog id is used when the request's
 * consented cookie carries one.
 */
export interface EventKey {
  accountId: string;
  userId?: string | null;
  visitor?: boolean;
}

/** `userId`; else, for a `visitor`, the browser's PostHog id; else `account:<accountId>`. */
export function distinctIdFor(cookieHeader: string | null, key: EventKey): string {
  const fallback = `account:${key.accountId}`;
  if (key.visitor) return visitorDistinctId(cookieHeader, key.userId ?? null, fallback);
  return key.userId ?? fallback;
}

/**
 * The distinct id of an event about a visitor who may be anonymous: the signed-in user's id, else the
 * browser's PostHog id from its consented cookie (`browserDistinctId`), else `fallback`.
 */
export function visitorDistinctId(
  cookieHeader: string | null,
  userId: string | null,
  fallback: string,
): string {
  return userId ?? browserDistinctId(cookieHeader) ?? fallback;
}

export async function captureServerEvent(
  cookieHeader: string | null,
  { event, distinctId, accountId, properties = {}, userAgent }: ServerEvent,
  send: SendCapture = posthogSend,
  lookup?: InternalLookup,
): Promise<void> {
  if (!serverCaptureAllowed(cookieHeader)) return;
  if (isBlockedUA(userAgent ?? undefined)) return;
  const own = renamedProperties(
    Object.fromEntries(Object.entries(properties).filter(([k]) => !OWNED_PROPERTIES.has(k))),
  );
  const internal = await isInternalEvent(distinctId, accountId, lookup);
  try {
    await send({
      event,
      distinct_id: distinctId,
      properties: {
        ...own,
        ...(typeof accountId === 'string' ? { account_id: accountId } : {}),
        ...(internal ? { internal: true } : {}),
        ...serverGlobalProperties(),
        $process_person_profile: false,
        $geoip_disable: true,
      },
    });
  } catch {
    console.error(`analytics: server capture of ${event} failed`);
  }
}
