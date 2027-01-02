import type { Metadata } from 'next';
import { GoneReportBeacon } from '@/components/v2/screens/public-report/GoneReportBeacon';
import { ShareUnavailable } from '@/components/v2/screens/share-unavailable/ShareUnavailable';

export const metadata: Metadata = {
  title: { absolute: 'This report is no longer available' },
  robots: { index: false, follow: false },
  alternates: { canonical: null },
  referrer: 'no-referrer',
  // Empty, not null: Next re-applies the root's opengraph-image over a null.
  openGraph: { images: [] },
  twitter: { images: [] },
};

/**
 * A shared report that is not there any more: the neutral page, answered 404. The page calls
 * `notFound()` for a link that expired, was revoked, hidden or taken down, or cannot be read safely;
 * v1's page calls it for a slug no report has, and that says the same.
 */
export default function ReportNotFound() {
  return (
    <>
      <GoneReportBeacon />
      <ShareUnavailable />
    </>
  );
}
