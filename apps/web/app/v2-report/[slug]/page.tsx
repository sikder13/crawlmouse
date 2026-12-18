import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import V1ReportPage, { generateMetadata as v1Metadata } from '../../r/[slug]/page';
import { keptPage } from '@/app/(v2-kept)/_lib/KeptShell';
import { LivePublicReport } from '@/components/v2/screens/public-report/LivePublicReport';
import { ReportViewBeacon } from '@/components/v2/screens/public-report/ReportViewBeacon';
import { ShareUnavailable } from '@/components/v2/screens/share-unavailable/ShareUnavailable';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { getPublicReport } from '@/lib/reports';
import { isReportGoneEitherKind } from '@/lib/report-visibility';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { socialMetadata } from '@/lib/v2/social-metadata';
import { publicReportTitle, reportPageOf } from '@/lib/v2/view/public-report';
import { isV2Snapshot } from '@/lib/v2/reports/snapshot';
import { shareStateOf, supabaseShareControlStore } from '@/lib/v2/reports/share-control';

/**
 * The shared report while V2_CHECKS_PUBLIC is on (CC-29 D1, D6): `/r/<slug>` is rewritten here
 * (`V2_REWRITES`, lib/v2/rewrites.ts), and the middleware answers a request for this path itself as
 * not found. A row holding a v2 snapshot renders the v2 report from that snapshot alone; every other
 * row, a missing one included, is v1's page, rendered by v1's own module with the same params, in
 * the v2 shell (CC-36 D3).
 * With the flag off it is a 404 (the rewrite is not applied then, and `/r/<slug>` is v1's files).
 *
 * S-13: rendered per request, so an expiry or a revocation the owner set takes effect on the next
 * open rather than after a cache window. A link that expired, was revoked, hidden or taken down, or
 * whose control or snapshot could not be read, renders the neutral "no longer available" page,
 * which carries nothing of the report. A view by someone who is not on the report's account sends
 * `share_viewed`, sent by the view route the page's beacon posts to.
 */
export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Props = { params: Promise<{ slug: string }> };

const GONE_METADATA: Metadata = {
  title: { absolute: 'This report is no longer available' },
  robots: { index: false, follow: false },
  alternates: { canonical: null },
  referrer: 'no-referrer',
};

async function shareOpen(slug: string, rowGone: boolean): Promise<boolean> {
  try {
    const read = await supabaseShareControlStore(() => supabaseAdmin()).read(slug);
    return shareStateOf(read, rowGone, new Date()).open;
  } catch {
    return false;
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const row = await getPublicReport(slug);
  const page = reportPageOf(row);
  if (page.kind !== 'v2') {
    if (row && isV2Snapshot(row.report_snapshot) && checksPublicEnabled()) return GONE_METADATA;
    return v1Metadata({ params });
  }
  if (!(await shareOpen(slug, false))) return GONE_METADATA;
  // The words a share shows come from the snapshot: its host and its headline.
  const title = publicReportTitle(page.view.host);
  return {
    title: { absolute: title },
    description: page.view.headline,
    robots: { index: page.index, follow: true },
    alternates: { canonical: `/r/${slug}` },
    ...socialMetadata({
      path: `/r/${slug}`,
      title,
      absolute: true,
      description: page.view.headline,
      image: `/r/${slug}/opengraph-image`,
    }),
  };
}

export default async function V2ReportPage({ params }: Props) {
  if (!checksPublicEnabled()) return notFound();
  const { slug } = await params;
  const row = await getPublicReport(slug);
  const page = reportPageOf(row);

  if (page.kind === 'v1') {
    // A v2 row that is hidden or taken down is v1's 404 today; S-13 answers the neutral page.
    if (row && isV2Snapshot(row.report_snapshot)) {
      return <ShareUnavailable slug={slug} />;
    }
    return keptPage(
      <>
        <ReportViewBeacon slug={slug} />
        {await V1ReportPage({ params })}
      </>,
    );
  }
  if (page.kind === 'gone') {
    return <ShareUnavailable slug={slug} />;
  }

  let state;
  try {
    const read = await supabaseShareControlStore(() => supabaseAdmin()).read(slug);
    state = shareStateOf(read, isReportGoneEitherKind(row), new Date());
  } catch {
    // Fails closed: a control that cannot be read shows the neutral page, never the report.
    state = {
      open: false as const,
      reason: 'unavailable' as const,
      expired: false,
      revoked: false,
    };
  }
  if (!state.open) {
    return <ShareUnavailable slug={slug} />;
  }
  return <LivePublicReport slug={slug} view={page.view} share />;
}
