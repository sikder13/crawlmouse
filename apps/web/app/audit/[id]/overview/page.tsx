import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { SeatTheme } from '@/components/v2/SeatTheme';
import { sessionTheme } from '@/lib/v2/account/session-theme';
import { sessionCrawlCrumb } from '@/lib/v2/account/crawl-crumb';
import { sessionOnePager } from '@/lib/v2/reports/one-pager-offer';
import { readAudit } from '../_lib/access';
import { CheckPage } from '../_lib/CheckPage';
import { auditHrefs } from '../_lib/hrefs';
import { checkPageMetadata } from '../_lib/page-metadata';
import { reportViewedAfterResponse } from '../_lib/report-viewed';

/** A read that stalls is bounded (lib/supabase/bounded-fetch.ts); the page itself never runs past this. */
export const maxDuration = 30;

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  return checkPageMetadata(id, auditHrefs(id).overview, 'into-errors');
}

/**
 * A v2 check's own page (CC-22b D4): the crawl while it waits or runs, the result once it is
 * graded, a notice for one that failed or expired. `/audit/[id]` sends a v2 check here; it is a
 * route of its own so that the v1 page at `/audit/[id]` holds none of the v2 screens' stylesheets.
 */
export default async function AuditOverviewPage({ params }: { params: Params }) {
  if (!checksPublicEnabled()) return notFound();
  // The theme is read beside the audit, and never fails the page (session-theme.ts). So is the
  // running crawl's breadcrumb, which names a paid reader's own rail (crawl-crumb.ts, note 105), and
  // whether the reader is offered the prospect one-pager (one-pager-offer.ts, S-540).
  const [read, theme, crumb, onePager] = await Promise.all([
    readAudit((await params).id, 'into-errors'),
    sessionTheme(),
    sessionCrawlCrumb(),
    sessionOnePager(),
  ]);
  if (read === null) notFound();
  // S-12: a drawn result is a report read; sent after the response, as the report route sends its own.
  if (read.state === 'ready') await reportViewedAfterResponse(read.checkId);
  return (
    <CheckPage
      read={read}
      theme={theme ? <SeatTheme theme={theme} /> : null}
      crumb={crumb}
      onePager={onePager}
    />
  );
}
