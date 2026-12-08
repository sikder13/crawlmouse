import { MarketingFonts } from '../../../../../components/v2/MarketingFonts';
import { PricingScreen } from '../../../../../components/v2/screens/pricing/PricingScreen';
import { previewOnly } from '../../_preview/guard';
import { pricingSignedOut, pricingSignedOutYear } from '../../_preview/pricing';

export default function PricingPreview() {
  previewOnly();
  return (
    <MarketingFonts>
      <PricingScreen view={pricingSignedOut()} other={pricingSignedOutYear()} />
    </MarketingFonts>
  );
}
