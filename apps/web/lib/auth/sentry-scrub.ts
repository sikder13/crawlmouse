/**
 * What Sentry must never receive from the sign-in path (SECURITY-DESIGN §9.2): the link's token, a
 * Keep's claim target (`post_login_next`, whose check id is a claim capability), the ledger's device
 * signal, and the session.
 *
 * Three layers, each tested in __tests__/v2/account-door-sentry.test.ts, the last two through the
 * SDK's own event pipeline:
 * - spans: the door's cookie names contain `auth`, which Sentry's span-header filter replaces with
 *   "[Filtered]";
 * - events: `sentryServerOptions` turns off the request-data integration's cookies, which removes
 *   both `request.cookies` and the raw `Cookie` header from every event, and its request bodies (a
 *   sign-in POST's body holds an email address; the Edge runtime sends request data only because
 *   this integration is named). The test pins the cookies; its plain-http harness captures no
 *   body even with every layer off, so it cannot pin the body setting;
 * - `scrubDoorSecrets`, run on every event and transaction: walks the event's own plain objects
 *   and arrays (never the SDK's `sdkProcessingMetadata`, which holds the live scope and client);
 *   drops `cookie`, `cookies`, `set-cookie`, `token_hash`, `authorization`, `proxy-authorization`,
 *   `post_login_next` and span cookie- and authorization-header keys at any depth; replaces an
 *   email address (S-02); and replaces a `token_hash` or `code` query value (URL-encoded or not), a
 *   `post_login_next=` value, a PostgREST `=eq.` filter value, the id after `/check/`,
 *   `/checks/`, `/audit/` or `/audits/` in a path, an emailed account link's token in its
 *   `/account/…/` path, a seat invitation's token in its `/invite/` path, a Slack webhook's secret
 *   in its `/services/…` path, an unsubscribe link's `t=` token, a share link's token in its `/s/`
 *   path, and a report recipient's token in its `/s/confirm/` or `/s/pause/` path, wherever a string
 *   holds one.
 *
 * The browser SDK runs `scrubDoorSecrets` too (`sentryBrowserOptions`, instrumentation-client.ts):
 * a check's pages are at `/audit/<id>/…`, so the browser's own URL, its navigation and fetch
 * breadcrumbs and the Referer of its calls hold the id. That part is tested in sentry-scrub.test.ts.
 * Sentry's replay integration is not installed in the browser, so no recording is sent that this
 * does not see (`grep -c replayIntegration apps/web/instrumentation-client.ts` is 0).
 */

/**
 * A `token_hash` or `code` parameter, after the start of a string, `?`, `&` or `;`, or their
 * URL-encoded forms; its value runs to the next delimiter, an encoded `&` included.
 */
const SECRET_QUERY =
  /((?:^|[?&;]|%3F|%26)(?:token_hash|code)(?:=|%3D))[^&#;\s"%]*(?:%(?!26)[0-9a-f]{2}[^&#;\s"%]*)*/gi;
/**
 * Keys whose whole value goes: cookies in any shape (the parsed map, the raw header, a span's
 * `http.request.header.cookie.<name>` attribute), the return target, and the token as a key.
 */
const DROPPED_KEY =
  /^(?:cookies?|set-cookie|token_hash|(?:proxy-)?authorization)$|^http\.(?:request|response)\.header\.(?:cookie|set_cookie|authorization)\b|post_login_next/i;
/**
 * An email address anywhere in a string (an error message, a URL, a log line; S-02), with its `@`
 * plain or URL-encoded. The domain must end in a letter label, so a package spec such as
 * `next@15.5.29` in a stack frame is left.
 */
const EMAIL =
  /[A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![A-Za-z0-9-])/g;
/** A `post_login_next=` pair inside a string (a cookie header, a log line): its value goes. */
const NEXT_IN_STRING = /(post_login_next=)[^;&\s"]*/gi;
/**
 * A PostgREST filter value in a request URL or query (`id=eq.<check id>`, an outgoing request's
 * breadcrumb): the ids the door looks up by are capabilities.
 */
const POSTGREST_FILTER = /(=(?:eq|neq|in|is)\.)[^&#\s"]*/gi;
/**
 * An id in a path, after `check`, `checks`, `audit` or `audits` as a whole segment
 * (`/api/checks/<id>/claim`, a `/check/<id>` page, a v2 check's or a v1 audit's page at
 * `/audit/<id>/…`, v1's `/api/audits/<id>/…`), with the slashes plain, URL-encoded, or encoded more
 * than once (`%252F`), in either case. A check id is the right to read, cancel and claim its check
 * (ARCH-2 §4.3; CC-22b D3), and a v1 audit id the right to read its audit.
 */
const SLASH = '(?:\\/|%(?:25)*2F)';
const CHECK_PATH = new RegExp(
  `(${SLASH}(?:checks?|audits?)${SLASH})[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`,
  'gi',
);
/**
 * An emailed account link's token in its path (`/account/delete/<token>`, and `restore`, `email`,
 * `email-undo`; CC-27b), with the slashes as CHECK_PATH reads them. The link's own GET is the one
 * request that carries the token in a URL before it moves into a cookie
 * (`lib/v2/account/link-cookie.ts`).
 */
const ACCOUNT_LINK_PATH = new RegExp(
  `(${SLASH}account${SLASH}(?:delete|restore|email|email-undo)${SLASH})[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])`,
  'gi',
);
/**
 * A seat invitation's token in its link's path (`/invite/<token>`; CC-31), with the slashes as
 * CHECK_PATH reads them. As with an account link, the link's own GET is the one request that carries
 * the token in a URL (`app/invite/[token]/route.ts`); the page it lands on is `/invite`, with none.
 */
const INVITE_LINK_PATH = new RegExp(
  `(${SLASH}invite${SLASH})[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])`,
  'gi',
);
/**
 * A Slack incoming-webhook URL's path (`/services/T…/B…/<secret>`, CC-28 D5): anyone holding it posts
 * into the member's Slack. alertFn POSTs to it with `fetch`, which the SDK records as a span and a
 * breadcrumb. Everything after `/services/` goes, in the characters the stored URL may hold
 * (`SLACK_WEBHOOK`, lib/v2/monitor/slack.ts), with the slashes as CHECK_PATH reads them.
 */
const SLACK_WEBHOOK_PATH = new RegExp(
  `(${SLASH}services${SLASH})[A-Za-z0-9_-]+(?:${SLASH}[A-Za-z0-9_-]+)*`,
  'gi',
);
/**
 * An unsubscribe link's token (`/unsubscribe?t=…`, `/api/unsubscribe?t=…`, CC-28 D7): it changes one
 * seat's mail without a sign-in, so it goes from a request's URL like a sign-in token.
 */
const UNSUBSCRIBE_TOKEN = new RegExp(
  `(${SLASH}unsubscribe(?:\\?|%3F)t(?:=|%3D))[^&#;\\s"%]*`,
  'gi',
);
/**
 * The same token where no path names it (an event's `query_string`): a `t=` value of a signed
 * token's shape, a base64url payload, a dot and a 43-character base64url HMAC
 * (`lib/v2/mail/unsubscribe-token.ts`).
 */
const SIGNED_TOKEN_QUERY =
  /((?:^|[?&;]|%3F|%26)t(?:=|%3D))[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g;
/**
 * A share link's token in its path (`/s/<token>`, 22 base64url characters; CC-31 D7), with the
 * slashes as CHECK_PATH reads them. The token opens a report for whoever holds it, and the link's own
 * GET is the one request whose URL carries it (`app/s/[token]/route.ts`); a proof page it leads to
 * is at `/s/view/<report id>`, which holds none.
 */
const SHARE_LINK_PATH = new RegExp(`(${SLASH}s${SLASH})[A-Za-z0-9_-]{22}(?![A-Za-z0-9_-])`, 'gi');
/**
 * A client report recipient's token in its link's path (`/s/confirm/<token>`, `/s/pause/<token>`;
 * CC-31 D8), with the slashes as CHECK_PATH reads them. Each link's own GET, and a mail client's
 * one-click POST to the pause link, are the requests whose URL carries the token
 * (`app/s/confirm/[token]/route.ts`, `app/s/pause/[token]/route.ts`); the pages they land on are
 * `/s/confirm` and `/s/pause`, with none.
 */
const REPORT_LINK_PATH = new RegExp(
  `(${SLASH}s${SLASH}(?:confirm|pause)${SLASH})[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])`,
  'gi',
);
/**
 * A staging site's deploy hook in its path (`/api/hooks/deploy/<site id>.<signature>`; Goal 1 row
 * 20), with the slashes as CHECK_PATH reads them. Whoever holds the address queues a check, so the
 * whole segment goes, the site id with the signature (`lib/v2/account/deploy-hook.ts`); the route's
 * own name, `/api/hooks/deploy/[hook]`, holds neither and is left.
 */
const DEPLOY_HOOK_PATH = new RegExp(`(${SLASH}hooks${SLASH}deploy${SLASH})[A-Za-z0-9._-]+`, 'gi');
/**
 * The SDK's own processing state, which holds the live scope and client: never part of what is
 * sent, and not ours to walk (a getter-only property on it throws when assigned).
 */
const SDK_STATE = 'sdkProcessingMetadata';

/** Only the event's own data: plain objects and arrays. A class instance is the SDK's, left alone. */
function isPlainRecord(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function scrub(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') {
    return value
      .replace(SECRET_QUERY, '$1[Filtered]')
      .replace(NEXT_IN_STRING, '$1[Filtered]')
      .replace(POSTGREST_FILTER, '$1[Filtered]')
      .replace(CHECK_PATH, '$1[Filtered]')
      .replace(ACCOUNT_LINK_PATH, '$1[Filtered]')
      .replace(INVITE_LINK_PATH, '$1[Filtered]')
      .replace(SLACK_WEBHOOK_PATH, '$1[Filtered]')
      .replace(UNSUBSCRIBE_TOKEN, '$1[Filtered]')
      .replace(SIGNED_TOKEN_QUERY, '$1[Filtered]')
      .replace(SHARE_LINK_PATH, '$1[Filtered]')
      .replace(REPORT_LINK_PATH, '$1[Filtered]')
      .replace(DEPLOY_HOOK_PATH, '$1[Filtered]')
      .replace(EMAIL, '[Filtered]');
  }
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (!Array.isArray(value) && !isPlainRecord(value)) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = scrub(value[i], seen);
    return value;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key === SDK_STATE) continue;
    if (DROPPED_KEY.test(key)) {
      delete record[key];
      continue;
    }
    record[key] = scrub(record[key], seen);
  }
  return value;
}

/** For `beforeSend` and `beforeSendTransaction`: the same event, with the door's secrets removed. */
export function scrubDoorSecrets<T>(event: T): T {
  return scrub(event, new WeakSet()) as T;
}

/**
 * The server SDK's options that keep those secrets out, for `Sentry.init` in sentry.server.config.ts
 * and for the test that drives the SDK with them. `requestDataIntegration` is passed in so this
 * module does not load the SDK.
 */
export function sentryServerOptions<I>(
  requestDataIntegration: (options: { include: { cookies: false; data: false } }) => I,
) {
  return {
    integrations: [requestDataIntegration({ include: { cookies: false, data: false } })],
    // Every outbound call but PostHog's: the `/ingest` proxy sends it a fixed list of headers.
    tracePropagationTargets: [/^(?!https:\/\/us(?:-assets)?\.i\.posthog\.com(?:[/:?#]|$))/],
    beforeSend: <E>(event: E) => scrubDoorSecrets(event),
    beforeSendTransaction: <E>(event: E) => scrubDoorSecrets(event),
  };
}

/**
 * The browser SDK's options that run the same scrubber on what the browser sends, for `Sentry.init`
 * in instrumentation-client.ts.
 */
export function sentryBrowserOptions() {
  return {
    beforeSend: <E>(event: E) => scrubDoorSecrets(event),
    beforeSendTransaction: <E>(event: E) => scrubDoorSecrets(event),
  };
}
