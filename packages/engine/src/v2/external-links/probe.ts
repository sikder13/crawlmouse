/**
 * Asks external URLs whether they answer, and classes each answer (F-11).
 *
 * Every request goes through the engine's `safeFetch`, so the SSRF guard vets and pins it. Redirects
 * are followed here, one `safeFetch` call per hop with `followRedirects: false`, so each hop is
 * vetted as a new request, takes its own host's turn and is counted.
 *
 * Each URL is asked with HEAD first. A 405, 501 or 403 to the HEAD is asked again with GET, whose
 * body is not kept. Each request has EXTERNAL_TIMEOUT_MS; at most EXTERNAL_MAX_REDIRECTS redirects
 * are followed. One request at a time is in flight to any hostname, redirects included.
 */
import type { safeFetch } from '../../safe-fetch.js';
import { REDIRECT_CHAIN_MIN_HOPS } from '../detectors/thresholds.js';

export const EXTERNAL_TIMEOUT_MS = 5_000;
export const EXTERNAL_MAX_REDIRECTS = 3;
/** Hosts asked at the same time. */
export const EXTERNAL_HOSTS_AT_ONCE = 10;

/** The answers to a HEAD that say nothing of the page: the server may still answer a GET. */
const ASK_AGAIN_WITH_GET: ReadonlySet<number> = new Set([403, 405, 501]);
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/**
 * `unreachable`: no answer came back (`why` says how: a timeout, no DNS record, no connection).
 * `redirect_chain`: REDIRECT_CHAIN_MIN_HOPS redirects or more, whether or not the end was reached. An
 * error at the end of a chain is the error, since the link does not work.
 * `not_checked`: we cannot say. The SSRF guard refused the address, the answer had no meaning we
 * class (`status` holds it when it was read), or the check ended before the URL was asked.
 */
export const EXTERNAL_RESULTS = [
  'broken_4xx',
  'broken_5xx',
  'unreachable',
  'redirect_chain',
  'ok',
  'not_checked',
] as const;
export type ExternalResult = (typeof EXTERNAL_RESULTS)[number];

export const EXTERNAL_WHYS = [
  'timeout',
  'dns',
  'connection',
  'refused_address',
  'unexpected_answer',
  'not_reached',
] as const;
export type ExternalWhy = (typeof EXTERNAL_WHYS)[number];

export interface ExternalOutcome {
  result: ExternalResult;
  /** The last status received; null when none was. */
  status: number | null;
  /** Redirects met. */
  redirects: number;
  /** Set for `unreachable` and `not_checked`; null otherwise. */
  why: ExternalWhy | null;
}

export const NOT_REACHED: ExternalOutcome = {
  result: 'not_checked',
  status: null,
  redirects: 0,
  why: 'not_reached',
};

export interface ProbeDeps {
  fetch: typeof safeFetch;
  userAgent: string;
  now: () => number;
}

/** One request at a time per hostname: each caller waits for the one before it on the same host. */
class HostTurns {
  private readonly last = new Map<string, Promise<void>>();

  async take<T>(host: string, ask: () => Promise<T>): Promise<T> {
    const before = this.last.get(host) ?? Promise.resolve();
    let done!: () => void;
    this.last.set(host, new Promise<void>((r) => (done = r)));
    await before;
    try {
      return await ask();
    } finally {
      done();
    }
  }
}

const hostOf = (url: string): string => new URL(url).hostname.replace(/\.$/, '').toLowerCase();

/**
 * Why a request gave no answer. safeFetch and the SSRF guard put what happened at the start of the
 * message and the URL after it, so each pattern is anchored: a URL cannot spell one.
 */
export function whyNoAnswer(error: unknown): ExternalWhy {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: unknown } | null)?.code;
  if (
    /^(URL resolves to private or reserved IP|Blocked connection to private or reserved IP|Disallowed URL scheme|Credentials in URL|Invalid URL)/.test(
      message,
    )
  )
    return 'refused_address';
  if (/^DNS resolution failed/.test(message) || code === 'ENOTFOUND' || code === 'EAI_AGAIN')
    return 'dns';
  if (/^(Request timed out|Total deadline exceeded)/.test(message) || code === 'ETIMEDOUT')
    return 'timeout';
  // An answer came back whose body could not be decoded, so the status is not known here.
  if (typeof code === 'string' && code.startsWith('Z_')) return 'unexpected_answer';
  return 'connection';
}

const failed = (error: unknown, redirects: number): ExternalOutcome => {
  const why = whyNoAnswer(error);
  const answered = why === 'refused_address' || why === 'unexpected_answer';
  return { result: answered ? 'not_checked' : 'unreachable', status: null, redirects, why };
};

const classed = (status: number, redirects: number): ExternalOutcome => {
  const as = (result: ExternalResult, why: ExternalWhy | null = null): ExternalOutcome => ({
    result,
    status,
    redirects,
    why,
  });
  if (status >= 400 && status < 500) return as('broken_4xx');
  if (status >= 500 && status < 600) return as('broken_5xx');
  if (status >= 200 && status < 300)
    return as(redirects >= REDIRECT_CHAIN_MIN_HOPS ? 'redirect_chain' : 'ok');
  return as('not_checked', 'unexpected_answer');
};

async function ask(
  deps: ProbeDeps,
  turns: HostTurns,
  url: string,
  method: 'HEAD' | 'GET',
): Promise<{ status: number; location: string | null }> {
  return turns.take(hostOf(url), async () => {
    let timer: NodeJS.Timeout | undefined;
    // safeFetch's own deadline does not interrupt a DNS lookup, so the wait is bounded here too.
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Request timed out after ${EXTERNAL_TIMEOUT_MS}ms: ${url}`)),
        EXTERNAL_TIMEOUT_MS,
      );
    });
    try {
      const res = await Promise.race([
        deps.fetch(url, {
          method,
          followRedirects: false,
          timeoutMs: EXTERNAL_TIMEOUT_MS,
          totalDeadlineMs: EXTERNAL_TIMEOUT_MS,
          keepBytes: 0,
          userAgent: deps.userAgent,
          headers: { accept: '*/*', 'accept-encoding': 'identity' },
        }),
        late,
      ]);
      const location = res.headers.location;
      return { status: res.status, location: location ? location : null };
    } finally {
      clearTimeout(timer);
    }
  });
}

async function probe(deps: ProbeDeps, turns: HostTurns, start: string): Promise<ExternalOutcome> {
  const seen = new Set([start]);
  let url = start;
  let redirects = 0;
  for (;;) {
    let answer: Awaited<ReturnType<typeof ask>>;
    try {
      answer = await ask(deps, turns, url, 'HEAD');
      if (ASK_AGAIN_WITH_GET.has(answer.status)) answer = await ask(deps, turns, url, 'GET');
    } catch (e) {
      return failed(e, redirects);
    }
    const { status, location } = answer;
    if (!REDIRECTS.has(status) || location === null) return classed(status, redirects);
    redirects++;
    let next: URL;
    try {
      next = new URL(location, url);
    } catch {
      return { result: 'not_checked', status, redirects, why: 'unexpected_answer' };
    }
    next.hash = '';
    // Past the limit, or back at a URL already asked: the chain has no end we will reach.
    if (redirects > EXTERNAL_MAX_REDIRECTS || seen.has(next.href))
      return { result: 'redirect_chain', status, redirects, why: null };
    seen.add(next.href);
    url = next.href;
  }
}

/**
 * Probes `urls`, up to EXTERNAL_HOSTS_AT_ONCE hosts at a time and each host's URLs one after another
 * in the order given. No URL is started at or after `stopAt`; a URL not started is not in the map
 * returned, so the caller can ask again later or record it as NOT_REACHED.
 */
export async function probeExternalLinks(
  urls: readonly string[],
  deps: ProbeDeps,
  stopAt: number = Infinity,
): Promise<Map<string, ExternalOutcome>> {
  const byHost = new Map<string, string[]>();
  for (const url of new Set(urls)) {
    const host = hostOf(url);
    byHost.set(host, [...(byHost.get(host) ?? []), url]);
  }
  const hosts = [...byHost.values()];
  const turns = new HostTurns();
  const out = new Map<string, ExternalOutcome>();
  let next = 0;
  const lane = async () => {
    while (next < hosts.length) {
      for (const url of hosts[next++]!) {
        if (deps.now() >= stopAt) return;
        out.set(url, await probe(deps, turns, url));
      }
    }
  };
  await Promise.all(Array.from({ length: EXTERNAL_HOSTS_AT_ONCE }, lane));
  return out;
}
