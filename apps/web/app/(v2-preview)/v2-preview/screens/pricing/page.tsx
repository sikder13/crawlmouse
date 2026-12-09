import { MarketingFonts } from '../../../../../components/v2/MarketingFonts';
import { PricingScreen } from '../../../../../components/v2/screens/pricing/PricingScreen';
import { previewOnly } from '../../_preview/guard';
import {
  pricingAgencyClosed,
  pricingAgencyClosedYear,
  pricingSignedOut,
  pricingSignedOutYear,
} from '../../_preview/pricing';

type Query = { agency?: string };

async function Pricing({ searchParams }: { searchParams: Promise<Query> }) {
  const closed = (await searchParams).agency === 'closed';
  return (
    <MarketingFonts>
      <PricingScreen
        view={closed ? pricingAgencyClosed() : pricingSignedOut()}
        other={closed ? pricingAgencyClosedYear() : pricingSignedOutYear()}
      />
    </MarketingFonts>
  );
}

/** Signed out with Agency on sale; `?agency=closed` shows it as production has it, sales closed. */
export default function PricingPreview(props: { searchParams: Promise<Query> }) {
  // The guard runs first, before anything is read from the request.
  previewOnly();
  return <Pricing searchParams={props.searchParams} />;
}
