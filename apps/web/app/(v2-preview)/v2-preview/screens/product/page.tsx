import { MarketingFonts } from '../../../../../components/v2/MarketingFonts';
import { ProductScreen } from '../../../../../components/v2/screens/product/ProductScreen';
import { ALL_SHOWN } from '../../../../../lib/v2/features';
import { productView, type HeroKey } from '../../../../../lib/v2/view/product';
import { previewOnly } from '../../_preview/guard';

type Query = { s?: string };

const STATES: readonly HeroKey[] = ['thin', 'ch', 'bad', 'ok'];

async function Product({ searchParams }: { searchParams: Promise<Query> }) {
  const { s } = await searchParams;
  return (
    <MarketingFonts>
      <ProductScreen
        data={productView(
          { billing: true, agencySales: true, accountDoor: true, checksPublic: true },
          ALL_SHOWN,
        )}
        hero={STATES.find((k) => k === s) ?? 'thin'}
      />
    </MarketingFonts>
  );
}

/** The Product page with every feature shown, its hero opened on the state `?s=` names. */
export default function ProductPreview(props: { searchParams: Promise<Query> }) {
  // The guard runs first, before anything is read from the request.
  previewOnly();
  return <Product searchParams={props.searchParams} />;
}
