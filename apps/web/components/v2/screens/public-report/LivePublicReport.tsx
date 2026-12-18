import '../../../../styles/v2/tokens.css';
import { ReferralCapture } from '@/components/analytics/ReferralCapture';
import { agencySalesOpen, billingPublic } from '../../../../lib/billing/flags';
import { clientOffer, type PublicReportView } from '../../../../lib/v2/view/public-report';
import { PublicReportScreen } from './PublicReportScreen';
import { ReportViewBeacon } from './ReportViewBeacon';

/**
 * The shared v2 report as `/r/<slug>` serves it: the screen with its audit form starting a real
 * audit, v1's referral capture (a shared link carries `?ref=`), and the view beacon.
 */
/** Agency's sale and billing as the home page reads them (`LiveHome.tsx`). */
function liveOffer() {
  const billingOpen = billingPublic();
  return clientOffer({ billingOpen, agencyOpen: billingOpen && agencySalesOpen() });
}

export function LivePublicReport({
  slug,
  view,
  share = false,
}: {
  slug: string;
  view: PublicReportView;
  /** S-13: remember that this browser opened a share link, for `share_signup`. */
  share?: boolean;
}) {
  return (
    <>
      <ReferralCapture />
      <ReportViewBeacon slug={slug} share={share} />
      <PublicReportScreen view={view} offer={liveOffer()} start />
    </>
  );
}
