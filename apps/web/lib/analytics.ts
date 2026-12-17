'use client';
import posthog from 'posthog-js';
import type { CaptureResult } from 'posthog-js';
import { renamedProperties, type FunnelEvent } from './analytics-events';
import { shouldSendEvent } from './analytics-sampling';
import { sanitiseUrlProperties } from './analytics/url-sanitiser';

/**
 * PostHog `before_send` hook — drops sampled high-volume events (cost control #6) before they
 * leave the browser. Typed to PostHog's own `CaptureResult | null` so it satisfies the SDK's
 * `before_send` signature when assigned in `instrumentation-client.ts`.
 */
export function beforeSendSampler(cr: CaptureResult | null): CaptureResult | null {
  if (!cr) return cr;
  return shouldSendEvent(cr.event, Math.random()) ? cr : null;
}

/**
 * PostHog `before_send` hook (A-1) — the page addresses an event carries, in its properties,
 * `$set` and `$set_once`, rewritten by `sanitiseUrlProperties` (lib/analytics/url-sanitiser.ts), so
 * an id in a path, a token in a query or a fragment does not reach PostHog.
 */
export function beforeSendSanitiser(cr: CaptureResult | null): CaptureResult | null {
  if (!cr) return cr;
  const out: CaptureResult = { ...cr };
  if (cr.properties) out.properties = sanitiseUrlProperties(cr.properties);
  if (cr.$set) out.$set = sanitiseUrlProperties(cr.$set);
  if (cr.$set_once) out.$set_once = sanitiseUrlProperties(cr.$set_once);
  return out;
}

/** The browser's `before_send`: the sampler, then the address sanitiser. */
export function beforeSend(cr: CaptureResult | null): CaptureResult | null {
  return beforeSendSanitiser(beforeSendSampler(cr));
}

/** The hosts whose events are `app_env: production`; every other host is `preview`. */
export const PRODUCTION_HOSTS: readonly string[] = ['crawlmouse.com', 'www.crawlmouse.com'];

/** The cookie that marks the owner's own browser as internal (A-3 writes it; this only reads it). */
export const INTERNAL_COOKIE = 'cm_internal';

export interface ClientGlobals {
  app_env: 'production' | 'preview';
  app_version?: string;
  internal?: true;
}

/**
 * The properties every browser event carries (A-1): `app_env` from the page's host; `app_version`,
 * the short git sha, when the build has one; `internal: true` when the browser holds
 * `cm_internal=1`, and no `internal` otherwise.
 */
export function clientGlobalProperties(
  hostname: string,
  cookies: string,
  commitSha: string | undefined,
): ClientGlobals {
  const out: ClientGlobals = {
    app_env: PRODUCTION_HOSTS.includes(hostname.toLowerCase()) ? 'production' : 'preview',
  };
  const sha = commitSha?.trim();
  if (sha && /^[0-9a-f]{7,40}$/i.test(sha)) out.app_version = sha.slice(0, 7).toLowerCase();
  const internal = cookies
    .split(';')
    .map((p) => p.trim())
    .includes(`${INTERNAL_COOKIE}=1`);
  if (internal) out.internal = true;
  return out;
}

interface SuperPropertyClient {
  register?: unknown;
  unregister?: unknown;
}

/**
 * Registers `globals` as super properties, and unregisters the ones `globals` leaves out, so a
 * value an earlier page registered (an `internal` cookie since removed) is not carried on.
 *
 * It does not throw. A client without `register` or `unregister` skips that call, and an error from
 * either call is caught, so the caller's next step (the first-touch cookie, the consent flow) still
 * runs. Returns whether `register` ran without an error.
 */
export function registerGlobalProperties(ph: SuperPropertyClient, globals: ClientGlobals): boolean {
  try {
    if (typeof ph.unregister === 'function') {
      if (!('app_version' in globals)) ph.unregister.call(ph, 'app_version');
      if (!('internal' in globals)) ph.unregister.call(ph, 'internal');
    }
    if (typeof ph.register !== 'function') return false;
    ph.register.call(ph, { ...globals });
    return true;
  } catch {
    return false;
  }
}

/**
 * A-1 — events renamed to snake_case. For one release track() sends both names, once each per call
 * (A-12 removes the old name).
 */
export const RENAMED_EVENTS: Partial<Record<FunnelEvent, FunnelEvent>> = {
  'email-captured': 'email_captured',
};

export interface TrackOptions {
  /**
   * A-2: send the event now, as a beacon, instead of holding it in posthog-js's batch queue. For an
   * action the page leaves right after (a sign-in link sent, a link followed): a queued event then
   * depends on the unload flush alone, which is how `keep_clicked` went missing.
   */
  instant?: boolean;
}

/** posthog-js's capture options for an instant event. */
export const INSTANT_CAPTURE = { send_instantly: true, transport: 'sendBeacon' } as const;

function send(event: string, props?: Record<string, unknown>, options?: TrackOptions) {
  const own = props === undefined ? undefined : renamedProperties(props);
  const capture = (name: string, p: Record<string, unknown> | undefined) =>
    options?.instant ? posthog.capture(name, p, { ...INSTANT_CAPTURE }) : posthog.capture(name, p);
  capture(event, own);
  const renamed = RENAMED_EVENTS[event as FunnelEvent];
  if (renamed) capture(renamed, own === undefined ? undefined : { ...own });
}

/**
 * Typed funnel tracker — names constrained to the funnel events. A camelCase property is also sent
 * under its snake_case name, and `auditId` is not sent as it is (`renamedProperties`).
 */
export function track(event: FunnelEvent, props?: Record<string, unknown>, options?: TrackOptions) {
  if (typeof window === 'undefined') return;
  send(event, props, options);
}

/**
 * Whether this browser has been identified as a person before (a sign-in on an earlier visit):
 * `login_link_requested`'s `is_returning`. False while PostHog is not running.
 */
export function browserIsIdentified(): boolean {
  try {
    return posthog.get_property?.('$user_state') === 'identified';
  } catch {
    return false;
  }
}

/** Escape hatch for non-funnel custom events (rare). Its properties are renamed as track()'s. */
export function trackRaw(event: string, props?: Record<string, unknown>) {
  if (typeof window === 'undefined') return;
  send(event, props);
}
