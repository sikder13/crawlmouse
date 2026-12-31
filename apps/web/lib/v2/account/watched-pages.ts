/**
 * A site's watched pages (issue #696): the read, with the caller's own session, so row security and
 * column grants apply to it; and the two writes, which the route makes with the service role once it
 * has settled who is asking and for which site.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { answeredBefore, isGone } from '../monitor/page-spelling';
import type { PageState } from '../monitor/watched-pages-look';
import { instantFromDb } from '../pipeline/rows';

export { WATCHED_PAGES_MAX } from '../watch-limits';

/** Columns a signed-in member is granted; `last_content_hash` and `created_by` are not. */
const COLUMNS =
  'id, url, path, label, last_status, last_checked_at, last_changed_at, last_state, created_at';

/** What is shown of `last_state` (`PageState`, ../monitor/watched-pages-look.ts). */
const StateSchema = z.object({
  status: z.number().int().nullable(),
  crawlers: z.record(z.string(), z.enum(['allowed', 'blocked', 'challenged', 'refused'])),
});

const instantOrNull = z
  .unknown()
  .transform((v) => (v === null || v === undefined ? null : instantFromDb(v)));

const RowSchema = z.object({
  id: z.string(),
  url: z.string(),
  path: z.string(),
  label: z.string().nullable(),
  last_status: z.number().int().nullable(),
  last_checked_at: instantOrNull,
  last_changed_at: instantOrNull,
  /** Null before the page's first read. */
  last_state: StateSchema.nullable().catch(null),
  created_at: z.unknown().transform(instantFromDb),
});

export type WatchedPageRow = z.infer<typeof RowSchema>;

/** The site's pages by path. Throws when the read fails, so a failure is never an empty list. */
export async function readWatchedPages(
  session: SupabaseClient,
  siteId: string,
): Promise<WatchedPageRow[]> {
  const { data, error } = await session
    .from('watched_pages')
    .select(COLUMNS)
    .eq('site_id', siteId)
    .order('path')
    .order('id');
  if (error) throw new Error(`watched pages: reading: ${error.code ?? 'error'}`);
  return z.array(RowSchema).parse(data);
}

/**
 * The pages that answer 404 or 410 at an address that has never answered 2xx for us, by id. It asks
 * the database nothing where no page answers so.
 */
export async function neverAnswered(
  session: SupabaseClient,
  siteId: string,
  pages: readonly WatchedPageRow[],
): Promise<Set<string>> {
  const gone = pages.flatMap(({ id, url, path, last_state }) =>
    last_state !== null && isGone(last_state.status)
      ? [{ id, url, path, status: last_state.status }]
      : [],
  );
  if (gone.length === 0) return new Set();
  const answered = await answeredBefore(session, siteId, gone);
  return new Set(gone.filter((p) => !answered.has(p.id)).map((p) => p.id));
}

export type AddedPage =
  | { outcome: 'added'; page: WatchedPageRow }
  /** Another request stored the same page first. */
  | { outcome: 'exists' }
  /** The database's trigger refused the row: the site has its 25. */
  | { outcome: 'full' };

export async function addWatchedPage(
  admin: SupabaseClient,
  row: {
    site_id: string;
    account_id: string;
    created_by: string;
    url: string;
    path: string;
    label: string | null;
    /** What the page answered as it was added, when it was asked and that is known. */
    last_state?: PageState;
    last_status?: number | null;
    last_checked_at?: string;
  },
): Promise<AddedPage> {
  const { data, error } = await admin
    .from('watched_pages')
    .insert(row)
    .select(COLUMNS)
    .maybeSingle();
  if (error?.code === '23505') return { outcome: 'exists' };
  // The trigger's errcode is a check constraint's too, so its own words tell the two apart.
  if (error?.code === '23514' && error.message.includes('at most 25 watched pages')) {
    return { outcome: 'full' };
  }
  if (error) throw new Error(`watched pages: adding: ${error.code ?? 'error'}`);
  return { outcome: 'added', page: RowSchema.parse(data) };
}

/** Removes the page if it is one of that site's; false when it is not. */
export async function removeWatchedPage(
  admin: SupabaseClient,
  siteId: string,
  pageId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from('watched_pages')
    .delete()
    .eq('id', pageId)
    .eq('site_id', siteId)
    .select('id');
  if (error) throw new Error(`watched pages: removing: ${error.code ?? 'error'}`);
  return (data ?? []).length > 0;
}
