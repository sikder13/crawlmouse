import { MarketingFonts } from '../../../../../components/v2/MarketingFonts';
import { HomeScreen } from '../../../../../components/v2/screens/home/HomeScreen';
import { shownFeatures } from '../../../../../lib/feature-switch';
import { previewOnly } from '../../_preview/guard';
import { homePage } from '../../../../../components/v2/screens/home/home-page';

export default function HomeScreenPreview() {
  previewOnly();
  return (
    <MarketingFonts>
      <HomeScreen {...homePage(shownFeatures())} />
    </MarketingFonts>
  );
}
