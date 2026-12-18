/**
 * The page addresses a browser event carries, rewritten before PostHog receives them (A-1).
 *
 * A path segment that could name something (a check id, a site's uuid, a long number or hex string,
 * a host, anything that is not a lowercase slug) is written `~`, by the same rule as the first-touch
 * landing path (`landingShape`, lib/analytics/first-touch.ts). The query keeps `utm_*` and `ref` and
 * drops every other parameter. The fragment is dropped. An absolute address keeps its origin.
 *
 * Applied in the browser's `before_send` hook (lib/analytics.ts) to URL_PROPERTIES of an event's
 * properties, `$set` and `$set_once`.
 */
import { landingShape } from './first-touch';

/** The value written for an address that cannot be read. */
export const UNREADABLE_URL = '~';

/** The event properties that hold a page address or path. */
export const URL_PROPERTIES = [
  '$current_url',
  '$pathname',
  '$referrer',
  '$initial_current_url',
  '$initial_referrer',
  '$initial_pathname',
  '$prev_pageview_pathname',
] as const;

/** PostHog's own value for "no referrer": not an address, kept as it is. */
const DIRECT = '$direct';

const keptParam = (key: string) => key.startsWith('utm_') || key === 'ref';

function keptQuery(params: URLSearchParams): string {
  const kept = new URLSearchParams();
  for (const [k, v] of params) if (keptParam(k)) kept.append(k, v);
  const s = kept.toString();
  return s ? `?${s}` : '';
}

/**
 * `raw` with each naming path segment written `~` and its query cut to `utm_*` and `ref`. A path
 * (`/audit/…`) stays a path; an http(s) address keeps its origin. Anything else (not a string, not an
 * address, another scheme) is UNREADABLE_URL.
 */
export function sanitiseUrl(raw: unknown): string {
  if (typeof raw !== 'string') return UNREADABLE_URL;
  if (raw === DIRECT || raw === '') return raw;
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    let u: URL;
    try {
      u = new URL(raw, 'http://path.invalid');
    } catch {
      return UNREADABLE_URL;
    }
    return `${hideShareSegment(landingShape(u.pathname))}${keptQuery(u.searchParams)}`;
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return UNREADABLE_URL;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return UNREADABLE_URL;
  return `${u.origin}${hideShareSegment(landingShape(u.pathname))}${keptQuery(u.searchParams)}`;
}

/**
 * A copy of `props` with each URL_PROPERTIES key it holds sanitised; other keys, and a null or
 * undefined address (which names nothing), as they are.
 */
export function sanitiseUrlProperties<T extends Record<string, unknown>>(props: T): T {
  const out: Record<string, unknown> = { ...props };
  for (const key of URL_PROPERTIES) {
    if (Object.hasOwn(out, key) && out[key] != null) out[key] = sanitiseUrl(out[key]);
  }
  return out as T;
}

/**
 * S-13: a share link's own segment (`/r/<slug>`, `/v2-report/<slug>`, `/s/<token>`, and the shared
 * proof page `/s/view/<report id>`) is always written `~`, even when the slug is a lowercase word
 * the general rule would keep.
 */
export function hideShareSegment(path: string): string {
  const parts = path.split('/');
  if (parts[1] === 'r' || parts[1] === 'v2-report') {
    if (parts.length > 2 && parts[2] !== '') parts[2] = '~';
  } else if (parts[1] === 's') {
    if (parts[2] === 'view' && parts.length > 3 && parts[3] !== '') parts[3] = '~';
    else if (
      parts.length > 2 &&
      parts[2] !== '' &&
      !['confirm', 'decline', 'pause', 'view'].includes(parts[2]!)
    )
      parts[2] = '~';
    else if (parts.length > 3 && parts[3] !== '') parts[3] = '~';
  }
  return parts.join('/');
}
