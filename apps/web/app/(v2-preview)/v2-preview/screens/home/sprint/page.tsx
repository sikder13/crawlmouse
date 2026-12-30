import { MarketingFonts } from '../../../../../../components/v2/MarketingFonts';
import { HomeScreen } from '../../../../../../components/v2/screens/home/HomeScreen';
import { homePage, PREVIEW_DOORS } from '../../../../../../components/v2/screens/home/home-page';
import { shownFeatures } from '../../../../../../lib/feature-switch';
import { previewOnly } from '../../../_preview/guard';
import { SPRINT_ON } from '../../../_preview/sprint';

/** Home with every sprint feature on for everyone and Agency on sale, the buy buttons included. */
export default function HomeSprintPreview() {
  previewOnly();
  return (
    <MarketingFonts>
      <HomeScreen
        {...homePage(
          shownFeatures(),
          { ...PREVIEW_DOORS, agencyHref: '/agency-trial', directBuy: true },
          SPRINT_ON,
        )}
      />
    </MarketingFonts>
  );
}
