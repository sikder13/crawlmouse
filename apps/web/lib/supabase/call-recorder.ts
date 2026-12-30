/**
 * The staging Supabase call counter (issue #699): what one request asked Supabase, written as one log
 * line when a lab user made it. docs/ops/supabase-call-counter.md says how to read the line.
 *
 * This file is the part the middleware and the server share, so it imports nothing: the switch, the
 * reduction of an address to a table or endpoint name, and the recorder. The server's half, which
 * finds the request a call belongs to, is request-recorder.ts.
 *
 * A recorder makes no call of its own. It hands back the promise `fetch` gave it, so the caller gets
 * the same response or the same error, and its own failures are swallowed.
 */

type Env = Readonly<Record<string, string | undefined>>;

const is = (value: string | undefined, want: string) => value?.trim().toLowerCase() === want;

/**
 * V2_STAGING_SUPABASE_COUNTER: `1` or `preview` turns the counter on, for the lab users below, on the
 * deployment whose VERCEL_TARGET_ENV is `staging`. Production is refused first, whatever the switch
 * says; every other deployment, and none, is off.
 */
export function supabaseCounterEnabled(env: Env = process.env): boolean {
  if (is(env.VERCEL_ENV, 'production') || is(env.VERCEL_TARGET_ENV, 'production')) return false;
  if (env.VERCEL_TARGET_ENV !== 'staging') return false;
  const value = env.V2_STAGING_SUPABASE_COUNTER?.trim();
  return value === '1' || value === 'preview';
}

/** The people whose requests are written. */
const LAB_USERS = new Set(['nahlai.tech+cmlab1@gmail.com', 'nahlai.tech+cmlab2@gmail.com']);

/** Carries the request's id: set by the middleware on the request it forwards and on the response. */
export const REQUEST_ID_HEADER = 'x-crawlmouse-request-id';
const REQUEST_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isRequestId = (value: unknown): value is string =>
  typeof value === 'string' && REQUEST_ID.test(value);

/** Whose key a client carries: the caller's session, or the service role. */
export type ClientName = 'user' | 'service';
export type CallKind = 'read' | 'write' | 'rpc' | 'auth' | 'storage' | 'other';

export interface Call {
  client: ClientName;
  kind: CallKind;
  method: string;
  endpoint: string;
  round: number;
  /** When it was sent, in ms from the start of `totalMs`. */
  atMs: number;
  /** Until the response's headers, or the failure. Null while unanswered. */
  durationMs: number | null;
  ok: boolean | null;
  status: number | null;
  /** The same request again, after it failed on the network or with a 5xx. */
  retry?: true;
  /** The same read again, after or beside one that had not failed. */
  repeat?: true;
}

const NAME = /^[a-z_][a-z0-9_]{0,62}$/;
const BUCKET = /^[a-z][a-z_-]{0,62}$/;
/** The words of the Auth and Storage addresses. Any other segment is an identifier. */
const AUTH_WORDS = new Set(
  'admin authorize callback challenge factors generate_link health identities invite logout magiclink otp reauthenticate recover resend settings signup sso token user users verify'.split(
    ' ',
  ),
);
const STORAGE_WORDS = new Set(
  'authenticated copy image info list move object public render sign upload bucket'.split(' '),
);

/** A Supabase address as a kind and a name. No query string, object path or id is in it. */
export function endpointOf(url: string, method: string): { kind: CallKind; endpoint: string } {
  let parts: string[];
  try {
    parts = new URL(url).pathname.split('/').filter(Boolean);
  } catch {
    return { kind: 'other', endpoint: 'unknown' };
  }
  const [service, , ...rest] = parts;
  if (service === 'rest') {
    const rpc = rest[0] === 'rpc';
    const name = (rpc ? rest[1] : rest[0]) ?? '';
    const shown = NAME.test(name) ? name : ':name';
    if (rpc) return { kind: 'rpc', endpoint: `rpc/${shown}` };
    return { kind: method === 'GET' || method === 'HEAD' ? 'read' : 'write', endpoint: shown };
  }
  if (service === 'auth') {
    const shown = rest.map((s) => (AUTH_WORDS.has(s) ? s : ':id'));
    return { kind: 'auth', endpoint: ['auth', ...shown].join('/') };
  }
  if (service === 'storage') {
    // The words, then the bucket, then the object's own path as one placeholder.
    const words = rest.findIndex((s, i) => !STORAGE_WORDS.has(s) || rest[i - 1] === 'bucket');
    if (words === -1) return { kind: 'storage', endpoint: ['storage', ...rest].join('/') };
    const bucket = BUCKET.test(rest[words]!) ? rest[words]! : ':bucket';
    const path = rest.length > words + 1 ? [':path'] : [];
    return {
      kind: 'storage',
      endpoint: ['storage', ...rest.slice(0, words), bucket, ...path].join('/'),
    };
  }
  return { kind: 'other', endpoint: 'other' };
}

/** The headers that change what a read answers, for telling identical reads apart in memory. */
const READ_HEADERS = ['accept', 'accept-profile', 'prefer', 'range'];

/** What makes two requests the same. Held in memory with the request and never written. */
function identityOf(client: ClientName, method: string, url: string, init?: RequestInit) {
  const body = init?.body ?? null;
  if (body !== null && typeof body !== 'string') return null;
  const headers = new Headers(init?.headers);
  return JSON.stringify([client, method, url, body, READ_HEADERS.map((h) => headers.get(h))]);
}

const isRead = (method: string) => method === 'GET' || method === 'HEAD';
const tenth = (ms: number) => Math.round(ms * 10) / 10;

export interface RequestFacts {
  /** The process this part ran in. The two parts of one request carry the same id. */
  part: 'middleware' | 'server';
  requestId: string;
  route: string;
  /** A document load, a client navigation, a call to an API route, or not known. */
  load: 'full' | 'client' | 'api' | 'unknown';
  /** Null where it cannot be read: Next hides its prefetch header from the middleware. */
  prefetch: boolean | null;
  /** `performance.now()` when the part began, and what that moment was. */
  startedAt: number;
  totalFrom: 'request' | 'first-call';
}

/** How a page was asked for, from the headers a browser sets and a script cannot. */
export function loadOf(headers: { get(name: string): string | null }, isApi: boolean) {
  if (isApi) return 'api';
  const dest = headers.get('sec-fetch-dest');
  return dest === 'document' ? 'full' : dest === 'empty' ? 'client' : 'unknown';
}
export const saysPrefetch = (headers: { get(name: string): string | null }) =>
  /prefetch/i.test(`${headers.get('purpose') ?? ''} ${headers.get('sec-purpose') ?? ''}`);

/** How many calls a line lists. The rest are still in its totals, and `callsOmitted` counts them. */
export const MAX_CALLS_LISTED = 500;
/** A line waits for calls made after the response, until none was sent or answered for this long… */
const QUIET_MS = 300;
/** …and for no longer than this. */
const SETTLE_MAX_MS = 5_000;

export interface RecorderOptions {
  write?: (line: string) => void;
  quietMs?: number;
  settleMaxMs?: number;
}

export class CallRecorder {
  private calls: Call[] = [];
  private readonly seen = new Map<string, { failed: boolean; times: number; call: Call }>();
  private who: 'unknown' | 'lab' | 'other' = 'unknown';
  private answeredRound = 0;
  private inFlight = 0;
  private lastActivity = 0;
  private endedAt: number | null = null;

  constructor(
    readonly facts: RequestFacts,
    private readonly options: RecorderOptions = {},
  ) {}

  /** Sends through `inner` and notes the call. What `inner` returns or throws is what this does. */
  send(client: ClientName, inner: typeof fetch, input: RequestInfo | URL, init?: RequestInit) {
    const settle = this.begin(client, input, init);
    let answer: Promise<Response>;
    try {
      answer = inner(input, init);
    } catch (e) {
      settle(null);
      throw e;
    }
    answer.then(settle, () => settle(null));
    return answer;
  }

  /** Notes who an `auth.getUser()` the request made answered with. Nobody is not somebody else. */
  sawUser(answer: unknown): void {
    const user = (answer as { data?: { user?: { email?: unknown } | null } } | null)?.data?.user;
    if (!user) return;
    const lab = typeof user.email === 'string' && LAB_USERS.has(user.email.trim().toLowerCase());
    if (!lab) {
      this.who = 'other';
      this.calls = [];
      this.seen.clear();
    } else if (this.who === 'unknown') this.who = 'lab';
  }

  /** The response is finished: `totalMs` ends here. */
  end(): void {
    this.endedAt ??= performance.now();
  }

  /** Waits for calls the request left running, then writes the line if a lab user made it. */
  async flush(): Promise<void> {
    try {
      this.end();
      const { quietMs = QUIET_MS, settleMaxMs = SETTLE_MAX_MS } = this.options;
      const deadline = performance.now() + settleMaxMs;
      this.lastActivity = performance.now();
      while (this.who !== 'other' && performance.now() < deadline) {
        const quiet = performance.now() - this.lastActivity;
        if (this.inFlight === 0 && quiet >= quietMs) break;
        await new Promise((r) => setTimeout(r, Math.max(1, Math.min(quietMs, 50))));
      }
      if (this.who !== 'lab') return;
      const write = this.options.write ?? ((line: string) => console.log(line));
      write(JSON.stringify({ event: 'supabase.calls', ...this.line() }));
    } catch {
      // A line that cannot be written is lost. The request is not.
    }
  }

  private line() {
    const { part, requestId, route, load, prefetch, startedAt, totalFrom } = this.facts;
    const { calls } = this;
    const byKind: Partial<Record<CallKind, number>> = {};
    for (const c of calls) byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
    return {
      part,
      requestId,
      route,
      load,
      prefetch,
      totalMs: tenth((this.endedAt ?? performance.now()) - startedAt),
      totalFrom,
      callCount: calls.length,
      rounds: calls.reduce((most, c) => Math.max(most, c.round), 0),
      byKind,
      retries: calls.filter((c) => c.retry).length,
      largest: calls.reduce<Call | null>(
        (most, c) => ((c.durationMs ?? -1) > (most?.durationMs ?? -1) ? c : most),
        null,
      ),
      repeatedReads: [...this.seen.values()]
        .filter((s) => s.times > 1 && isRead(s.call.method))
        .map(({ times, call: { client, method, endpoint } }) => ({
          client,
          method,
          endpoint,
          times,
        })),
      calls: calls.slice(0, MAX_CALLS_LISTED),
      callsOmitted: Math.max(0, calls.length - MAX_CALLS_LISTED),
    };
  }

  /** Notes a call being sent, and returns what notes its answer: a response, or null for a throw. */
  private begin(client: ClientName, input: RequestInfo | URL, init?: RequestInit) {
    const ignore = (_: Response | null) => {};
    if (this.who === 'other') return ignore;
    try {
      const request = input instanceof Request ? input : null;
      const url = request ? request.url : String(input);
      const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
      const sentAt = performance.now();
      const call: Call = {
        client,
        ...endpointOf(url, method),
        method,
        // A round is what was sent before anything sent after the last answer had answered: one more
        // than the latest round with an answer, as request-session-once.test.ts counts it.
        round: this.answeredRound + 1,
        atMs: tenth(sentAt - this.facts.startedAt),
        durationMs: null,
        ok: null,
        status: null,
      };
      const identity = identityOf(client, method, url, init);
      const before = identity === null ? undefined : this.seen.get(identity);
      const same = before ?? { failed: false, times: 0, call };
      if (before?.failed) call.retry = true;
      else {
        same.times += 1;
        if (before && isRead(method)) call.repeat = true;
      }
      same.failed = false;
      if (identity !== null) this.seen.set(identity, same);
      this.calls.push(call);
      this.inFlight += 1;
      this.lastActivity = sentAt;
      return (response: Response | null) => {
        this.inFlight -= 1;
        this.lastActivity = performance.now();
        this.answeredRound = Math.max(this.answeredRound, call.round);
        call.durationMs = tenth(this.lastActivity - sentAt);
        call.ok = response?.ok ?? false;
        call.status = response?.status ?? null;
        same.failed = response === null || response.status >= 500;
      };
    } catch {
      return ignore;
    }
  }
}

interface AsksUser {
  auth: { getUser: (...args: never[]) => Promise<unknown> };
}

/** `client`, telling `saw` what each `auth.getUser()` it is asked for answers. It asks nothing itself. */
export function observingUser<C extends AsksUser>(client: C, saw: (answer: unknown) => void): C {
  const ask = client.auth.getUser.bind(client.auth);
  client.auth.getUser = (...args) => {
    const answer = ask(...args);
    answer.then(saw).catch(() => {});
    return answer;
  };
  return client;
}
