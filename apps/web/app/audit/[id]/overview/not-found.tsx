import { checksPublicEnabled } from '@/lib/auth/flags';
import { AuditNotFoundIsland } from '@/components/v2/screens/not-found/AuditNotFoundIsland';
import RootNotFound from '../../../not-found';

/**
 * The site 404's metadata (no canonical, not indexed, its own title), for the head the 404 is drawn
 * with: without it that head is the root layout's, the home page's canonical and "index, follow".
 * The page's own metadata streams in after it, and for a check that cannot be read it is this same
 * metadata (_lib/page-metadata.ts). The tabs re-export it with the page.
 */
export { metadata } from '../../../not-found';

/**
 * The 404 of a v2 check, for an id the viewer may not read and for one that names nothing. The two
 * must read alike, or the page says whether a private result exists, so this component takes no id
 * and reads no check (F-127). With V2_CHECKS_PUBLIC off it is the site’s own 404.
 *
 * It sits under `overview/`, not beside the v1 page: a not-found file at `/audit/[id]` would change
 * what the v1 page's own 404 sends with the flag off. The tabs and the fix page re-export it. The
 * v2 screen comes through an island, so this route links no v2 stylesheet until it is shown.
 */
export default function AuditNotFound() {
  if (!checksPublicEnabled()) return <RootNotFound />;
  return <AuditNotFoundIsland />;
}
