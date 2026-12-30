import { MarketingFonts } from '../../../../../../components/v2/MarketingFonts';
import { PricingScreen } from '../../../../../../components/v2/screens/pricing/PricingScreen';
import { previewOnly } from '../../../_preview/guard';
import { pricingBuy, pricingBuyYear } from '../../../_preview/pricing';

/** Signed out with V2_DIRECT_BUY on (S-644): a buy button beside each trial. */
export default function PricingBuyPreview() {
  previewOnly();
  return (
    <MarketingFonts>
      <PricingScreen view={pricingBuy()} other={pricingBuyYear()} />
    </MarketingFonts>
  );
}
