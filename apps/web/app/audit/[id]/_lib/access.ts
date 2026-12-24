/**
 * A v2 check for the request being served, with the request's own viewer: whether it may be read
 * (`isReadableAudit`), and what an audit page shows of it (`readAudit`: `loadCheckFor`, once per
 * request, since a route's metadata and its page both ask).
 */
import 'server-only';
import { cache } from 'react';
import {
  storedExternalLinks,
  type ExternalLinksCheck,
} from '../../../../lib/v2/pipeline/external-links';
import { loadCheckFor } from '../../../../lib/v2/pipeline/load-for';
import type { EdgeRead } from '../../../../lib/v2/pipeline/load';
import { readableCheck, type CheckRead } from '../../../../lib/v2/pipeline/public';
import { requestAccess } from '../../../../lib/v2/pipeline/public-deps';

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
 * the overview and the segment pages the edges into error pages, the link map every edge.
 */
export const readAudit = cache(async (id: string, edges: EdgeRead): Promise<CheckRead | null> => {
  const { deps, viewer } = await requestAccess();
  return loadCheckFor(deps, id, viewer, edges);
});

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
 * F-11: the stored external links check of an audit, or null when none is stored. The caller has
 * already read the audit (`readAudit`), which decided who may see it, and checks the plan.
 */
export const externalLinksOf = cache(
  async (
    accountId: string,
    siteId: string,
    checkId: string,
  ): Promise<ExternalLinksCheck | null> => {
    const { deps } = await requestAccess();
    return storedExternalLinks(deps.evidence, { accountId, siteId, checkId });
  },
);

/**
 * S-14: the stored page rows of one earlier check of the same site, for the fix proof card's
 * "before". The caller has already read the check shown, which decided who may see the site.
 */
export const checkPageRows = cache(async (checkId: string) => {
  const { deps } = await requestAccess();
  return deps.read.rows('page_results', 'check_id', [checkId]);
});
