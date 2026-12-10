/**
 * The one client call that asks for a sign-in link: `POST /api/auth/magic-link` with a JSON body,
 * never a query string, so an address never lands in a URL. The route's answers, as the door's
 * forms read them.
 */

export interface LinkRequest {
  email: string;
  site?: string;
  tz?: string;
  claimCheckId?: string;
  turnstileToken?: string;
}

export type SendOutcome =
  | 'sent'
  | 'rate_limited'
  | 'invalid_email'
  | 'invalid_site'
  | 'verification'
  | 'failed';

/** The browser's IANA zone, or nothing: the route reads an unknown zone as UTC. */
export function browserZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** A send's outcome, with when the next is allowed when the route refused for too many. */
export interface SendResult {
  outcome: SendOutcome;
  /** The route's `nextAllowedAt` on a 429 from its own buckets; null otherwise. */
  nextAllowedAt: string | null;
}

export async function sendLink(body: LinkRequest): Promise<SendOutcome> {
  return (await sendLinkResult(body)).outcome;
}

export async function sendLinkResult(body: LinkRequest): Promise<SendResult> {
  const outcome = (o: SendOutcome, nextAllowedAt: string | null = null): SendResult => ({
    outcome: o,
    nextAllowedAt,
  });
  let res: Response;
  try {
    res = await fetch('/api/auth/magic-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return outcome('failed');
  }
  if (res.ok) return outcome('sent');
  const json = (await res.json().catch(() => ({}))) as { code?: unknown; nextAllowedAt?: unknown };
  if (res.status === 429) {
    return outcome(
      'rate_limited',
      typeof json.nextAllowedAt === 'string' ? json.nextAllowedAt : null,
    );
  }
  const code = json.code;
  if (code === 'invalid_email' || code === 'invalid_site' || code === 'verification') {
    return outcome(code);
  }
  return outcome('failed');
}

/**
 * When the next link may be asked for, as the viewer's clock says it ("6:42 pm"); null when the
 * route gave no time or one that does not parse. `timeZone` is for tests; a browser uses its own.
 */
export function retryTime(nextAllowedAt: string | null, timeZone?: string): string | null {
  if (nextAllowedAt === null) return null;
  const at = new Date(nextAllowedAt);
  if (Number.isNaN(at.getTime())) return null;
  return at
    .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone })
    .replace(/\s?(AM|PM)$/, (m) => ` ${m.trim().toLowerCase()}`);
}

const LAST_LINK = 'or use the last link we sent if you still have it.';

/** The refusal for too many links (note 189): the time to try again, when the route said it. */
export function rateLimitedCopy(nextAllowedAt: string | null, timeZone?: string): string {
  const at = retryTime(nextAllowedAt, timeZone);
  return `Too many sign-in links in the last hour. Try again ${at ? `at ${at}` : 'later'}, ${LAST_LINK}`;
}

/** What the door's forms say for each refusal. */
export const SEND_COPY: Record<Exclude<SendOutcome, 'sent'>, string> = {
  rate_limited: rateLimitedCopy(null),
  invalid_email: 'That does not look like an email address.',
  invalid_site: 'That does not look like a website address. Try yourdomain.com.',
  verification: 'The check that you are a person did not pass. Try again.',
  failed: 'The link could not be sent. Try again.',
};

/** What a page needs to send the same link again: the request without its single-use token. */
export const PENDING_KEY = 'cm_door_pending';

export function rememberPending(body: LinkRequest): void {
  // The Turnstile token is single-use: a resend asks the widget for a new one.
  const pending: LinkRequest = { ...body, turnstileToken: undefined };
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch {
    // Private mode or storage blocked: the page then shows no address and resends from the form.
  }
}

export function readPending(): LinkRequest | null {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null');
    if (v && typeof v === 'object' && typeof (v as LinkRequest).email === 'string')
      return v as LinkRequest;
  } catch {
    // Unreadable: treat as absent.
  }
  return null;
}
