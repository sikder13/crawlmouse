/**
 * React's `cache` for a test that calls a layout and its page itself. Outside a server render `cache`
 * keeps nothing, so it is stood in for by a memo that lasts until `newRequest()`, as the real one
 * lasts one request. As the real one does, it tells arguments apart by identity, so a read made with
 * one session's client is not the answer for another's. Use:
 *
 *   vi.mock('react', async (original) =>
 *     (await import('<path to>/__tests__/helpers/request-cache')).withRequestCache(await original()),
 *   );
 */
type Fn = (...args: unknown[]) => unknown;

const memo = new Map<Fn, { args: unknown[]; answer: unknown }[]>();

/** Starts a new request: nothing is remembered. */
export const newRequest = () => memo.clear();

export const withRequestCache = (react: unknown) => ({
  ...(react as object),
  cache: (fn: Fn) =>
    function cached(...args: unknown[]) {
      const kept = memo.get(fn) ?? [];
      memo.set(fn, kept);
      const same = kept.find(
        (k) => k.args.length === args.length && k.args.every((a, i) => Object.is(a, args[i])),
      );
      if (same) return same.answer;
      const answer = fn(...args);
      kept.push({ args, answer });
      return answer;
    },
});
