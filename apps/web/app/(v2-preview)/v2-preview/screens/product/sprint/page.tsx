import { MarketingFonts } from '../../../../../../components/v2/MarketingFonts';
import { ProductScreen } from '../../../../../../components/v2/screens/product/ProductScreen';
import { ALL_SHOWN } from '../../../../../../lib/v2/features';
import { productView } from '../../../../../../lib/v2/view/product';
import { previewOnly } from '../../../_preview/guard';
import { SPRINT_ON } from '../../../_preview/sprint';

/** The Product page with every sprint feature on for everyone, its hero as the page opens. */
export default function ProductSprintPreview() {
  previewOnly();
  return (
    <MarketingFonts>
      <ProductScreen
        data={productView(
          { billing: true, agencySales: true, accountDoor: true, checksPublic: true },
          ALL_SHOWN,
          SPRINT_ON,
        )}
      />
    </MarketingFonts>
  );
}
