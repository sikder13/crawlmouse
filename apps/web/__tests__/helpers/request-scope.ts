/**
 * React's per-request `cache()` under vitest. The `react` a test resolves is the client build, whose
 * `cache` calls through every time. This loads the server build Next renders with, and gives it the
 * store the server renderer gives it: one map per request, found through an AsyncLocalStorage. The
 * caching itself is React's own code.
 *
 *   vi.mock('react', async (original) => ({
 *     ...(await original<typeof import('react')>()),
 *     cache: (await import('…/helpers/request-scope')).cache,
 *   }));
 *
 * Outside `inRequest` there is no store and a cached function calls through, as in a route handler.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

interface ServerReact {
  cache: typeof import('react').cache;
  __SERVER_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { A: unknown };
}

const load = createRequire(import.meta.url);
const server = load(
  join(dirname(load.resolve('react/package.json')), 'cjs/react.react-server.development.js'),
) as ServerReact;

const requests = new AsyncLocalStorage<Map<unknown, unknown>>();

server.__SERVER_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE.A = {
  getCacheForType<T>(create: () => T): T {
    const store = requests.getStore() ?? new Map<unknown, unknown>();
    if (!store.has(create)) store.set(create, create());
    return store.get(create) as T;
  },
  cacheSignal: () => null,
  getOwner: () => null,
};

export const cache = server.cache;

/** Runs `render` as one request: what it caches is dropped with it. */
export const inRequest = <T>(render: () => T): T => requests.run(new Map(), render);
