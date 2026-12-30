/**
 * A page that failed while the server rendered it (S-653). The visitor gets the error page with HTTP
 * 200, so status-code monitoring does not see it; its Sentry event is the only signal. This gives
 * that event what finds it: the tag `signal: server-render-failed`, the page's route pattern, and
 * the error's digest, which is what the error page shows as its reference (lib/sentry-lazy.ts).
 *
 * One failure is one server event, from whichever of the SDK's two captures sees it first (it drops
 * a second capture of the same error object):
 * - its wrapper around a page, a layout or their metadata, before Next has given the error a digest;
 * - `onRequestError` (instrumentation.ts), for a component further down, after Next has.
 * In the first case the digest is set here, to the event's own id: Next keeps a digest an error
 * already has and sends it to the browser (next/dist/server/app-render/create-error-handler.js).
 *
 * Runs before `beforeSend`, so the scrubber (lib/auth/sentry-scrub.ts) reads what this leaves.
 */
import { digestOf } from './error-digest';

/** The fields of Sentry's event and hint that are read here. */
interface RenderEvent {
  event_id?: string;
  transaction?: string;
  tags?: Record<string, unknown>;
  contexts?: Record<string, Record<string, unknown> | undefined>;
  request?: { url?: string; query_string?: unknown; headers?: Record<string, string> };
}
interface RenderHint {
  originalException?: unknown;
  mechanism?: { type?: string };
}

/** The SDK's captures around a page, a layout, and `generateMetadata` and its like. */
const WRAPPED: ReadonlySet<string | undefined> = new Set([
  'auto.function.nextjs.server_component',
  'auto.function.nextjs.generation_function',
]);
const REQUEST_ERROR = 'auto.function.nextjs.on_request_error';

/** The route in the wrapper's transaction name: `Page Server Component (/sites/[id])`. */
const WRAPPED_ROUTE = /\((\/.*)\)$/;
/** A route group, `/(account)`: a folder, not part of the address. */
const ROUTE_GROUP = /\/\([^/)]+\)/g;

const withoutQuery = (url: string): string => url.replace(/[?#].*$/s, '');

/** The error's digest; the event's id, set on the error, when it has none yet. */
function digestFor(error: unknown, eventId: string | undefined): string | null {
  const given = digestOf(error);
  if (given !== null || !eventId || !(error instanceof Error)) return given;
  // False for a frozen error, whose digest cannot be known here.
  return Reflect.set(error, 'digest', eventId) ? eventId : null;
}

/** For the server SDK's event processors: a failed render's event, tagged; any other, unchanged. */
export function tagServerRenderError<E>(event: E, hint: RenderHint): E {
  const e = event as RenderEvent;
  const next = e.contexts?.nextjs;
  const wrapped = WRAPPED.has(hint.mechanism?.type);
  if (!wrapped && !(hint.mechanism?.type === REQUEST_ERROR && next?.route_type === 'render'))
    return event;

  const path = wrapped ? WRAPPED_ROUTE.exec(e.transaction ?? '')?.[1] : next?.router_path;
  const route = typeof path === 'string' ? path.replace(ROUTE_GROUP, '') || '/' : null;
  const digest = digestFor(hint.originalException, e.event_id);
  e.tags = {
    ...e.tags,
    signal: 'server-render-failed',
    ...(route === null ? {} : { route }),
    ...(digest === null ? {} : { digest }),
  };

  // The route says which page it was, so no query value is sent with it.
  if (typeof next?.request_path === 'string') next.request_path = withoutQuery(next.request_path);
  if (e.request) {
    delete e.request.query_string;
    if (e.request.url) e.request.url = withoutQuery(e.request.url);
    for (const [name, value] of Object.entries(e.request.headers ?? {}))
      if (/^(?:referer|next-url)$/i.test(name)) e.request.headers![name] = withoutQuery(value);
  }
  return event;
}
