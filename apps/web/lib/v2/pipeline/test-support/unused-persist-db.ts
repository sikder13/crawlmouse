import type { PersistDb } from '../types';

/** A PersistDb for tests that do not reach it: each of its methods throws if it is called. */
export const UNUSED_PERSIST_DB: PersistDb = new Proxy({} as PersistDb, {
  get: (_target, method) => async () => {
    throw new Error(`persistDb is not called in this test (${String(method)})`);
  },
});
