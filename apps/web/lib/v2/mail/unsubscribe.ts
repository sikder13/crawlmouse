/**
 * Unsubscribe (D7, owner ruling Q11): what `/unsubscribe` shows and what `POST /api/unsubscribe`
 * does. The token (unsubscribe-token.ts) names one seat and one kind; nothing else is a credential, so
 * neither needs a sign-in. The page only reads the token: a GET changes nothing, since a mail
 * scanner or a link preview opens links. The change is the POST, by the page's form (the token as
 * the field `t`) or by a mail client's RFC 8058 one-click (the token in the URL, the body
 * `List-Unsubscribe=One-Click`), and it is `unsubscribe_seat`: `alerts` takes email out of the seat's
 * alert channels, `summary` turns its weekly summary off.
 *
 * The day-2 follow-up's link (issue #529) names an address by its hash, not a seat: its change is a
 * suppression of the address (`record_email_suppression`), which stops the mail that is not account mail.
 */
import {
  linkSecret,
  verifyUnsubscribe,
  type UnsubscribeTarget,
  type Verified,
} from './unsubscribe-token';
import type { UnsubscribeKind } from './types';

type Env = Readonly<Record<string, string | undefined>>;

/** The most bytes of body the POST reads: a one-click body or the form's one field is far less. */
export const BODY_MAX = 2048;

export const UNSUBSCRIBE_COPY = {
  title: 'Unsubscribe',
  ask: {
    alerts: 'Stop alert emails to this address?',
    summary: 'Stop the Monday summary and the weekly incident digest to this address?',
    address: 'Stop audit email to this address?',
  },
  button: 'Unsubscribe',
  /** D2's note under the button: what the press stops and what still comes. Account mail and the
   * trial reminder carry no unsubscribe link (templates/account-links.ts, trial-reminder.ts). */
  scope: {
    alerts:
      'This stops alert emails only. The Monday summary and the weekly incident digest have their own link. Sign-in links, emails about your account and billing notices still come: they have no unsubscribe link.',
    summary:
      'This stops both the Monday summary and the weekly incident digest. Alert emails have their own link. Sign-in links, emails about your account and billing notices still come: they have no unsubscribe link.',
    address:
      'This stops audit results, follow-ups, fixes, alerts, summaries and client reports to this address, including a result you ask for later. Sign-in links, emails about your account and billing notices still come: they have no unsubscribe link.',
  },
  done: {
    alerts: 'Done. Alerts are no longer emailed to this address.',
    summary:
      'Done. The Monday summary and the weekly incident digest are no longer emailed to this address.',
    address: 'Done. Audit email is no longer sent to this address.',
  },
  refused: {
    expired: 'This unsubscribe link has expired. Sign in and change your email settings instead.',
    invalid:
      'This unsubscribe link is not one we can read. Sign in and change your email settings instead.',
    unconfigured: 'Unsubscribing is not available right now. Please try again later.',
  },
} as const;

type Refusal = keyof typeof UNSUBSCRIBE_COPY.refused;

export type UnsubscribePageView =
  | { state: 'ask'; kind: UnsubscribeTarget['kind']; text: string; token: string }
  | { state: 'done'; text: string }
  | { state: 'refused'; text: string };

const refusalOf = (v: Extract<Verified, { ok: false }>): Refusal =>
  v.reason === 'expired' ? 'expired' : 'invalid';

/**
 * The cookie the POST sets for the page it sends the form back to, naming the seat and the kind it
 * turned off (`<kind>.<seat id>`). The POST sends the form back to the same link, `?t=<token>`, and
 * the page says "Done" only when the link's token verifies and names that same seat and kind: a
 * crafted `/unsubscribe` link cannot show a false "Done" (security review r1, N5), no page of another
 * site can set a cookie for crawlmouse.com, and within the cookie's two minutes another link (the other
 * kind, another seat) still asks (correctness review r2). Short-lived, HttpOnly, sent to
 * `/unsubscribe` only. A refusal stays a query (`?error=`): a crafted one says a link cannot be used,
 * which asks the reader to sign in rather than claiming a change.
 */
export const UNSUBSCRIBE_DONE_COOKIE = 'cm_unsubscribed';

/** The done cookie's value for one seat and one kind, or for one address by its hash. */
export const doneValue = (t: UnsubscribeTarget): string =>
  `${t.kind}.${t.kind === 'address' ? t.addressHash : t.seatId}`;

/** What the page shows, from its query and the done cookie. Reads the token; changes nothing. */
export function unsubscribePageView(
  query: { t?: string; error?: string },
  doneCookie: string | undefined,
  env: Env,
  now: Date,
): UnsubscribePageView {
  const error = (Object.keys(UNSUBSCRIBE_COPY.refused) as Refusal[]).find((k) => k === query.error);
  if (error) return { state: 'refused', text: UNSUBSCRIBE_COPY.refused[error] };
  const secret = linkSecret(env);
  if (secret === null) return { state: 'refused', text: UNSUBSCRIBE_COPY.refused.unconfigured };
  const v = verifyUnsubscribe(secret, query.t ?? '', now);
  if (!v.ok) return { state: 'refused', text: UNSUBSCRIBE_COPY.refused[refusalOf(v)] };
  if (doneCookie === doneValue(v)) {
    return { state: 'done', text: UNSUBSCRIBE_COPY.done[v.kind] };
  }
  return { state: 'ask', kind: v.kind, text: UNSUBSCRIBE_COPY.ask[v.kind], token: query.t! };
}

/** The body as text, or null when it is longer than `max` bytes (refused unread past the bound). */
export async function readBounded(req: Request, max = BODY_MAX): Promise<string | null> {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) return null;
  if (req.body === null) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export type UnsubscribeRequest =
  | ({ ok: true; oneClick: boolean; token: string } & UnsubscribeTarget)
  | { ok: false; status: 400 | 413 | 503; code: Refusal | 'too_large'; oneClick: boolean };

/**
 * The POST's verifier: reads the bounded body, takes the token from the URL's `t` or else the form's,
 * and verifies it. Nothing is changed here; the route acts on `ok` only.
 */
export async function verifyUnsubscribeRequest(
  req: Request,
  env: Env,
  now: Date,
): Promise<UnsubscribeRequest> {
  const body = await readBounded(req);
  // The token in the URL is the one-click link (links.ts `oneClick`); the page's form sends it in the
  // body. A one-click body may be multipart (RFC 8058), which is not read: the URL holds what is needed.
  const inUrl = new URL(req.url).searchParams.get('t');
  const form = new URLSearchParams(body ?? '');
  const oneClick = inUrl !== null || form.get('List-Unsubscribe') === 'One-Click';
  if (body === null) return { ok: false, status: 413, code: 'too_large', oneClick };
  const secret = linkSecret(env);
  if (secret === null) return { ok: false, status: 503, code: 'unconfigured', oneClick };
  const token = inUrl ?? form.get('t') ?? '';
  const v = verifyUnsubscribe(secret, token, now);
  if (!v.ok) return { ok: false, status: 400, code: refusalOf(v), oneClick };
  return { ...v, oneClick, token };
}

/**
 * The POST's answer: a mail client's one-click gets a plain status; the page's form goes back to the
 * page, which says what happened: done by the cookie `UNSUBSCRIBE_DONE_COOKIE`, a refusal by `?error=`.
 */
export function unsubscribeAnswer(r: UnsubscribeRequest, origin: string): Response {
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
  if (r.oneClick) {
    return new Response(r.ok ? 'Unsubscribed.' : r.code, {
      status: r.ok ? 200 : r.status,
      headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  if (r.ok) {
    return new Response(null, {
      status: 303,
      headers: {
        ...headers,
        Location: `${origin}/unsubscribe?t=${encodeURIComponent(r.token)}`,
        'Set-Cookie': `${UNSUBSCRIBE_DONE_COOKIE}=${doneValue(r)}; Path=/unsubscribe; Max-Age=120; HttpOnly; Secure; SameSite=Lax`,
      },
    });
  }
  const error = r.code === 'too_large' ? 'invalid' : r.code;
  return new Response(null, {
    status: 303,
    headers: { ...headers, Location: `${origin}/unsubscribe?error=${error}` },
  });
}

export interface UnsubscribeDeps {
  /** `unsubscribe_seat`; true when the seat exists. */
  unsubscribe(seatId: string, kind: UnsubscribeKind): Promise<boolean>;
  /** The `unsubscribed` product event: the kind only, keyed by the seat, no address. */
  captured(seatId: string, kind: UnsubscribeKind): Promise<void>;
  /** `record_email_suppression` for an address, by its hash. No product event: it names no seat. */
  stopAddress(addressHash: string): Promise<void>;
}

/**
 * After the verifier: a verified token makes its one change and is answered as done (a seat that no
 * longer exists is mailed nothing either); anything else is answered as refused, with nothing changed.
 */
export async function applyUnsubscribe(
  r: UnsubscribeRequest,
  deps: UnsubscribeDeps,
  origin: string,
): Promise<Response> {
  if (r.ok && r.kind === 'address') await deps.stopAddress(r.addressHash);
  else if (r.ok && (await deps.unsubscribe(r.seatId, r.kind))) {
    await deps.captured(r.seatId, r.kind);
  }
  return unsubscribeAnswer(r, origin);
}
