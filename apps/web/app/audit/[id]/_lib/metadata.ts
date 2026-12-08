/**
 * The metadata of each page under `/audit/[id]` (CC-22b): never indexed, because the id in the
 * path is the capability to read the audit, with the page's own path (from `auditHrefs`) as its
 * canonical. The root
 * layout's metadata (index, canonical "/") does not reach these routes' own values, so each route
 * file exports `generateMetadata` built here, through `checkPageMetadata` (page-metadata.ts) for a
 * v2 check's pages; `audit-routes.test.tsx` holds each to it.
 */
import type { Metadata } from 'next';

export function auditMetadata(path: string): Metadata {
  // Its own title: the root layout's default is v1's "Grade your site's internal linking".
  return {
    title: 'Check results',
    robots: { index: false, follow: true },
    alternates: { canonical: path },
  };
}
