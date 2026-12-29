/**
 * A v2 check for the request being served, with the request's own viewer: whether it may be read
 * (`isReadableAudit`), and what an audit page shows of it (`readAudit`: `loadCheckFor`, once per
 * request, since a route's metadata and its page both ask).
 */
import 'server-only';
import { cache } from 'react';
import { loadCheckFor } from '../../../../lib/v2/pipeline/load-for';
import type { EdgeRead } from '../../../../lib/v2/pipeline/load';
import type { FixRead } from '../../../../lib/v2/pipeline/load-fixes';
import { readableCheck, type CheckRead } from '../../../../lib/v2/pipeline/public';
import { requestAccess } from '../../../../lib/v2/pipeline/public-deps';
import { runningFirstResultsFor } from '../../../../lib/v2/sprint-flags';

/**
 * Whether `id` names a v2 check the request's viewer may read: `readableCheck`, which reads the
 * check's row and its site's (and asks membership for a kept one). For a caller that decides where
 * to send the reader and shows nothing of the check.
 */
export async function isReadableAudit(id: string): Promise<boolean> {
  const { deps, viewer } = await requestAccess();
  return (await readableCheck(deps, id, viewer)) !== null;
}

/**
 * `edges` is what the page reads of the link graph (pipeline/load.ts EdgeRead): the fix page none,
 * the overview and the segment pages the edges into error pages, the link map every edge. `fixes` is
 * what it reads of the site's fixes (pipeline/load-fixes.ts FixRead): the overview, the map and the
 * fix page what each shows, the segment pages every fix.
 */
export const readAudit = cache(
  async (id: string, edges: EdgeRead, fixes: FixRead = 'all'): Promise<CheckRead | null> => {
    const { deps, viewer } = await requestAccess();
    const read = await loadCheckFor(deps, id, viewer, edges, fixes);
    return read?.state === 'waiting' && runningFirstResultsFor(viewer.userId)
      ? { ...read, firstResults: true }
      : read;
  },
);

/**
 * The site's stored check rows, for a page that has already read the check (`readAudit`): the fix
 * page finds the re-check queued after a mark among them (journey 6c), which the check's own
 * dataset leaves out, since its history ends at the check.
 */
export const siteCheckRows = cache(async (siteId: string) => {
  const { deps } = await requestAccess();
  return deps.read.rows('checks', 'site_id', [siteId]);
});

/**
 * S-14: the stored page rows of one earlier check of the same site, for the fix proof card's
 * "before". The caller has already read the check shown, which decided who may see the site.
 */
export const checkPageRows = cache(async (checkId: string) => {
  const { deps } = await requestAccess();
  return deps.read.rows('page_results', 'check_id', [checkId]);
});
