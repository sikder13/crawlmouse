/**
 * A check's evidence in the private `evidence` bucket (D7): batch results, seeds, the render outcome,
 * the built check and the map drawing, each as gzipped JSON at `evidencePath`. Steps write and read
 * them here so their outputs to Inngest stay small.
 */
import { randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { SupabaseClient } from '@supabase/supabase-js';
import { EVIDENCE_BUCKET, type EvidenceOwner, type EvidenceStore } from './types';

/** The directory one check's objects live in: `evidencePath` without the object's name. */
export const evidenceDir = (owner: EvidenceOwner): string =>
  `${owner.accountId ?? 'anon'}/${owner.siteId}/${owner.checkId}`;

/** What the evidence move needs beyond put, get and remove: which objects a check's directory holds. */
export interface EvidenceDirectory {
  /** The paths of the objects directly in `dir` (one check's directory); empty when it holds none. */
  list(dir: string): Promise<string[]>;
}

/** Objects asked for per page of a listing. */
const LIST_PAGE = 1000;

export const gzipJson = (value: unknown): Uint8Array =>
  gzipSync(Buffer.from(JSON.stringify(value), 'utf8'));

export const gunzipJson = (gzipped: Uint8Array): unknown =>
  JSON.parse(gunzipSync(gzipped).toString('utf8'));

export async function putJson(store: EvidenceStore, path: string, value: unknown): Promise<void> {
  await store.put(path, gzipJson(value));
}

export async function getJson(store: EvidenceStore, path: string): Promise<unknown> {
  return gunzipJson(await store.get(path));
}

/**
 * The bucket through the service-role client. A put replaces an object at the same path.
 *
 * A get asks Storage for the object as it stands, past the CDN in front of it. Without that, a path
 * read once and then replaced is served as the copy first read: measured on staging, 7 Dec, a plain
 * download after an upsert returned an older copy on 3 to 5 of 6 reads, one with a fresh
 * `cacheNonce` on 0 of 6. That is how row 17's merge read the plan's copy of
 * `render-full-progress` and counted none of the pages the chunks rendered (CTO note 103).
 */
export function supabaseEvidenceStore(sb: SupabaseClient): EvidenceStore & EvidenceDirectory {
  const bucket = () => sb.storage.from(EVIDENCE_BUCKET);
  return {
    async put(path, gzipped) {
      const { error } = await bucket().upload(path, gzipped, {
        upsert: true,
        contentType: 'application/gzip',
      });
      if (error) throw new Error(`evidence: put ${path}: ${error.message}`);
    },
    async get(path) {
      const { data, error } = await bucket().download(
        path,
        { cacheNonce: randomUUID() },
        { cache: 'no-store' },
      );
      if (error || !data) throw new Error(`evidence: get ${path}: ${error?.message ?? 'no data'}`);
      return new Uint8Array(await data.arrayBuffer());
    },
    async remove(paths) {
      if (paths.length === 0) return;
      const { error } = await bucket().remove([...paths]);
      if (error) throw new Error(`evidence: remove: ${error.message}`);
    },
    async list(dir) {
      const paths: string[] = [];
      for (;;) {
        const { data, error } = await bucket().list(dir, {
          limit: LIST_PAGE,
          offset: paths.length,
          sortBy: { column: 'name', order: 'asc' },
        });
        if (error || !data) {
          throw new Error(`evidence: list ${dir}: ${error?.message ?? 'no data'}`);
        }
        paths.push(...data.map((o) => `${dir}/${o.name}`));
        if (data.length < LIST_PAGE) return paths;
      }
    },
  };
}
