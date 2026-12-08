import { MarketingFonts } from '../../../../../../components/v2/MarketingFonts';
import { PricingScreen } from '../../../../../../components/v2/screens/pricing/PricingScreen';
import { previewOnly } from '../../../_preview/guard';
import { pricingSignedIn } from '../../../_preview/pricing';

export default function PricingSignedInPreview() {
  previewOnly();
  return (
    <MarketingFonts>
      <PricingScreen view={pricingSignedIn()} />
    </MarketingFonts>
  );
}
