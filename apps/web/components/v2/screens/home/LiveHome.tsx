import '../../../../styles/v2/tokens.css';
import { ReferralCapture } from '@/components/analytics/ReferralCapture';
import { TrackView } from '@/components/analytics/TrackView';
import { accountDoorEnabled, checksPublicEnabled } from '../../../../lib/auth/flags';
import { agencySalesOpen, billingPublic } from '../../../../lib/billing/flags';
import { shownFeatures } from '../../../../lib/feature-switch';
import { directBuyPublic, sprintPublic } from '../../../../lib/v2/sprint-flags';
import { AGENCY_TRIAL_HREF } from '../../../../lib/v2/view/agencies';
import { homePage } from './home-page';
import { HomeScreen } from './HomeScreen';

/**
 * The v2 home with its forms starting a real audit (CC-22b D10): the locked Home screen, the
 * `home_viewed` event, and v1's referral capture. The example audit on the page is the bad-site
 * fixture's first audit, labelled as an example, as in the preview (`homePage`).
 *
 * `app/v2-home/page.tsx` renders it, and `/` is rewritten there under the flag (`V2_REWRITES` in
 * lib/v2/rewrites.ts, whose row says what a production build linked when `app/page.tsx` could reach
 * this module). `app/page.tsx` does not import it; `live-home.test.tsx` holds that.
 *
 * The plan buttons lead to Sign-up while the account door is open (V2_ACCOUNT_DOOR), and Agency's
 * to its trial page (`app/agency-trial/page.tsx`, which redirects while Agency is not on sale) while
 * Agency is on sale too (V2_BILLING public and V2_AGENCY_SALES, read here at build time like the
 * switch). While it is not, its card names no trial or card and has no button. While V2_BILLING is
 * not public, Pro's note names no price.
 */
export function LiveHome() {
  // The Goal 1 switch (V2_HIDE_FEATURES). `/` is a static page, so the switch is read at build
  // time and a change to it takes a redeploy.
  const billingOpen = billingPublic();
  const agencyOpen = billingOpen && agencySalesOpen();
  const door = accountDoorEnabled();
  const doors = {
    signupHref: door ? '/signup' : null,
    agencyHref: door && agencyOpen ? AGENCY_TRIAL_HREF : null,
    billingOpen,
    // V2_DIRECT_BUY=1 only: a static page has no person, so `preview` leaves it as it is.
    directBuy: directBuyPublic() && checksPublicEnabled(),
  };
  // The sprint features on for everyone, read at build time as well.
  const data = homePage(shownFeatures(), doors, sprintPublic());
  return (
    <>
      <TrackView event="home_viewed" />
      <ReferralCapture />
      <HomeScreen {...data} start />
    </>
  );
}
