/**
 * Supabase Storage behind its CDN, as a test double for `supabaseEvidenceStore` (CTO note 103).
 *
 * What it models was measured on the staging project, 7 Dec: an object written with `upsert: true`,
 * downloaded, overwritten and downloaded again came back as the FIRST copy (stale on 3 to 5 of 6
 * reads, read at once or 1.5 s after each write), and came back current on 6 of 6 when each download
 * carried its own `cacheNonce`. So here a download without a nonce answers from a per-path cache
 * filled by the first such download; a download with a nonce never used before reads the latest
 * upload. A cached copy is never expired: the CDN's own `max-age=3600` outlasts any test.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export interface CdnStorage {
  client: SupabaseClient;
  /** Downloads answered from the cache with a copy older than the latest upload. */
  readonly staleReads: () => number;
}

export function cdnStorage(): CdnStorage {
  const origin = new Map<string, Uint8Array>();
  const cache = new Map<string, Uint8Array>();
  const nonces = new Set<string>();
  let stale = 0;
  const key = (bucket: string, path: string) => `${bucket}/${path}`;
  const blob = (bytes: Uint8Array) => new Blob([new Uint8Array(bytes)]);
  const notFound = (path: string) => ({
    data: null,
    error: { message: `Object not found: ${path}` },
  });

  const from = (bucket: string) => ({
    async upload(path: string, bytes: Uint8Array, opts?: { upsert?: boolean }) {
      const k = key(bucket, path);
      if (origin.has(k) && opts?.upsert !== true) {
        return { data: null, error: { message: 'The resource already exists' } };
      }
      origin.set(k, new Uint8Array(bytes));
      return { data: { path }, error: null };
    },
    async download(path: string, options?: { cacheNonce?: string }) {
      const k = key(bucket, path);
      const latest = origin.get(k);
      const nonce = options?.cacheNonce;
      if (nonce !== undefined && !nonces.has(nonce)) {
        nonces.add(nonce);
        return latest === undefined ? notFound(path) : { data: blob(latest), error: null };
      }
      if (!cache.has(k)) {
        if (latest === undefined) return notFound(path);
        cache.set(k, latest);
      }
      const served = cache.get(k)!;
      if (served !== latest) stale += 1;
      return { data: blob(served), error: null };
    },
    async remove(paths: string[]) {
      for (const p of paths) {
        origin.delete(key(bucket, p));
        cache.delete(key(bucket, p));
      }
      return { data: [], error: null };
    },
    async list(dir: string) {
      const prefix = key(bucket, `${dir}/`);
      const names = [...origin.keys()]
        .filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
        .map((k) => ({ name: k.slice(prefix.length) }))
        .sort((a, b) => (a.name < b.name ? -1 : 1));
      return { data: names, error: null };
    },
  });

  return {
    client: { storage: { from } } as unknown as SupabaseClient,
    staleReads: () => stale,
  };
}
