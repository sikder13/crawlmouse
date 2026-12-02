/**
 * A fetch for the Supabase clients that bounds every read (e1 note 035): a GET or HEAD that has not
 * answered in READ_TIMEOUT_MS is abandoned and asked once more, and a second stall throws. So a read
 * that stalls ends the page in an error state in seconds, rather than holding it until the function's
 * limit (Q1's Signals load that got no answer in 120 s).
 *
 * Only reads are bounded and retried. A write (POST, PATCH, PUT, DELETE, and every RPC, which
 * PostgREST takes as a POST) is passed through untouched: abandoning one could leave it applied with
 * no answer, and asking again could apply it twice.
 */

/**
 * How long one read may take before it is abandoned and asked again. Two attempts of this end a read
 * that keeps stalling in 12 s, inside the audit pages' maxDuration of 30 s.
 */
export const READ_TIMEOUT_MS = 6_000;
/** How many times an abandoned or unanswered read is asked again. */
export const READ_RETRIES = 1;

const READS = new Set(['GET', 'HEAD']);

const methodOf = (input: RequestInfo | URL, init?: RequestInit): string =>
  (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();

/**
 * The error a read throws once its attempts are spent: names the table, never the query's values.
 *
 * Its `name` is `AbortError` on purpose. postgrest-js asks a GET again up to three more times after a
 * failed fetch, with 1, 2 and 4 s between, unless the failure is an abort: without this the bound
 * above would be multiplied by four. The read was in fact abandoned, which is what an abort is.
 */
export class ReadTimeoutError extends Error {
  constructor(path: string, attempts: number, timedOut: boolean, cause?: unknown) {
    super(
      timedOut
        ? `supabase read timed out: ${path} (${attempts} attempts of ${READ_TIMEOUT_MS} ms)`
        : `supabase read failed: ${path} (${attempts} attempts)`,
      { cause },
    );
    this.name = 'AbortError';
  }
}

const pathOf = (input: RequestInfo | URL): string => {
  const raw = input instanceof Request ? input.url : String(input);
  try {
    return new URL(raw).pathname;
  } catch {
    return 'unknown';
  }
};

export function boundedFetch(
  inner: typeof fetch = fetch,
  timeoutMs: number = READ_TIMEOUT_MS,
  retries: number = READ_RETRIES,
): typeof fetch {
  return async (input, init) => {
    if (!READS.has(methodOf(input, init))) return inner(input, init);
    for (let attempt = 0; ; attempt++) {
      const timeout = new AbortController();
      const timer = setTimeout(
        () => timeout.abort(new DOMException('read timed out', 'TimeoutError')),
        timeoutMs,
      );
      const signal = init?.signal ? AbortSignal.any([init.signal, timeout.signal]) : timeout.signal;
      try {
        return await inner(input, { ...init, signal });
      } catch (e) {
        // A caller's own abort is theirs: it is not asked again.
        if (init?.signal?.aborted) throw e;
        if (attempt >= retries)
          throw new ReadTimeoutError(pathOf(input), attempt + 1, timeout.signal.aborted, e);
      } finally {
        clearTimeout(timer);
      }
    }
  };
}
