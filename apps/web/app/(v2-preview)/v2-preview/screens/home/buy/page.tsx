import { MarketingFonts } from '../../../../../../components/v2/MarketingFonts';
import { HomeScreen } from '../../../../../../components/v2/screens/home/HomeScreen';
import { homePage, PREVIEW_DOORS } from '../../../../../../components/v2/screens/home/home-page';
import { shownFeatures } from '../../../../../../lib/feature-switch';
import { previewOnly } from '../../../_preview/guard';

/** Home with V2_DIRECT_BUY on and Agency on sale (S-644): the monthly buy button and its yearly link. */
export default function HomeBuyPreview() {
  previewOnly();
  return (
    <MarketingFonts>
      <HomeScreen
        {...homePage(shownFeatures(), {
          ...PREVIEW_DOORS,
          agencyHref: '/agency-trial',
          directBuy: true,
        })}
      />
    </MarketingFonts>
  );
}
