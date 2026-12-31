import { MarketingFonts } from '../../../../../../components/v2/MarketingFonts';
import { PricingScreen } from '../../../../../../components/v2/screens/pricing/PricingScreen';
import { previewOnly } from '../../../_preview/guard';
import { pricingSprint, pricingSprintYear } from '../../../_preview/pricing';

/** Signed out with every sprint feature on for everyone, the buy buttons included. */
export default function PricingSprintPreview() {
  previewOnly();
  return (
    <MarketingFonts>
      <PricingScreen view={pricingSprint()} other={pricingSprintYear()} />
    </MarketingFonts>
  );
}
