/**
 * React's `cache` for a test that calls a layout and its page itself. Outside a server render `cache`
 * keeps nothing, so it is stood in for by a memo that lasts until `newRequest()`, as the real one
 * lasts one request. Use:
 *
 *   vi.mock('react', async (original) =>
 *     (await import('<path to>/__tests__/helpers/request-cache')).withRequestCache(await original()),
 *   );
 */
type Fn = (...args: unknown[]) => unknown;

const memo = new Map<Fn, Map<string, unknown>>();

/** Starts a new request: nothing is remembered. */
export const newRequest = () => memo.clear();

export const withRequestCache = (react: unknown) => ({
  ...(react as object),
  cache: (fn: Fn) =>
    function cached(...args: unknown[]) {
      const kept = memo.get(fn) ?? new Map<string, unknown>();
      memo.set(fn, kept);
      const key = JSON.stringify(args);
      if (!kept.has(key)) kept.set(key, fn(...args));
      return kept.get(key);
    },
});
