/**
 * The metadata of a v2 check's page. Next keeps a page's metadata when the page then calls
 * `notFound()`, and streams it into the head after the 404 is drawn, so a not-found file's own
 * metadata does not take its place. A check the viewer cannot read must therefore be answered here,
 * or its 404 carries the page's canonical (measured on `/audit/<bad>/overview`, e1 note 121).
 *
 * The read is `readAudit` with the page's own `edges` and `fixes`: React's cache gives the metadata and the page
 * the same read, so the check is read once per request.
 */
import 'server-only';
import type { Metadata } from 'next';
import { checksPublicEnabled } from '../../../../lib/auth/flags';
import type { EdgeRead } from '../../../../lib/v2/pipeline/load';
import type { FixRead } from '../../../../lib/v2/pipeline/load-fixes';
import { metadata as notFoundMetadata } from '../../../not-found';
import { readAudit } from './access';
import { auditMetadata } from './metadata';

export async function checkPageMetadata(
  id: string,
  path: string,
  edges: EdgeRead,
  fixes: FixRead = 'all',
): Promise<Metadata> {
  // The page answers 404 before any read with the flag off.
  if (!checksPublicEnabled()) return notFoundMetadata;
  let readable: boolean;
  try {
    readable = (await readAudit(id, edges, fixes)) !== null;
  } catch {
    // The page awaits the same cached read, meets the same failure and shows its error screen.
    return auditMetadata(path);
  }
  return readable ? auditMetadata(path) : notFoundMetadata;
}
